import type { PartnerSql } from "./db";
import {
  PARTNER_REVOCATION_REASON_CODES,
  type AuthoritySnapshot,
  type CurrentSessionAuthorityInput,
  type PartnerRevocationReasonCode,
} from "./account-contracts";
import { PartnerError } from "./types";

type Row = Record<string, unknown>;

const PASSED_TRANSACTION = Symbol("partner-passed-transaction");
const APP_ADMIN_QUORUM_KEY = 728014520191;
const LIFECYCLE_EVENT_ADVISORY_PREFIX = "partner-lifecycle-event:";
const passedTransactions = new WeakSet<object>();
type CanonicalAuthorityState = Readonly<{
  users: Set<string>;
  domainKeys: Set<string>;
  leadershipScopes: Set<string>;
  partnerInvitationIds: Set<string>;
  worshipInvitationIds: Set<string>;
  quorum: boolean;
  lifecycleEvents: boolean;
  transitionWitness?: Readonly<{
    targetUserId: string;
    actorUserId: string;
    userIds: readonly string[];
    domainAdvisoryKeys: readonly string[];
    leadershipScopeKeys: readonly string[];
    partnerInvitationIds: readonly string[];
    worshipInvitationIds: readonly string[];
  }>;
}>;
const canonicalAuthorityState = new WeakMap<object, CanonicalAuthorityState>();

/** A transaction handle explicitly handed down by the caller. */
export type PassedTransactionContext = PartnerSql & {
  readonly [PASSED_TRANSACTION]: true;
};

/**
 * Mark the handle delivered by a PartnerSql.transaction callback.  Callers
 * must invoke this only at that callback boundary.  The WeakSet keeps a pool
 * or an arbitrary adapter from satisfying the transaction-only APIs by cast.
 */
function markPassedTransactionContext(tx: PartnerSql): PassedTransactionContext {
  if (!tx || typeof tx.run !== "function" || typeof tx.get !== "function") {
    throw new TypeError("A live transaction client is required.");
  }
  passedTransactions.add(tx as object);
  return tx as PassedTransactionContext;
}

export function asPassedTransactionContext(tx: PartnerSql): PassedTransactionContext {
  if (!tx || typeof tx.run !== "function" || typeof tx.get !== "function") {
    throw new TypeError("A live transaction client is required.");
  }
  if (!passedTransactions.has(tx as object)) {
    throw new TypeError("A transaction callback client is required; a pool or unbranded client is not accepted.");
  }
  return tx as PassedTransactionContext;
}

export const passedTransactionContext = asPassedTransactionContext;

export async function withPassedTransactionContext<T>(
  db: PartnerSql,
  work: (tx: PassedTransactionContext) => Promise<T>,
): Promise<T> {
  return db.transaction(async (tx) => work(markPassedTransactionContext(tx)));
}

function uniqueSortedUserIds(userIds: readonly string[]): string[] {
  return [...new Set(userIds.map((value) => value.trim()).filter(Boolean))].sort();
}

function uniqueSortedLeadershipScopeKeys(scopeKeys: readonly string[]): string[] {
  return [...new Set(scopeKeys.map((value) => value.trim()).filter(Boolean))].sort();
}

function enabledFlag(value: unknown): boolean {
  return value === true || value === 1 || value === "1" || value === "true";
}

/**
 * Derive the lock keys for every leadership scope an invitation can grant.
 * The invitation row is the discovery source, so callers can lock the exact
 * scope before the invitation row or profile is locked.
 */
export function leadershipScopeKeysFromInvitation(
  invitation: Readonly<Record<string, unknown>>,
): string[] {
  const role = String(invitation.role ?? "");
  const groupId = String(invitation.group_id ?? "").trim();
  const unitId = String(invitation.unit_id ?? "").trim();
  const keys: string[] = [];
  if ((role === "group_leader" || enabledFlag(invitation.grant_group_leader)) && groupId) {
    keys.push(`partner-leadership-scope:group_leader:${groupId}`);
  }
  if ((role === "unit_leader" || enabledFlag(invitation.grant_unit_leader)) && unitId) {
    keys.push(`partner-leadership-scope:unit_leader:${unitId}`);
  }
  return uniqueSortedLeadershipScopeKeys(keys);
}

export function assertHeldLeadershipScopeLocks(
  tx: PassedTransactionContext,
  scopeKeys: readonly string[],
): string[] {
  const context = asPassedTransactionContext(tx);
  const required = uniqueSortedLeadershipScopeKeys(scopeKeys);
  if (context.dialect !== "postgres") return required;
  const held = canonicalAuthorityState.get(context)?.leadershipScopes;
  if (!held || !required.every((scopeKey) => held.has(scopeKey))) {
    throw new PartnerError(
      "authority_lock_order_violation",
      "All leadership scopes must be locked before account rows are touched.",
      409,
    );
  }
  return required;
}

