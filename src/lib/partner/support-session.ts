import "server-only";

import { hashPartnerToken } from "./account-contracts";
import {
  ADMIN_ACCOUNT_ID_PATTERN,
  parseExpectedRevision,
} from "./admin-account-contracts";
import {
  requireIdempotencyKey,
  requiredReason,
  runAdminMutation,
} from "./admin-accounts";
import {
  acquireCanonicalAuthorityLocks,
  asPassedTransactionContext,
  revalidateCurrentSession,
  withPassedTransactionContext,
  type PassedTransactionContext,
} from "./account-authority";
import { newId, newOpaqueToken } from "./crypto";
import { getPartnerDb, type PartnerSql } from "./db";
import {
  isSupportModeEnabled,
  normalizeSupportPath,
  supportAllowlistEntry,
  SUPPORT_SESSION_ALLOWLIST,
  SUPPORT_SESSION_POLICY,
  SUPPORT_SESSION_SCOPE_KEY,
  SUPPORT_SESSION_SCOPE_LABELS,
  requireSupportReasonCategory,
  supportSubjectDecision,
  stripSupportCapabilities,
  terminationReasonForSubject,
  type SupportAllowedRoute,
  type SupportReasonCategory,
  type SupportSubjectAuthority,
  type SupportTerminationReason,
} from "./support-session-policy";
import { PartnerError, type PartnerActor } from "./types";

type Row = Record<string, unknown>;

export interface SupportRouteDescriptor {
  readonly path: string;
  readonly method: string;
}

export interface SupportSubjectSummary {
  readonly userId: string;
  readonly displayName: string;
  readonly memberTitle: string | null;
  readonly accountStatusLabel: string;
  readonly coordinatorCapabilityStripped: boolean;
}

export interface SupportSessionDto {
  readonly id: string;
  readonly actorUserId: string;
  readonly subjectUserId: string;
  readonly reason: string;
  readonly reasonCategory: SupportReasonCategory;
  readonly scopeKey: string;
  readonly scope: readonly string[];
  readonly startedAt: string;
  readonly expiresAt: string;
  readonly lastUsedAt: string | null;
  readonly terminatedAt: string | null;
  readonly terminationReason: SupportTerminationReason | null;
}

export interface SupportSessionContext {
  readonly session: SupportSessionDto;
  readonly subject: SupportSubjectSummary;
  readonly actorUserId: string;
  readonly allowed: SupportAllowedRoute;
}

export interface SupportSessionStartResult {
  readonly body: unknown;
  readonly status: number;
  readonly replay: boolean;
  /** Present only on a first, non-replayed start. Never stored, logged, or replayed. */
  readonly token?: string;
  readonly expiresAt?: string;
}

const SUPPORT_START_OPERATION = "POST:/api/partner/admin/support-sessions/start";

function requirePostgres(db: PartnerSql): void {
  if (db.dialect !== "postgres") {
    throw new PartnerError(
      "support_sessions_unavailable",
      "Support mode requires the PostgreSQL foundation.",
      503,
    );
  }
}

/**
 * True once the flag-off sweep has run and found nothing left to terminate.
 * Reset the moment support mode is seen enabled again, so the next disable
 * sweeps once more. This is what keeps the gate cheap: while the flag is off,
 * only the first request per server instance touches the database at all.
 */
let disabledSweepSettled = false;

function supportModeIsEnabled(): boolean {
  if (!isSupportModeEnabled()) return false;
  disabledSweepSettled = false;
  return true;
}

function assertSupportModeEnabled(): void {
  if (!supportModeIsEnabled()) {
    throw new PartnerError("not_found", "Not found.", 404);
  }
}

/**
 * The gate every support-session route runs before anything else.
 *
 * Returns false when support mode is off, and on the way to that answer ends
 * every live support session with `support_mode_disabled`. The termination runs
 * before the 404 is returned, is idempotent, and after the first sweep costs
 * nothing until the flag is turned back on.
 *
 * Remaining gap, deliberate: if no support request arrives at all while the
 * flag is off, an open session is terminated only by its fifteen-minute
 * absolute expiry. The Section 9B runbook step for disabling the flag runs
 * terminateSupportSessionsForDisabledFlag explicitly to close that window.
 */
export async function ensureSupportModeEnabled(): Promise<boolean> {
  if (supportModeIsEnabled()) return true;
  if (disabledSweepSettled) return false;
  try {
    await terminateSupportSessionsForDisabledFlag();
    disabledSweepSettled = true;
  } catch (error) {
    // The answer is 404 either way. A database that cannot be reached must not
    // turn a disabled feature into a 500, and the sweep is retried on the next
    // request because the latch stays closed.
    console.warn("support_mode_disable_sweep_deferred", {
      name: error instanceof Error ? error.name : "UnknownError",
    });
  }
  return false;
}