async function advisoryUserLock(
  tx: PassedTransactionContext,
  userId: string,
): Promise<void> {
  if (tx.dialect !== "postgres") return;
  await tx.run(
    "SELECT pg_advisory_xact_lock(hashtext(?))",
    [`partner-user-authority:${userId}`],
  );
}

export async function acquireUserAuthorityLock(
  tx: PassedTransactionContext,
  userId: string,
): Promise<void> {
  await advisoryUserLock(asPassedTransactionContext(tx), userId);
}

export const lockUserAuthority = acquireUserAuthorityLock;

export async function acquireUserAuthorityLocks(
  tx: PassedTransactionContext,
  userIds: readonly string[],
): Promise<string[]> {
  const context = asPassedTransactionContext(tx);
  const ids = uniqueSortedUserIds(userIds);
  for (const userId of ids) await advisoryUserLock(context, userId);
  return ids;
}

export type CanonicalAuthorityLockOptions = Readonly<{
  userIds: readonly string[];
  needsAppAdminQuorum?: boolean;
  leadershipScopeKeys?: readonly string[];
  domainAdvisoryKeys?: readonly string[];
  organizationAdvisoryKeys?: readonly string[];
  partnerInvitationIds?: readonly string[];
  worshipInvitationIds?: readonly string[];
  includeLifecycleEvent?: boolean;
  transitionWitness?: Readonly<{
    targetUserId: string;
    actorUserId: string;
    userIds?: readonly string[];
    domainAdvisoryKeys?: readonly string[];
    leadershipScopeKeys?: readonly string[];
    partnerInvitationIds?: readonly string[];
    worshipInvitationIds?: readonly string[];
  }>;
}>;

function uniqueSortedDomainKeys(keys: readonly string[]): string[] {
  return [...new Set(keys.map((value) => value.trim()).filter(Boolean))].sort();
}

function canonicalRequirements(
  options: CanonicalAuthorityLockOptions,
): {
  users: string[];
  leadershipScopes: string[];
  domainKeys: string[];
  partnerInvitationIds: string[];
  worshipInvitationIds: string[];
} {
  const leadershipScopes = uniqueSortedLeadershipScopeKeys(options.leadershipScopeKeys ?? []);
  const domainKeys = uniqueSortedDomainKeys([
    ...(options.domainAdvisoryKeys ?? []),
    ...(options.organizationAdvisoryKeys ?? []),
  ]);
  return {
    users: uniqueSortedUserIds(options.userIds),
    leadershipScopes,
    domainKeys,
    partnerInvitationIds: uniqueSortedDomainKeys(options.partnerInvitationIds ?? []),
    worshipInvitationIds: uniqueSortedDomainKeys(options.worshipInvitationIds ?? []),
  };
}

function transitionWitnessRequirements(
  options: CanonicalAuthorityLockOptions,
): ReturnType<typeof canonicalRequirements> | undefined {
  const witness = options.transitionWitness;
  if (!witness) return undefined;
  return canonicalRequirements({
    userIds: witness.userIds ?? options.userIds,
    domainAdvisoryKeys: witness.domainAdvisoryKeys ?? options.domainAdvisoryKeys,
    organizationAdvisoryKeys: witness.domainAdvisoryKeys
      ? undefined
      : options.organizationAdvisoryKeys,
    leadershipScopeKeys: witness.leadershipScopeKeys ?? options.leadershipScopeKeys,
    partnerInvitationIds: witness.partnerInvitationIds ?? options.partnerInvitationIds,
    worshipInvitationIds: witness.worshipInvitationIds ?? options.worshipInvitationIds,
  });
}

async function recordTransitionAuthorityWitness(
  context: PassedTransactionContext,
  options: CanonicalAuthorityLockOptions,
): Promise<void> {
  if (!options.transitionWitness || context.dialect !== "postgres") return;
  const requirements = transitionWitnessRequirements(options)!;
  const targetUserId = options.transitionWitness.targetUserId.trim();
  const actorUserId = options.transitionWitness.actorUserId.trim();
  if (!targetUserId || !actorUserId) {
    throw new PartnerError(
      "authority_lock_order_violation",
      "A transition witness requires target and actor user IDs.",
      409,
    );
  }
  await context.get(
    `SELECT partner_internal.record_transition_authority_witness(
       ?, ?, ?::TEXT::JSONB, ?::TEXT::JSONB, ?::TEXT::JSONB, ?::TEXT::JSONB, ?::TEXT::JSONB, ?, ?
     ) AS recorded`,
    [
      targetUserId,
      actorUserId,
      JSON.stringify(requirements.users),
      JSON.stringify(requirements.domainKeys),
      JSON.stringify(requirements.leadershipScopes),
      JSON.stringify(requirements.partnerInvitationIds),
      JSON.stringify(requirements.worshipInvitationIds),
      options.needsAppAdminQuorum === true,
      options.includeLifecycleEvent === true,
    ],
  );
}

/**
 * Acquire the shared account lock sequence.  Each phase is explicit so a
 * recording adapter can prove that callers cannot introduce a lock inversion.
 */
export async function acquireCanonicalAuthorityLocks(
  tx: PassedTransactionContext,
  options: CanonicalAuthorityLockOptions,
): Promise<string[]> {
  const context = asPassedTransactionContext(tx);
  const existing = canonicalAuthorityState.get(context);
  if (existing) {
    throw new PartnerError(
      "authority_lock_order_violation",
      "The canonical authority lock sequence may be acquired only once.",
      409,
    );
  }
  const {
    users: ids,
    leadershipScopes: scopeKeys,
    domainKeys,
    partnerInvitationIds,
    worshipInvitationIds,
  } = canonicalRequirements(options);
  const witnessRequirements = transitionWitnessRequirements(options);
  if (context.dialect !== "postgres") return ids;

  if (options.needsAppAdminQuorum) {
    await context.run("SELECT pg_advisory_xact_lock(?)", [APP_ADMIN_QUORUM_KEY]);
  }

  await acquireUserAuthorityLocks(context, ids);

  for (const scopeKey of [...domainKeys, ...scopeKeys].sort()) {
    await context.run(
      "SELECT pg_advisory_xact_lock(hashtext(?))",
      [scopeKey],
    );
  }

  if (options.includeLifecycleEvent) {
    for (const userId of ids) {
      await context.run(
        "SELECT pg_advisory_xact_lock(hashtext(?))",
        [`${LIFECYCLE_EVENT_ADVISORY_PREFIX}${userId}`],
      );
    }
  }

  await recordTransitionAuthorityWitness(context, options);

  for (const userId of ids) {
    if (partnerInvitationIds.length === 0) {
      await context.run(
        "SELECT id FROM partner_invitations WHERE accepted_by_user_id = ? ORDER BY id FOR UPDATE",
        [userId],
      );
    }
    if (worshipInvitationIds.length === 0) {
      await context.run(
        "SELECT id FROM worship_invitations WHERE accepted_by_user_id = ? ORDER BY id FOR UPDATE",
        [userId],
      );
    }
  }
  if (partnerInvitationIds.length > 0) {
    await context.run(
      `SELECT id FROM partner_invitations
        WHERE id IN (${partnerInvitationIds.map(() => "?").join(", ")})
        ORDER BY id FOR UPDATE`,
      partnerInvitationIds,
    );
  }
  if (worshipInvitationIds.length > 0) {
    await context.run(
      `SELECT id FROM worship_invitations
        WHERE id IN (${worshipInvitationIds.map(() => "?").join(", ")})
        ORDER BY id FOR UPDATE`,
      worshipInvitationIds,
    );
  }

  for (const userId of ids) {
    await context.run(
      "SELECT id, active, lifecycle_state, lifecycle_version, account_revision, auth_generation, transfer_in_progress, deleted_at, auth_locked_at FROM partner_profiles WHERE id = ? ORDER BY id FOR UPDATE",
      [userId],
    );
  }
  for (const userId of ids) {
    await context.run(
      "SELECT id FROM partner_sessions WHERE user_id = ? ORDER BY id FOR UPDATE",
      [userId],
    );
  }
  for (const userId of ids) {
    await context.run(
      "SELECT user_id FROM partner_pin_credentials WHERE user_id = ? ORDER BY user_id FOR UPDATE",
      [userId],
    );
    await context.run(
      "SELECT user_id FROM partner_password_credentials WHERE user_id = ? ORDER BY user_id FOR UPDATE",
      [userId],
    );
    await context.run(
      "SELECT id FROM partner_email_auth_tokens WHERE user_id = ? ORDER BY id FOR UPDATE",
      [userId],
    );
    await context.run(
      "SELECT id FROM partner_email_change_requests WHERE user_id = ? ORDER BY id FOR UPDATE",
      [userId],
    );
    await context.run(
      "SELECT id FROM partner_webauthn_credentials WHERE user_id = ? ORDER BY id FOR UPDATE",
      [userId],
    );
    await context.run(
      "SELECT id FROM partner_webauthn_challenges WHERE user_id = ? OR session_id IN (SELECT id FROM partner_sessions WHERE user_id = ?) ORDER BY id FOR UPDATE",
      [userId, userId],
    );
    await context.run(
      "SELECT id FROM partner_recovery_tokens WHERE target_user_id = ? OR issued_by_user_id = ? ORDER BY id FOR UPDATE",
      [userId, userId],
    );
    await context.run(
      "SELECT id FROM partner_restricted_enrollment_sessions WHERE user_id = ? ORDER BY id FOR UPDATE",
      [userId],
    );
    await context.run(
      "SELECT recipient_hash FROM partner_identities WHERE user_id = ? ORDER BY recipient_hash FOR UPDATE",
      [userId],
    );
    await context.run(
      "SELECT id FROM partner_phone_identities WHERE user_id = ? ORDER BY id FOR UPDATE",
      [userId],
    );
    await context.run(
      "SELECT id FROM partner_phone_verification_attempts WHERE user_id = ? ORDER BY id FOR UPDATE",
      [userId],
    );
    await context.run(
      "SELECT id FROM partner_calendar_feeds WHERE user_id = ? ORDER BY id FOR UPDATE",
      [userId],
    );
    await context.run(
      "SELECT id FROM worship_calendar_feeds WHERE user_id = ? ORDER BY id FOR UPDATE",
      [userId],
    );
  }
  for (const userId of ids) {
    await context.run(
      "SELECT id FROM partner_global_role_appointments WHERE user_id = ? ORDER BY id FOR UPDATE",
      [userId],
    );
    await context.run(
      "SELECT id FROM partner_scoped_role_appointments WHERE user_id = ? ORDER BY id FOR UPDATE",
      [userId],
    );
    await context.run(
      "SELECT id FROM partner_roster_placements WHERE user_id = ? ORDER BY id FOR UPDATE",
      [userId],
    );
    await context.run(
      "SELECT id FROM partner_leader_appointments WHERE user_id = ? ORDER BY id FOR UPDATE",
      [userId],
    );
  }
  for (const userId of ids) {
    await context.run(
      "SELECT id FROM partner_module_grants WHERE user_id = ? ORDER BY id FOR UPDATE",
      [userId],
    );
    await context.run(
      "SELECT id FROM partner_module_denials WHERE user_id = ? ORDER BY id FOR UPDATE",
      [userId],
    );
  }
  for (const userId of ids) {
    await context.run(
      "SELECT id FROM worship_enrollment_sessions WHERE user_id = ? ORDER BY id FOR UPDATE",
      [userId],
    );
    await context.run(
      "SELECT id FROM worship_department_memberships WHERE user_id = ? ORDER BY id FOR UPDATE",
      [userId],
    );
    await context.run(
      "SELECT id FROM partner_group_join_links WHERE created_by_user_id = ? ORDER BY id FOR UPDATE",
      [userId],
    );
    await context.run(
      "SELECT id FROM partner_account_lifecycle_reviews WHERE user_id = ? ORDER BY id FOR UPDATE",
      [userId],
    );
    await context.run(
      "SELECT id FROM partner_outbox WHERE user_id = ? ORDER BY id FOR UPDATE",
      [userId],
    );
  }
  if (options.includeLifecycleEvent) {
    for (const userId of ids) {
      await context.run(
        "SELECT id FROM partner_account_lifecycle_events WHERE user_id = ? ORDER BY id FOR UPDATE",
        [userId],
      );
    }
  }
  canonicalAuthorityState.set(context, {
    users: new Set(ids),
    domainKeys: new Set(domainKeys),
    leadershipScopes: new Set(scopeKeys),
    partnerInvitationIds: new Set(partnerInvitationIds),
    worshipInvitationIds: new Set(worshipInvitationIds),
    quorum: options.needsAppAdminQuorum === true,
    lifecycleEvents: options.includeLifecycleEvent === true,
    ...(options.transitionWitness
      ? {
        transitionWitness: {
          targetUserId: options.transitionWitness.targetUserId.trim(),
          actorUserId: options.transitionWitness.actorUserId.trim(),
          userIds: witnessRequirements?.users ?? [],
          domainAdvisoryKeys: witnessRequirements?.domainKeys ?? [],
          leadershipScopeKeys: witnessRequirements?.leadershipScopes ?? [],
          partnerInvitationIds: witnessRequirements?.partnerInvitationIds ?? [],
          worshipInvitationIds: witnessRequirements?.worshipInvitationIds ?? [],
        },
      }
      : {}),
  });
  return ids;
}