function text(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function truthy(value: unknown): boolean {
  return value === true || value === 1 || value === "1" || value === "true" || value === "t";
}

function numberValue(value: unknown, fallback = 0): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function timestamp(value: unknown): string {
  if (value instanceof Date) return value.toISOString();
  const raw = text(value);
  if (!raw) return new Date(0).toISOString();
  const parsed = Date.parse(raw);
  return Number.isNaN(parsed) ? raw : new Date(parsed).toISOString();
}

function optionalTimestamp(value: unknown): string | null {
  if (value === null || value === undefined || value === "") return null;
  return timestamp(value);
}

function subjectAccountId(value: unknown): string {
  if (typeof value !== "string" || !ADMIN_ACCOUNT_ID_PATTERN.test(value)) {
    throw new PartnerError("not_found", "The account was not found.", 404);
  }
  return value;
}

function requiredRevision(value: unknown): number {
  try {
    return parseExpectedRevision(value);
  } catch {
    throw new PartnerError("invalid_revision", "A positive expected revision is required.", 400);
  }
}

function accountStatusLabel(lifecycleState: string, active: boolean): string {
  if (!active) return "Inactive";
  switch (lifecycleState) {
    case "suspended": return "Suspended";
    case "deletion_review": return "Deletion review";
    case "deactivated": return "Deactivated";
    default: return "Active";
  }
}

// ---------------------------------------------------------------------------
// Shared reads
// ---------------------------------------------------------------------------

async function subjectAuthority(
  tx: PassedTransactionContext,
  subjectUserId: string,
): Promise<{ authority: SupportSubjectAuthority; profile: Row } | undefined> {
  const profile = await tx.get<Row>(
    `SELECT id, display_name, member_title, active, lifecycle_state, deleted_at,
            auth_locked_at, transfer_in_progress, account_revision
       FROM partner_profiles
      WHERE id = ?`,
    [subjectUserId],
  );
  if (!profile) return undefined;
  const adminRow = await tx.get<Row>(
    `SELECT 1 AS present
       FROM partner_global_role_appointments
      WHERE user_id = ? AND role = 'app_admin'
        AND started_at <= CURRENT_TIMESTAMP AND ended_at IS NULL`,
    [subjectUserId],
  );
  const globalRow = await tx.get<Row>(
    `SELECT 1 AS present
       FROM partner_global_role_appointments
      WHERE user_id = ? AND role <> 'app_admin'
        AND started_at <= CURRENT_TIMESTAMP AND ended_at IS NULL`,
    [subjectUserId],
  );
  const leadershipRow = await tx.get<Row>(
    `SELECT 1 AS present
       FROM partner_memberships
      WHERE user_id = ? AND active = 1
        AND role IN ('group_leader', 'unit_leader')`,
    [subjectUserId],
  );
  return {
    profile,
    authority: {
      isAppAdmin: adminRow !== undefined,
      isCoordinator: globalRow !== undefined || leadershipRow !== undefined,
      lifecycleState: text(profile.lifecycle_state) || "operational",
      active: numberValue(profile.active, 0) === 1,
      deleted: profile.deleted_at !== null && profile.deleted_at !== undefined,
      authLocked: profile.auth_locked_at !== null && profile.auth_locked_at !== undefined,
      transferInProgress: truthy(profile.transfer_in_progress),
    },
  };
}

function summarize(profile: Row, authority: SupportSubjectAuthority): SupportSubjectSummary {
  return {
    userId: text(profile.id),
    displayName: text(profile.display_name),
    memberTitle: profile.member_title === null || profile.member_title === undefined
      ? null
      : text(profile.member_title),
    accountStatusLabel: accountStatusLabel(authority.lifecycleState, authority.active),
    coordinatorCapabilityStripped: authority.isCoordinator,
  };
}

async function nextEventSequence(
  tx: PassedTransactionContext,
  supportSessionId: string,
): Promise<number> {
  const row = await tx.get<Row>(
    `SELECT COALESCE(MAX(event_sequence), 0) + 1 AS next
       FROM partner_support_session_events
      WHERE support_session_id = ?`,
    [supportSessionId],
  );
  return numberValue(row?.next, 1);
}

/**
 * Append one permanent audit row. The subject identity is not repeated here: it
 * lives once, immutably, on partner_support_session_activity, and the
 * partner_support_session_audit view joins the two. That is also what keeps a
 * termination writable after the subject account enters a transfer freeze.
 */
async function appendSupportEvent(
  tx: PassedTransactionContext,
  input: Readonly<{
    supportSessionId: string;
    eventType: "started" | "used" | "terminated" | "expired";
    actorUserId: string;
    route: string;
    method: string;
    outcome: "allowed" | "denied" | "terminated";
    detailCode?: string | null;
  }>,
): Promise<void> {
  await tx.run(
    `INSERT INTO partner_support_session_events
       (id, support_session_id, event_sequence, event_type, actor_user_id,
        route, method, outcome, detail_code, occurred_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)`,
    [
      newId("sev"),
      input.supportSessionId,
      await nextEventSequence(tx, input.supportSessionId),
      input.eventType,
      input.actorUserId,
      input.route,
      input.method,
      input.outcome,
      input.detailCode ?? null,
    ],
  );
}

async function terminateSupportSession(
  tx: PassedTransactionContext,
  input: Readonly<{
    supportSessionId: string;
    actorUserId: string;
    reason: SupportTerminationReason;
    route: string;
    method: string;
  }>,
): Promise<void> {
  const result = await tx.run(
    `UPDATE partner_support_sessions
        SET terminated_at = CURRENT_TIMESTAMP, termination_reason = ?
      WHERE id = ? AND terminated_at IS NULL`,
    [input.reason, input.supportSessionId],
  );
  if (result.changes !== 1) return;
  await appendSupportEvent(tx, {
    supportSessionId: input.supportSessionId,
    eventType: input.reason === "absolute_expiry" ? "expired" : "terminated",
    actorUserId: input.actorUserId,
    route: input.route,
    method: input.method,
    outcome: "terminated",
    detailCode: input.reason,
  });
}

/**
 * Terminate and audit every one of this actor's sessions that the database
 * clock says has expired. Run before any decision that depends on "is a session
 * active", so an abandoned session can never hold the one-active-session slot
 * and an expiry is always recorded rather than merely inferred.
 */
export async function sweepExpiredSupportSessions(
  tx: PassedTransactionContext,
  actorUserId: string,
  route: SupportRouteDescriptor,
): Promise<number> {
  const context = asPassedTransactionContext(tx);
  const rows = await context.all<Row>(
    `SELECT id FROM partner_support_sessions
      WHERE actor_user_id = ?
        AND terminated_at IS NULL
        AND expires_at <= CURRENT_TIMESTAMP
      ORDER BY id
      FOR UPDATE`,
    [actorUserId],
  );
  for (const row of rows) {
    await terminateSupportSession(context, {
      supportSessionId: text(row.id),
      actorUserId,
      reason: "absolute_expiry",
      route: normalizeSupportPath(route.path),
      method: route.method,
    });
  }
  return rows.length;
}

/**
 * End every live support session because support mode itself was turned off.
 *
 * While `LV_ZION_SUPPORT_MODE_ENABLED` is not "true" every support route already
 * answers 404 before it reads anything, so the credential is dead the moment the
 * flag flips. This is the durable half of that: it writes the termination and
 * its audit row so the record says why, and it is what the flag-off procedure
 * calls. The fifteen-minute absolute expiry is the backstop if it is not called.
 */
export async function terminateSupportSessionsForDisabledFlag(): Promise<number> {
  const db = getPartnerDb();
  requirePostgres(db);
  return withPassedTransactionContext(db, async (rawTx) => {
    const tx = asPassedTransactionContext(rawTx);
    const rows = await tx.all<Row>(
      `SELECT id, actor_user_id FROM partner_support_sessions
        WHERE terminated_at IS NULL ORDER BY id FOR UPDATE`,
    );
    for (const row of rows) {
      await terminateSupportSession(tx, {
        supportSessionId: text(row.id),
        actorUserId: text(row.actor_user_id),
        reason: "support_mode_disabled",
        route: "/api/partner/admin/support-sessions/context",
        method: "POST",
      });
    }
    return rows.length;
  });
}

// ---------------------------------------------------------------------------
// Start
// ---------------------------------------------------------------------------

async function recordStartAttempt(
  tx: PassedTransactionContext,
  input: Readonly<{
    actorUserId: string;
    subjectUserId: string;
    outcome: "succeeded" | "failed";
    failureCode: string | null;
    supportSessionId: string | null;
    reasonCategory: SupportReasonCategory;
    fingerprint: Buffer;
  }>,
): Promise<void> {
  await tx.run(
    `INSERT INTO partner_support_session_start_attempts
       (id, actor_user_id, subject_user_id, outcome, failure_code, support_session_id,
        reason_category, request_fingerprint_hash, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)`,
    [
      newId("ssa"),
      input.actorUserId,
      input.subjectUserId,
      input.outcome,
      input.failureCode,
      input.supportSessionId,
      input.reasonCategory,
      input.fingerprint,
    ],
  );
}

async function assertStartRateLimits(
  tx: PassedTransactionContext,
  actorUserId: string,
  subjectUserId: string,
): Promise<void> {
  const failures = await tx.get<Row>(
    `SELECT COUNT(*)::INTEGER AS count
       FROM partner_support_session_start_attempts
      WHERE actor_user_id = ? AND subject_user_id = ? AND outcome = 'failed'
        AND created_at > CURRENT_TIMESTAMP - (?::BIGINT * INTERVAL '1 millisecond')`,
    [actorUserId, subjectUserId, SUPPORT_SESSION_POLICY.failureWindowMs],
  );
  if (numberValue(failures?.count) >= SUPPORT_SESSION_POLICY.maxFailedStartsPerWindow) {
    throw new PartnerError(
      "support_start_rate_limited",
      "Too many support attempts for this member. Try again later.",
      429,
    );
  }
  // Successful starts are counted from their own ledger rows, so a refused
  // attempt can never spend one of the five in the rolling window.
  const successes = await tx.get<Row>(
    `SELECT COUNT(*)::INTEGER AS count
       FROM partner_support_session_start_attempts
      WHERE actor_user_id = ? AND subject_user_id = ? AND outcome = 'succeeded'
        AND created_at > CURRENT_TIMESTAMP - (?::BIGINT * INTERVAL '1 millisecond')`,
    [actorUserId, subjectUserId, SUPPORT_SESSION_POLICY.successWindowMs],
  );
  if (numberValue(successes?.count) >= SUPPORT_SESSION_POLICY.maxSuccessfulStartsPerWindow) {
    throw new PartnerError(
      "support_start_quota_exhausted",
      "This member has reached the daily support limit.",
      429,
    );
  }
  const cooldown = await tx.get<Row>(
    `SELECT 1 AS present
       FROM partner_support_session_start_attempts
      WHERE actor_user_id = ? AND subject_user_id = ? AND outcome = 'succeeded'
        AND created_at > CURRENT_TIMESTAMP - (?::BIGINT * INTERVAL '1 millisecond')`,
    [actorUserId, subjectUserId, SUPPORT_SESSION_POLICY.cooldownMs],
  );
  if (cooldown) {
    throw new PartnerError(
      "support_start_cooldown",
      "Wait for the support cooldown on this member before starting again.",
      429,
    );
  }
}

function dtoFromRows(session: Row, activity: Row): SupportSessionDto {
  return {
    id: text(session.id),
    actorUserId: text(session.actor_user_id),
    subjectUserId: text(activity.subject_user_id),
    reason: text(activity.reason),
    reasonCategory: text(activity.reason_category) as SupportReasonCategory,
    scopeKey: text(session.scope_key),
    scope: SUPPORT_SESSION_SCOPE_LABELS,
    startedAt: timestamp(session.started_at),
    expiresAt: timestamp(session.expires_at),
    lastUsedAt: optionalTimestamp(session.last_used_at),
    terminatedAt: optionalTimestamp(session.terminated_at),
    terminationReason: session.termination_reason === null || session.termination_reason === undefined
      ? null
      : text(session.termination_reason) as SupportTerminationReason,
  };
}

/**
 * Open a support session.
 *
 * The token is generated inside the transaction, stored only as a SHA-256 hash,
 * and returned out of band. It is deliberately NOT part of the idempotency
 * response body, so a replayed start returns the same metadata and no secret.
 */
export async function startSupportSession(
  actor: PartnerActor,
  input: Record<string, unknown>,
  idempotencyValue: unknown,
): Promise<SupportSessionStartResult> {
  assertSupportModeEnabled();
  const db = getPartnerDb();
  requirePostgres(db);

  const subjectUserId = subjectAccountId(input.accountId);
  const key = requireIdempotencyKey(idempotencyValue);
  const expectedTargetRevision = requiredRevision(input.expectedTargetRevision);
  const reason = requiredReason(input.reason);
  const reasonCategory = requireSupportReasonCategory(input.reasonCategory);
  if (subjectUserId === actor.user.id) {
    throw new PartnerError(
      "support_target_self",
      "Support mode is for another member's account.",
      400,
    );
  }

  const route = {
    path: "/api/partner/admin/support-sessions/start",
    method: "POST",
  } as const;
  const fingerprint = { subjectUserId, expectedTargetRevision, reason, reasonCategory };
  let issuedToken: string | undefined;
  let issuedExpiresAt: string | undefined;

  try {
    const result = await runAdminMutation(
      actor,
      SUPPORT_START_OPERATION,
      key,
      fingerprint,
      async (tx) => {
        await acquireCanonicalAuthorityLocks(tx, {
          userIds: [actor.user.id, subjectUserId],
        });
        await revalidateCurrentSession(tx, {
          sessionId: actor.sessionId,
          actorUserId: actor.user.id,
          requireAppAdmin: true,
        });
        await sweepExpiredSupportSessions(tx, actor.user.id, route);

        const resolved = await subjectAuthority(tx, subjectUserId);
        if (!resolved) throw new PartnerError("not_found", "The account was not found.", 404);
        const decision = supportSubjectDecision(resolved.authority);
        if (!decision.eligible) {
          throw new PartnerError(
            decision.code,
            decision.message,
            decision.code === "support_target_administrator" ? 403 : 409,
          );
        }
        if (numberValue(resolved.profile.account_revision, 1) !== expectedTargetRevision) {
          throw new PartnerError(
            "stale_account",
            "The account changed. Refresh before trying again.",
            409,
          );
        }

        const active = await tx.get<Row>(
          `SELECT id FROM partner_support_sessions
            WHERE actor_user_id = ? AND terminated_at IS NULL
            FOR UPDATE`,
          [actor.user.id],
        );
        if (active) {
          throw new PartnerError(
            "support_session_already_active",
            "End the open support session before starting another.",
            409,
          );
        }
        await assertStartRateLimits(tx, actor.user.id, subjectUserId);

        const token = newOpaqueToken();
        const supportSessionId = newId("sup");
        await tx.run(
          `INSERT INTO partner_support_sessions
             (id, actor_user_id, actor_session_id, token_hash, scope_key,
              request_fingerprint_hash, started_at, expires_at)
           VALUES (?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP,
                   CURRENT_TIMESTAMP + (?::BIGINT * INTERVAL '1 millisecond'))`,
          [
            supportSessionId,
            actor.user.id,
            actor.sessionId,
            Buffer.from(hashPartnerToken(token)),
            SUPPORT_SESSION_SCOPE_KEY,
            Buffer.from(hashPartnerToken(JSON.stringify(fingerprint))),
            SUPPORT_SESSION_POLICY.absoluteTtlMs,
          ],
        );
        const stored = await tx.get<Row>(
          `SELECT id, actor_user_id, scope_key, started_at, expires_at, last_used_at,
                  terminated_at, termination_reason
             FROM partner_support_sessions WHERE id = ?`,
          [supportSessionId],
        );
        if (!stored) {
          throw new PartnerError("support_session_unavailable", "Support mode is unavailable.", 503);
        }
        // Member-visible activity is created in the same transaction as the
        // session itself, so a member can never be viewed without a record.
        await tx.run(
          `INSERT INTO partner_support_session_activity
             (id, support_session_id, actor_user_id, subject_user_id, reason_category,
              reason, scope_key, started_at, expires_at, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)`,
          [
            newId("sac"),
            supportSessionId,
            actor.user.id,
            subjectUserId,
            reasonCategory,
            reason,
            SUPPORT_SESSION_SCOPE_KEY,
            stored.started_at,
            stored.expires_at,
          ],
        );
        await recordStartAttempt(tx, {
          actorUserId: actor.user.id,
          subjectUserId,
          outcome: "succeeded",
          failureCode: null,
          supportSessionId,
          reasonCategory,
          fingerprint: Buffer.from(hashPartnerToken(JSON.stringify(fingerprint))),
        });
        await appendSupportEvent(tx, {
          supportSessionId,
          eventType: "started",
          actorUserId: actor.user.id,
          route: route.path,
          method: route.method,
          outcome: "allowed",
          detailCode: reasonCategory,
        });

        const activity = await tx.get<Row>(
          `SELECT subject_user_id, reason, reason_category
             FROM partner_support_session_activity WHERE support_session_id = ?`,
          [supportSessionId],
        );
        const session = dtoFromRows(stored, activity ?? {});
        issuedToken = token;
        issuedExpiresAt = session.expiresAt;
        return {
          body: stripSupportCapabilities({
            session,
            subject: summarize(resolved.profile, resolved.authority),
          }),
          status: 201,
        };
      },
    );
    return {
      body: result.body,
      status: result.status,
      replay: result.replay,
      // A replay is a repeat of the same recorded answer, never a second
      // credential. Only the transaction that actually created the session
      // hands back a token.
      token: result.replay ? undefined : issuedToken,
      expiresAt: result.replay ? undefined : issuedExpiresAt,
    };
  } catch (error) {
    await recordFailedStart(db, actor, subjectUserId, reasonCategory, fingerprint, error);
    throw error;
  }
}

/**
 * Persist the failed start in its own transaction, because the transaction that
 * refused the start is rolled back by definition. Never masks the real error and
 * never acquires a nested connection.
 */
async function recordFailedStart(
  db: PartnerSql,
  actor: PartnerActor,
  subjectUserId: string,
  reasonCategory: SupportReasonCategory,
  fingerprint: unknown,
  error: unknown,
): Promise<void> {
  const failureCode = error instanceof PartnerError ? error.code : "internal_error";
  if (!/^[a-z][a-z0-9_]{2,63}$/.test(failureCode)) return;
  if (subjectUserId === actor.user.id) return;
  try {
    await withPassedTransactionContext(db, async (tx) => {
      await recordStartAttempt(tx, {
        actorUserId: actor.user.id,
        subjectUserId,
        outcome: "failed",
        failureCode,
        supportSessionId: null,
        reasonCategory,
        fingerprint: Buffer.from(hashPartnerToken(JSON.stringify(fingerprint))),
      });
    });
  } catch {
    // A frozen or removed account refuses every write that names it. The refusal
    // itself already denied the start, so the audit gap is fail-closed and the
    // original error is what the administrator sees.
  }
}

// ---------------------------------------------------------------------------
// Resolve, use, and terminate
// ---------------------------------------------------------------------------

type Denial = Readonly<{ code: string; message: string; status: number }>;

type ResolveOutcome<T> =
  | Readonly<{ kind: "ok"; context: SupportSessionContext; data: T }>
  | Readonly<{ kind: "denied"; denial: Denial }>;

function denial(code: string, message: string, status: number): Denial {
  return { code, message, status };
}

const INVALID_CREDENTIAL = denial(
  "support_session_invalid",
  "This support session is no longer available.",
  401,
);

/**
 * Run one piece of support-mode work under a live, revalidated support session.
 *
 * Every check happens inside one transaction on the passed client. A refusal is
 * returned rather than thrown so its termination and audit rows commit; the
 * PartnerError is raised afterwards, outside the transaction.
 */
export async function withSupportSession<T>(
  actor: PartnerActor,
  token: string | undefined,
  route: SupportRouteDescriptor,
  work: (
    tx: PassedTransactionContext,
    context: SupportSessionContext,
  ) => Promise<T>,
): Promise<{ context: SupportSessionContext; data: T }> {
  assertSupportModeEnabled();
  const db = getPartnerDb();
  requirePostgres(db);
  const path = normalizeSupportPath(route.path);
  const method = route.method;

  const outcome = await withPassedTransactionContext<ResolveOutcome<T>>(db, async (rawTx) => {
    const tx = asPassedTransactionContext(rawTx);
    if (!token) return { kind: "denied", denial: INVALID_CREDENTIAL };

    await sweepExpiredSupportSessions(tx, actor.user.id, { path, method });

    const session = await tx.get<Row>(
      `SELECT id, actor_user_id, actor_session_id, scope_key, started_at, expires_at,
              last_used_at, terminated_at, termination_reason,
              (expires_at <= CURRENT_TIMESTAMP) AS is_expired
         FROM partner_support_sessions
        WHERE token_hash = ?
        FOR UPDATE`,
      [Buffer.from(hashPartnerToken(token))],
    );
    if (!session) return { kind: "denied", denial: INVALID_CREDENTIAL };
    const supportSessionId = text(session.id);

    // A credential presented by anybody other than its own actor is refused
    // without touching the session it names.
    if (text(session.actor_user_id) !== actor.user.id) {
      return { kind: "denied", denial: INVALID_CREDENTIAL };
    }
    if (session.terminated_at !== null && session.terminated_at !== undefined) {
      return { kind: "denied", denial: INVALID_CREDENTIAL };
    }
    if (truthy(session.is_expired)) {
      await terminateSupportSession(tx, {
        supportSessionId,
        actorUserId: actor.user.id,
        reason: "absolute_expiry",
        route: path,
        method,
      });
      return { kind: "denied", denial: INVALID_CREDENTIAL };
    }
    // Support mode rides the exact sign-in session it was opened with. Signing
    // out, signing in again, or a session revocation ends it.
    if (text(session.actor_session_id) !== actor.sessionId) {
      await terminateSupportSession(tx, {
        supportSessionId,
        actorUserId: actor.user.id,
        reason: "actor_logout",
        route: path,
        method,
      });
      return { kind: "denied", denial: INVALID_CREDENTIAL };
    }

    try {
      await revalidateCurrentSession(tx, {
        sessionId: actor.sessionId,
        actorUserId: actor.user.id,
        requireAppAdmin: true,
      });
    } catch (error) {
      const code = error instanceof PartnerError ? error.code : "internal_error";
      await terminateSupportSession(tx, {
        supportSessionId,
        actorUserId: actor.user.id,
        reason: code === "admin_required" ? "actor_authority_lost" : "actor_account_lost",
        route: path,
        method,
      });
      return { kind: "denied", denial: INVALID_CREDENTIAL };
    }

    const activity = await tx.get<Row>(
      `SELECT subject_user_id, reason, reason_category
         FROM partner_support_session_activity
        WHERE support_session_id = ?`,
      [supportSessionId],
    );
    if (!activity) return { kind: "denied", denial: INVALID_CREDENTIAL };
    const subjectUserId = text(activity.subject_user_id);

    const resolved = await subjectAuthority(tx, subjectUserId);
    if (!resolved) {
      await terminateSupportSession(tx, {
        supportSessionId,
        actorUserId: actor.user.id,
        reason: "target_state_lost",
        route: path,
        method,
      });
      return { kind: "denied", denial: INVALID_CREDENTIAL };
    }
    const lostReason = terminationReasonForSubject(resolved.authority);
    if (lostReason) {
      await terminateSupportSession(tx, {
        supportSessionId,
        actorUserId: actor.user.id,
        reason: lostReason,
        route: path,
        method,
      });
      return {
        kind: "denied",
        denial: denial(
          "support_target_unavailable",
          "This account is not available for support mode.",
          409,
        ),
      };
    }

    // The positive allowlist. Anything not named is denied, and the denial is
    // audited against the live session before it is raised.
    const allowed = supportAllowlistEntry(path, method);
    if (!allowed || !allowed.requiresSupportSession) {
      await appendSupportEvent(tx, {
        supportSessionId,
        eventType: "used",
        actorUserId: actor.user.id,
        route: path,
        method,
        outcome: "denied",
        detailCode: "path_denied",
      });
      return {
        kind: "denied",
        denial: denial("support_path_denied", "Support mode does not include this page.", 403),
      };
    }

    // Use records the disclosure. It never moves the absolute expiry.
    await tx.run(
      `UPDATE partner_support_sessions SET last_used_at = CURRENT_TIMESTAMP WHERE id = ?`,
      [supportSessionId],
    );
    await appendSupportEvent(tx, {
      supportSessionId,
      eventType: "used",
      actorUserId: actor.user.id,
      route: path,
      method,
      outcome: "allowed",
      detailCode: allowed.kind,
    });

    const refreshed = await tx.get<Row>(
      `SELECT id, actor_user_id, scope_key, started_at, expires_at, last_used_at,
              terminated_at, termination_reason
         FROM partner_support_sessions WHERE id = ?`,
      [supportSessionId],
    );
    const context: SupportSessionContext = {
      session: dtoFromRows(refreshed ?? session, activity),
      subject: summarize(resolved.profile, resolved.authority),
      actorUserId: actor.user.id,
      allowed,
    };
    const data = await work(tx, context);
    return { kind: "ok", context, data };
  });

  if (outcome.kind === "denied") {
    throw new PartnerError(outcome.denial.code, outcome.denial.message, outcome.denial.status);
  }
  return { context: outcome.context, data: outcome.data };
}

/** GET /api/partner/admin/support-sessions/context */
export async function getSupportSessionContext(
  actor: PartnerActor,
  token: string | undefined,
): Promise<unknown> {
  const { context } = await withSupportSession(
    actor,
    token,
    { path: "/api/partner/admin/support-sessions/context", method: "GET" },
    async () => null,
  );
  return stripSupportCapabilities({
    session: context.session,
    subject: context.subject,
    scope: SUPPORT_SESSION_SCOPE_LABELS,
    allowlist: SUPPORT_SESSION_ALLOWLIST_SUMMARY,
  });
}

/**
 * The exact set of pages this credential can reach, reported so the interface
 * never has to guess and a reviewer can read the boundary off one response.
 */
const SUPPORT_SESSION_ALLOWLIST_SUMMARY = Object.freeze(
  SUPPORT_SESSION_ALLOWLIST.map((entry) => Object.freeze({
    path: entry.path,
    method: entry.method,
    kind: entry.kind,
    purpose: entry.purpose,
  })),
);

/** POST /api/partner/admin/support-sessions/exit */
export async function exitSupportSession(
  actor: PartnerActor,
  token: string | undefined,
): Promise<unknown> {
  const route = {
    path: "/api/partner/admin/support-sessions/exit",
    method: "POST",
  } as const;
  const { context } = await withSupportSession(actor, token, route, async (tx, resolved) => {
    await terminateSupportSession(tx, {
      supportSessionId: resolved.session.id,
      actorUserId: actor.user.id,
      reason: "explicit_exit",
      route: route.path,
      method: route.method,
    });
    return null;
  });
  return stripSupportCapabilities({
    session: { ...context.session, terminationReason: "explicit_exit" as SupportTerminationReason },
    subject: context.subject,
    ended: true,
  });
}

// ---------------------------------------------------------------------------
// The dedicated read-only member-view facades
// ---------------------------------------------------------------------------

/** GET /api/partner/admin/support-sessions/home */
export async function supportMemberHome(
  actor: PartnerActor,
  token: string | undefined,
): Promise<unknown> {
  const { context, data } = await withSupportSession(
    actor,
    token,
    { path: "/api/partner/admin/support-sessions/home", method: "GET" },
    async (tx, resolved) => {
      const placements = await tx.all<Row>(
        `SELECT membership.role,
                age_group.name AS age_group_name,
                partner_group.name AS group_name,
                partner_unit.name AS unit_name
           FROM partner_memberships membership
           LEFT JOIN partner_age_groups age_group ON age_group.id = membership.age_group_id
           LEFT JOIN partner_groups partner_group ON partner_group.id = membership.group_id
           LEFT JOIN partner_units partner_unit ON partner_unit.id = membership.unit_id
          WHERE membership.user_id = ? AND membership.active = 1
          ORDER BY membership.started_at DESC
          LIMIT 10`,
        [resolved.subject.userId],
      );
      return {
        placements: placements.map((row) => ({
          role: text(row.role),
          ageGroupName: text(row.age_group_name) || null,
          groupName: text(row.group_name) || null,
          unitName: text(row.unit_name) || null,
        })),
      };
    },
  );
  return stripSupportCapabilities({
    session: context.session,
    subject: context.subject,
    home: data,
  });
}

/** GET /api/partner/admin/support-sessions/module-access */
export async function supportModuleAccessExplanation(
  actor: PartnerActor,
  token: string | undefined,
): Promise<unknown> {
  const { context, data } = await withSupportSession(
    actor,
    token,
    { path: "/api/partner/admin/support-sessions/module-access", method: "GET" },
    async (tx, resolved) => {
      const rows = await tx.all<Row>(
        `SELECT catalog.module_key, catalog.display_name, catalog.status,
                catalog.access_policy, catalog.sort_order,
                (grant_row.id IS NOT NULL) AS granted
           FROM partner_module_catalog catalog
           LEFT JOIN partner_module_grants grant_row
             ON grant_row.module = catalog.module_key
            AND grant_row.user_id = ?
            AND grant_row.started_at <= CURRENT_TIMESTAMP
            AND grant_row.ended_at IS NULL
          ORDER BY catalog.sort_order, catalog.module_key`,
        [resolved.subject.userId],
      );
      return {
        modules: rows.map((row) => {
          const status = text(row.status);
          const granted = truthy(row.granted);
          const isPublic = text(row.access_policy) === "public";
          return {
            moduleKey: text(row.module_key),
            displayName: text(row.display_name),
            status,
            available: status === "active" && (isPublic || granted),
            // Plain-language explanation only. No administrator control, no
            // grant history, and no actor names travel with this facade.
            explanation: status !== "active"
              ? "This module is not open yet."
              : isPublic
                ? "This module is open to every member."
                : granted
                  ? "An administrator has turned this module on for this member."
                  : "This module is private and has not been turned on for this member.",
          };
        }),
      };
    },
  );
  return stripSupportCapabilities({
    session: context.session,
    subject: context.subject,
    moduleAccess: data,
  });
}

/** GET /api/partner/admin/support-sessions/worship */
export async function supportWorshipMemberView(
  actor: PartnerActor,
  token: string | undefined,
): Promise<unknown> {
  const { context, data } = await withSupportSession(
    actor,
    token,
    { path: "/api/partner/admin/support-sessions/worship", method: "GET" },
    async (tx, resolved) => {
      const rows = await tx.all<Row>(
        `SELECT service.service_date, service.service_slot, service.name AS service_name,
                service.local_start_time, service.timezone,
                duty_role.name AS duty_role_name,
                assignment.acknowledged_at
           FROM worship_assignments assignment
           JOIN worship_roster_entries roster ON roster.id = assignment.roster_entry_id
           JOIN worship_services service ON service.id = assignment.service_id
           JOIN worship_duty_roles duty_role ON duty_role.id = assignment.duty_role_id
          WHERE roster.user_id = ?
            AND assignment.state = 'published'
            AND service.state = 'published'
            AND service.service_date >= CURRENT_DATE
          ORDER BY service.service_date, service.local_start_time
          LIMIT 20`,
        [resolved.subject.userId],
      );
      return {
        duties: rows.map((row) => ({
          serviceDate: text(row.service_date instanceof Date
            ? row.service_date.toISOString().slice(0, 10)
            : row.service_date),
          serviceSlot: text(row.service_slot),
          serviceName: text(row.service_name),
          localStartTime: text(row.local_start_time),
          timeZone: text(row.timezone),
          dutyRoleName: text(row.duty_role_name),
          acknowledged: row.acknowledged_at !== null && row.acknowledged_at !== undefined,
        })),
      };
    },
  );
  return stripSupportCapabilities({
    session: context.session,
    subject: context.subject,
    worship: data,
  });
}

/** GET /api/partner/admin/support-sessions/rooms */
export async function supportRoomsMemberView(
  actor: PartnerActor,
  token: string | undefined,
): Promise<unknown> {
  const { context, data } = await withSupportSession(
    actor,
    token,
    { path: "/api/partner/admin/support-sessions/rooms", method: "GET" },
    async (tx, resolved) => {
      const rows = await tx.all<Row>(
        `SELECT id, booking_date, starts_at, ends_at, purpose, status,
                requested_resource_types
           FROM rooms_reservations
          WHERE owner_user_id = ?
            AND status IN ('confirmed', 'pending_legacy')
            AND booking_date >= CURRENT_DATE
          ORDER BY starts_at
          LIMIT 20`,
        [resolved.subject.userId],
      );
      return {
        reservations: rows.map((row) => ({
          id: text(row.id),
          bookingDate: text(row.booking_date instanceof Date
            ? row.booking_date.toISOString().slice(0, 10)
            : row.booking_date),
          startsAt: timestamp(row.starts_at),
          endsAt: timestamp(row.ends_at),
          purpose: text(row.purpose),
          status: text(row.status),
          resourceTypes: Array.isArray(row.requested_resource_types)
            ? row.requested_resource_types.map((value) => text(value))
            : [],
        })),
      };
    },
  );
  return stripSupportCapabilities({
    session: context.session,
    subject: context.subject,
    rooms: data,
  });
}

/** GET /api/partner/admin/support-sessions/activity */
export async function supportMemberActivity(
  actor: PartnerActor,
  token: string | undefined,
): Promise<unknown> {
  const { context, data } = await withSupportSession(
    actor,
    token,
    { path: "/api/partner/admin/support-sessions/activity", method: "GET" },
    async (tx, resolved) => {
      const rows = await tx.all<Row>(
        `SELECT activity.id, activity.reason_category, activity.reason,
                activity.started_at, activity.expires_at,
                session.terminated_at, session.termination_reason,
                actor_profile.display_name AS actor_display_name
           FROM partner_support_session_activity activity
           JOIN partner_support_sessions session
             ON session.id = activity.support_session_id
           JOIN partner_profiles actor_profile ON actor_profile.id = activity.actor_user_id
          WHERE activity.subject_user_id = ?
          ORDER BY activity.started_at DESC
          LIMIT 20`,
        [resolved.subject.userId],
      );
      return {
        activity: rows.map((row) => ({
          id: text(row.id),
          actorDisplayName: text(row.actor_display_name),
          reasonCategory: text(row.reason_category),
          reason: text(row.reason),
          startedAt: timestamp(row.started_at),
          expiresAt: timestamp(row.expires_at),
          endedAt: optionalTimestamp(row.terminated_at),
          endedReason: row.termination_reason === null || row.termination_reason === undefined
            ? null
            : text(row.termination_reason),
        })),
      };
    },
  );
  return stripSupportCapabilities({
    session: context.session,
    subject: context.subject,
    memberVisibleActivity: data,
  });
}