export const acquireAuthorityLocks = acquireCanonicalAuthorityLocks;

/**
 * Reuse a completed canonical lock sequence inside a helper called by the
 * same transaction.  This keeps activation helpers from reacquiring locks in
 * a later phase after enrollment has already started mutating the account.
 */
export async function ensureCanonicalAuthorityLocks(
  tx: PassedTransactionContext,
  requirements: readonly string[] | CanonicalAuthorityLockOptions,
): Promise<string[]> {
  const context = asPassedTransactionContext(tx);
  const options: CanonicalAuthorityLockOptions = Array.isArray(requirements)
    ? { userIds: [...(requirements as readonly string[])] }
    : requirements as CanonicalAuthorityLockOptions;
  const {
    users: ids,
    leadershipScopes: scopeKeys,
    domainKeys,
    partnerInvitationIds,
    worshipInvitationIds,
  } = canonicalRequirements(options);
  const held = canonicalAuthorityState.get(context);
  if (
    held
    && ids.every((userId) => held.users.has(userId))
    && scopeKeys.every((scopeKey) => held.leadershipScopes.has(scopeKey))
    && domainKeys.every((key) => held.domainKeys.has(key))
    && partnerInvitationIds.every((invitationId) => held.partnerInvitationIds.has(invitationId))
    && worshipInvitationIds.every((invitationId) => held.worshipInvitationIds.has(invitationId))
    && (!options.needsAppAdminQuorum || held.quorum)
    && (!options.includeLifecycleEvent || held.lifecycleEvents)
  ) return ids;
  throw new PartnerError(
    "authority_lock_order_violation",
    held
      ? "The canonical authority lock set cannot be expanded after acquisition."
      : "The canonical authority lock set has not been acquired.",
    409,
  );
}

function canonicalRequirementsExactlyMatch(
  state: CanonicalAuthorityState,
  requirements: CanonicalAuthorityLockOptions,
): boolean {
  const normalized = canonicalRequirements(requirements);
  const witnessRequirements = transitionWitnessRequirements(requirements);
  const heldWitness = state.transitionWitness;
  const witnessMatches = heldWitness !== undefined
    && witnessRequirements !== undefined
    && heldWitness.targetUserId === requirements.transitionWitness?.targetUserId.trim()
    && heldWitness.actorUserId === requirements.transitionWitness?.actorUserId.trim()
    && heldWitness.userIds.length === witnessRequirements.users.length
    && heldWitness.userIds.every((userId, index) => userId === witnessRequirements.users[index])
    && heldWitness.domainAdvisoryKeys.length === witnessRequirements.domainKeys.length
    && heldWitness.domainAdvisoryKeys.every((key, index) => key === witnessRequirements.domainKeys[index])
    && heldWitness.leadershipScopeKeys.length === witnessRequirements.leadershipScopes.length
    && heldWitness.leadershipScopeKeys.every((key, index) => key === witnessRequirements.leadershipScopes[index])
    && heldWitness.partnerInvitationIds.length === witnessRequirements.partnerInvitationIds.length
    && heldWitness.partnerInvitationIds.every((id, index) => id === witnessRequirements.partnerInvitationIds[index])
    && heldWitness.worshipInvitationIds.length === witnessRequirements.worshipInvitationIds.length
    && heldWitness.worshipInvitationIds.every((id, index) => id === witnessRequirements.worshipInvitationIds[index]);
  return normalized.users.length === state.users.size
    && normalized.users.every((userId) => state.users.has(userId))
    && normalized.leadershipScopes.length === state.leadershipScopes.size
    && normalized.leadershipScopes.every((scope) => state.leadershipScopes.has(scope))
    && normalized.domainKeys.length === state.domainKeys.size
    && normalized.domainKeys.every((key) => state.domainKeys.has(key))
    && normalized.partnerInvitationIds.length === state.partnerInvitationIds.size
    && normalized.partnerInvitationIds.every((id) => state.partnerInvitationIds.has(id))
    && normalized.worshipInvitationIds.length === state.worshipInvitationIds.size
    && normalized.worshipInvitationIds.every((id) => state.worshipInvitationIds.has(id))
    && state.quorum === (requirements.needsAppAdminQuorum === true)
    && state.lifecycleEvents === (requirements.includeLifecycleEvent === true)
    && witnessMatches;
}

function assertExactCanonicalAuthorityTransaction(
  context: PassedTransactionContext,
  requirements: CanonicalAuthorityLockOptions,
): void {
  const state = canonicalAuthorityState.get(context);
  if (!state || !canonicalRequirementsExactlyMatch(state, requirements)) {
    throw new PartnerError(
      "authority_lock_order_violation",
      "The profile transition requires the exact canonical authority state.",
      409,
    );
  }
}

/** Assertion-only view used by helpers that are already inside the canonical lock phase. */
export function asCanonicalAuthorityTransaction(
  tx: PassedTransactionContext,
  requirements?: CanonicalAuthorityLockOptions,
): PassedTransactionContext {
  const context = asPassedTransactionContext(tx);
  if (context.dialect !== "postgres") return context;
  const state = canonicalAuthorityState.get(context);
  if (!state) {
    throw new PartnerError(
      "authority_lock_order_violation",
      "The canonical authority lock set has not been acquired.",
      409,
    );
  }
  if (requirements) {
    const normalized = canonicalRequirements(requirements);
    if (
      !normalized.users.every((userId) => state.users.has(userId))
      || !normalized.leadershipScopes.every((scope) => state.leadershipScopes.has(scope))
      || !normalized.domainKeys.every((key) => state.domainKeys.has(key))
      || !normalized.partnerInvitationIds.every((invitationId) => state.partnerInvitationIds.has(invitationId))
      || !normalized.worshipInvitationIds.every((invitationId) => state.worshipInvitationIds.has(invitationId))
      || (requirements.needsAppAdminQuorum === true && !state.quorum)
      || (requirements.includeLifecycleEvent === true && !state.lifecycleEvents)
    ) {
      throw new PartnerError(
        "authority_lock_order_violation",
        "The required canonical authority locks are not held.",
        409,
      );
    }
  }
  return context;
}

export type AtomicProfileTransitionInput = Readonly<{
  userId: string;
  fromState: string;
  toState: string;
  expectedLifecycleVersion: number;
  expectedAccountRevision: number;
  expectedAuthGeneration: number;
  active: boolean;
  actorUserId: string;
  sessionId?: string | null;
  eventType: "suspended" | "deletion_review_started" | "deletion_review_approved" | "deletion_review_cancelled" | "reactivated";
  reasonCode: PartnerRevocationReasonCode;
  reason: string;
  /** The exact canonical lock state already acquired by the caller. */
  canonicalAuthority: CanonicalAuthorityLockOptions;
}>;

/**
 * The only application entry point for a lifecycle profile update.  The
 * database function owns the guarded update, revision effects, and session
 * revocation in one transaction boundary.
 */
export async function transitionProfileAtomically(
  tx: PassedTransactionContext,
  input: AtomicProfileTransitionInput,
): Promise<Row> {
  const context = asPassedTransactionContext(tx);
  if (context.dialect !== "postgres") {
    throw new PartnerError(
      "account_lifecycle_unavailable",
      "Account lifecycle management requires the PostgreSQL foundation.",
      503,
    );
  }
  const canonicalAuthority = input.canonicalAuthority;
  if (!canonicalAuthority) {
    throw new PartnerError(
      "authority_lock_order_violation",
      "A canonical authority lock state is required before a profile transition.",
      409,
    );
  }
  const requiredUsers = new Set([input.userId.trim(), input.actorUserId.trim()]);
  const suppliedUsers = new Set(canonicalAuthority.userIds.map((userId) => userId.trim()));
  if (
    !canonicalAuthority.needsAppAdminQuorum
    || !canonicalAuthority.includeLifecycleEvent
    || [...requiredUsers].some((userId) => !suppliedUsers.has(userId))
  ) {
    throw new PartnerError(
      "authority_lock_order_violation",
      "The profile transition requires quorum, actor and target user, and lifecycle-event locks.",
      409,
    );
  }
  const isInvitationActivation = input.sessionId == null
    && input.fromState === "operational"
    && input.toState === "operational"
    && input.active;
  const suppliedInvitationIds = [
    ...(canonicalAuthority.partnerInvitationIds ?? []),
    ...(canonicalAuthority.worshipInvitationIds ?? []),
  ].map((invitationId) => invitationId.trim()).filter(Boolean);
  const suppliedDomainKeys = [
    ...(canonicalAuthority.domainAdvisoryKeys ?? []),
    ...(canonicalAuthority.organizationAdvisoryKeys ?? []),
  ].map((key) => key.trim()).filter(Boolean);
  if (isInvitationActivation && (suppliedInvitationIds.length === 0 || suppliedDomainKeys.length === 0)) {
    throw new PartnerError(
      "authority_lock_order_violation",
      "Invitation activation requires exact invitation and domain lock state.",
      409,
    );
  }
  asCanonicalAuthorityTransaction(context, canonicalAuthority);
  if (
    !canonicalAuthority.transitionWitness
    || canonicalAuthority.transitionWitness.targetUserId.trim() !== input.userId.trim()
    || canonicalAuthority.transitionWitness.actorUserId.trim() !== input.actorUserId.trim()
  ) {
    throw new PartnerError(
      "authority_lock_order_violation",
      "The profile transition requires its exact database-owned witness.",
      409,
    );
  }
  assertExactCanonicalAuthorityTransaction(context, canonicalAuthority);
  const row = await context.get<Row>(
    `SELECT * FROM partner_internal.transition_profile(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      input.userId,
      input.fromState,
      input.toState,
      input.expectedLifecycleVersion,
      input.expectedAccountRevision,
      input.expectedAuthGeneration,
      input.active ? 1 : 0,
      input.actorUserId,
      input.sessionId ?? null,
      input.eventType,
      input.reasonCode,
      input.reason,
    ],
  );
  if (!row) {
    throw new PartnerError(
      "account_lifecycle_unavailable",
      "The database did not return the transitioned account.",
      503,
    );
  }
  return row;
}

/** Advance authority revisions through the one application-facing atomic API. */
export async function advanceAuthorityRevisionAtomically(
  tx: PassedTransactionContext,
  userId: string,
): Promise<void> {
  const context = asPassedTransactionContext(tx);
  if (context.dialect !== "postgres") {
    throw new PartnerError(
      "account_lifecycle_unavailable",
      "Authority revision management requires the PostgreSQL foundation.",
      503,
    );
  }
  asCanonicalAuthorityTransaction(context, { userIds: [userId] });
  await context.run(
    "SELECT partner_internal.advance_authority(?)",
    [userId],
  );
}

export function hasCanonicalAuthorityLocks(tx: PassedTransactionContext): boolean {
  const context = asPassedTransactionContext(tx);
  return context.dialect !== "postgres" || canonicalAuthorityState.has(context);
}

function numberValue(value: unknown, fallback = 0): number {
  const parsed = typeof value === "number" ? value : Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function textValue(value: unknown): string {
  return value instanceof Date ? value.toISOString() : String(value ?? "");
}

function authorityFailure(message: string, status = 401): PartnerError {
  return new PartnerError("session_revalidation_failed", message, status);
}

/** Recheck the exact current session and current app-admin appointment. */
export async function revalidateCurrentSession(
  tx: PassedTransactionContext,
  input: CurrentSessionAuthorityInput,
): Promise<AuthoritySnapshot> {
  const context = asPassedTransactionContext(tx);
  const sessionId = input.sessionId.trim();
  const actorUserId = input.actorUserId.trim();
  if (!sessionId || !actorUserId) throw authorityFailure("The current session is unavailable.");
  if (context.dialect !== "postgres") {
    throw new PartnerError(
      "session_revalidation_unavailable",
      "Current-session revalidation is unavailable on the compatibility database.",
      503,
    );
  }

  const row = await context.get<Row>(
    `SELECT s.id AS session_id, s.user_id, s.expires_at,
            s.auth_generation AS session_auth_generation,
            s.profile_lifecycle_version,
            p.auth_generation, p.lifecycle_version,
            (admin.id IS NOT NULL) AS is_app_admin
       FROM partner_sessions s
       JOIN partner_profiles p ON p.id = s.user_id
       LEFT JOIN partner_global_role_appointments admin
         ON admin.user_id = p.id
        AND admin.role = 'app_admin'
        AND admin.started_at <= CURRENT_TIMESTAMP
        AND admin.ended_at IS NULL
      WHERE s.id = ?
        AND s.user_id = ?
        AND s.revoked_at IS NULL
        AND s.expires_at::TIMESTAMPTZ > CURRENT_TIMESTAMP
        AND (s.absolute_expires_at IS NULL OR s.absolute_expires_at::TIMESTAMPTZ > CURRENT_TIMESTAMP)
        AND s.auth_generation = p.auth_generation
        AND s.profile_lifecycle_version = p.lifecycle_version
        AND p.active = 1
        AND p.lifecycle_state = 'operational'
        AND p.deleted_at IS NULL
        AND p.auth_locked_at IS NULL
        AND p.transfer_in_progress = FALSE`,
    [sessionId, actorUserId],
  );
  if (!row) throw authorityFailure("The current session is no longer valid.");

  const authGeneration = numberValue(row.auth_generation);
  const lifecycleVersion = numberValue(row.lifecycle_version);
  if (
    input.expectedAuthGeneration !== undefined
    && authGeneration !== input.expectedAuthGeneration
  ) throw authorityFailure("The current session changed. Refresh and try again.", 409);
  if (
    input.expectedLifecycleVersion !== undefined
    && lifecycleVersion !== input.expectedLifecycleVersion
  ) throw authorityFailure("The account state changed. Refresh and try again.", 409);
  const isAppAdmin = row.is_app_admin === true || row.is_app_admin === 1 || row.is_app_admin === "t";
  if (input.requireAppAdmin && !isAppAdmin) {
    throw new PartnerError("admin_required", "Administrator access is required.", 403);
  }
  return {
    sessionId,
    actorUserId,
    authGeneration,
    lifecycleVersion,
    isAppAdmin,
    expiresAt: textValue(row.expires_at),
  };
}

export const revalidateExactCurrentSession = revalidateCurrentSession;

export type LastAdminQuorumInput = Readonly<{
  removingUserId: string;
}>;

/**
 * Count active administrators who are eligible to authenticate right now.  A
 * currently signed-out administrator still protects the quorum.  The actor
 * making the mutation is checked separately with revalidateCurrentSession.
 */
export async function assertLastAdminQuorum(
  tx: PassedTransactionContext,
  input: LastAdminQuorumInput,
): Promise<number> {
  const context = asPassedTransactionContext(tx);
  if (context.dialect !== "postgres") {
    throw new PartnerError(
      "admin_quorum_unavailable",
      "Administrator quorum is unavailable on the compatibility database.",
      503,
    );
  }
  const row = await context.get<Row>(
    `SELECT COUNT(DISTINCT profile.id)::INTEGER AS count
       FROM partner_profiles profile
       JOIN partner_global_role_appointments appointment
         ON appointment.user_id = profile.id
        AND appointment.role = 'app_admin'
        AND appointment.started_at <= CURRENT_TIMESTAMP
        AND appointment.ended_at IS NULL
       WHERE profile.active = 1
         AND profile.lifecycle_state = 'operational'
         AND profile.deleted_at IS NULL
         AND profile.auth_locked_at IS NULL
         AND profile.transfer_in_progress = FALSE
         AND EXISTS (
           SELECT 1
             FROM partner_password_credentials password
            WHERE password.user_id = profile.id
              AND password.algorithm = 'scrypt-v1'
              AND octet_length(password.password_salt) = 16
              AND octet_length(password.password_hash) = 64
         )`,
  );
  const count = numberValue(row?.count);
  const target = await context.get<Row>(
    `SELECT 1 AS present
       FROM partner_profiles profile
       JOIN partner_global_role_appointments appointment
         ON appointment.user_id = profile.id
        AND appointment.role = 'app_admin'
        AND appointment.started_at <= CURRENT_TIMESTAMP
        AND appointment.ended_at IS NULL
       WHERE profile.id = ?
         AND profile.active = 1
         AND profile.lifecycle_state = 'operational'
         AND profile.deleted_at IS NULL
         AND profile.auth_locked_at IS NULL
         AND profile.transfer_in_progress = FALSE
         AND EXISTS (
           SELECT 1
             FROM partner_password_credentials password
            WHERE password.user_id = profile.id
              AND password.algorithm = 'scrypt-v1'
              AND octet_length(password.password_salt) = 16
              AND octet_length(password.password_hash) = 64
         )`,
    [input.removingUserId],
  );
  if (target && count <= 1) {
    throw new PartnerError(
      "last_admin_protected",
      "Keep another active Administrator before changing this account.",
      409,
    );
  }
  return count;
}

export const requireLastAdminQuorum = assertLastAdminQuorum;

export type RevokeSessionInput = Readonly<{
  sessionId: string;
  userId?: string;
  reasonCode: PartnerRevocationReasonCode;
  at?: string;
}>;

export async function revokeSession(
  tx: PassedTransactionContext,
  input: RevokeSessionInput,
): Promise<void> {
  const context = asPassedTransactionContext(tx);
  if (!PARTNER_REVOCATION_REASON_CODES.includes(input.reasonCode)) {
    throw new PartnerError("invalid_revocation_reason", "The session revocation reason is invalid.");
  }
  const params: unknown[] = [input.at ?? new Date().toISOString(), input.reasonCode, input.sessionId];
  let userClause = "";
  if (input.userId) {
    userClause = " AND user_id = ?";
    params.push(input.userId);
  }
  const result = await context.run(
    `UPDATE partner_sessions
        SET revoked_at = COALESCE(revoked_at, ?),
            revocation_reason_code = COALESCE(revocation_reason_code, ?)
      WHERE id = ?${userClause}`,
    params,
  );
  if (result.changes !== 1) {
    throw new PartnerError("session_not_found", "The session is no longer available.", 404);
  }
}

export const revokePartnerSession = revokeSession;
