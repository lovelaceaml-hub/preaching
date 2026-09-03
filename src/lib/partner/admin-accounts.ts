import "server-only";

import { accountEmailLookupHash, normalizeAccountEmail } from "./email-identity";
import { AUTH_POLICY } from "./auth-policy";
import { newId } from "./crypto";
import { getPartnerDb, type PartnerSql } from "./db";
import {
  acquireCanonicalAuthorityLocks,
  asPassedTransactionContext,
  revalidateCurrentSession,
  withPassedTransactionContext,
  type PassedTransactionContext,
} from "./account-authority";
import {
  beginIdempotentMutationInTransaction,
  completeIdempotentMutationInTransaction,
  requestFingerprintHash,
} from "./idempotency";
import {
  beginDeletionReview,
  decideDeletionReview,
  reactivateSuspendedAccount,
  suspendAccount,
} from "./account-lifecycle";
import {
  canActivateModuleCatalogEntry,
  deriveModuleAccessDecisions,
  type ModuleCatalogEntry,
} from "@/lib/module-access";
import { adminRecoveryIssuanceBoundary } from "./admin-recovery-adapter";
import { PartnerError, UNVERIFIED_MODULE_GRANT_ERROR, type PartnerActor } from "./types";
import {
  ADMIN_ACCOUNT_ID_PATTERN,
  ADMIN_ACCOUNT_LIFECYCLE_ACTIONS,
  decodeAdminAccountCursor,
  encodeAdminAccountCursor,
  normalizeReason,
  parseDirectoryLimit,
  parseExpectedRevision,
  type AdminAccountAllowedActions,
  type AdminAccountDto,
  type AdminAccountDirectoryResult,
  type AdminAccountEffectiveState,
  type AdminAccountLifecycleAction,
  type AdminAccountModuleDecision,
  type AdminAccountMutationResult,
  type AdminAccountPendingReviewSummary,
  type AdminAccountRecoveryQueueResult,
  type AdminAccountVerificationState,
} from "./admin-account-contracts";

type Row = Record<string, unknown>;

const ADMIN_DIRECTORY_STATUSES = new Set([
  "all",
  "verified",
  "pending_verification",
  "not_configured",
  "operational",
  "suspended",
  "deletion_review",
  "deactivated",
]);

function isApprovalAction(value: string): boolean {
  return value === "approve_deletion_review";
}

function invalid(message: string, status = 400): never {
  throw new PartnerError("invalid_request", message, status);
}

export function requiredReason(value: unknown): string {
  try {
    const reason = normalizeReason(value);
    if (containsSensitiveAuditText(reason)) {
      throw new Error("sensitive_reason");
    }
    return reason;
  } catch {
    throw new PartnerError("invalid_reason", "A reason between 2 and 500 characters is required.", 400);
  }
}

function requiredRevision(value: unknown): number {
  try {
    return parseExpectedRevision(value);
  } catch {
    throw new PartnerError("invalid_revision", "A positive expected revision is required.", 400);
  }
}

function requirePostgres(db: PartnerSql): void {
  if (db.dialect !== "postgres") {
    throw new PartnerError(
      "admin_accounts_unavailable",
      "Administrator account management requires the PostgreSQL foundation.",
      503,
    );
  }
}

function text(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function numberValue(value: unknown, fallback = 0): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function truthy(value: unknown): boolean {
  return value === true || value === 1 || value === "1" || value === "true";
}

function timestamp(value: unknown): string {
  if (value instanceof Date) return value.toISOString();
  const valueText = text(value);
  if (!valueText) return new Date(0).toISOString();
  const parsed = new Date(valueText);
  return Number.isNaN(parsed.getTime()) ? valueText : parsed.toISOString();
}

function lifecycleState(value: unknown): AdminAccountDto["lifecycleState"] {
  if (value === "suspended" || value === "deletion_review" || value === "deactivated") return value;
  return "operational";
}

function verificationState(value: unknown): AdminAccountVerificationState {
  if (value === "verified" || value === "pending") return value;
  return "not_configured";
}

function effectiveState(
  state: AdminAccountDto["lifecycleState"],
  verified: AdminAccountVerificationState,
): AdminAccountEffectiveState {
  if (state !== "operational") return state;
  return verified === "verified" ? "operational" : "pending_verification";
}

function accountId(value: unknown): string {
  if (typeof value !== "string" || !ADMIN_ACCOUNT_ID_PATTERN.test(value)) {
    throw new PartnerError("not_found", "The account was not found.", 404);
  }
  return value;
}

export function requireIdempotencyKey(value: unknown): string {
  const key = text(value).trim();
  if (key.length < 8 || key.length > 200 || !/^[A-Za-z0-9._:-]+$/.test(key)) {
    throw new PartnerError("invalid_idempotency_key", "A retry key is required for this change.");
  }
  return key;
}

function safeJson(value: unknown): string {
  const sanitized = sanitizeAuditValue(value);
  const serialized = JSON.stringify(
    sanitized && typeof sanitized === "object" && !Array.isArray(sanitized) ? sanitized : {},
  );
  if (!serialized || serialized.length > 10000) return "{}";
  return serialized;
}

export async function databaseNow(db: PartnerSql): Promise<string> {
  const row = await db.get<Row>("SELECT CURRENT_TIMESTAMP AS current_timestamp");
  if (row?.current_timestamp instanceof Date) return row.current_timestamp.toISOString();
  const value = text(row?.current_timestamp);
  if (value) return value;
  throw new PartnerError("database_time_unavailable", "The database clock is unavailable.", 503);
}

async function recoveryExpiryFromDatabase(tx: PassedTransactionContext): Promise<string> {
  const row = await tx.get<Row>(
    "SELECT CURRENT_TIMESTAMP + (?::BIGINT * INTERVAL '1 millisecond') AS expires_at",
    [AUTH_POLICY.recoveryTokenTtlMs],
  );
  if (!row?.expires_at) {
    throw new PartnerError("database_time_unavailable", "The database clock is unavailable.", 503);
  }
  if (row.expires_at instanceof Date) return row.expires_at.toISOString();
  const parsed = Date.parse(String(row.expires_at));
  if (!Number.isFinite(parsed)) {
    throw new PartnerError("database_time_unavailable", "The database clock is unavailable.", 503);
  }
  return new Date(parsed).toISOString();
}

async function advanceAccountRevision(tx: PassedTransactionContext, userId: string): Promise<void> {
  await tx.run("SELECT partner_advance_authority_revision(?)", [userId]);
}

export async function insertAudit(
  tx: PassedTransactionContext,
  actorUserId: string,
  action: string,
  resourceType: string,
  resourceId: string,
  before: unknown,
  after: unknown,
  ageGroupId: string | null = null,
): Promise<void> {
  await tx.run(
    `INSERT INTO partner_audit_events
       (id, actor_user_id, age_group_id, action, resource_type, resource_id, before_json, after_json, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      newId("aud"),
      actorUserId,
      ageGroupId,
      action,
      resourceType,
      resourceId,
      safeJson(before),
      safeJson(after),
      await databaseNow(tx),
    ],
  );
}

function catalogEntry(row: Row): ModuleCatalogEntry {
  const key = text(row.module_key);
  const status = row.status === "active" || row.status === "archived" ? row.status : "coming_soon";
  return {
    key,
    moduleKey: key,
    displayName: text(row.display_name),
    description: text(row.description),
    route: row.route === null || row.route === undefined ? null : text(row.route),
    iconKey: row.icon_key === null || row.icon_key === undefined ? null : text(row.icon_key),
    status,
    accessPolicy: row.access_policy === "public" ? "public" : "private",
    sortOrder: numberValue(row.sort_order),
    createdAt: row.created_at ? timestamp(row.created_at) : undefined,
    updatedAt: row.updated_at ? timestamp(row.updated_at) : undefined,
    archivedAt: row.archived_at ? timestamp(row.archived_at) : null,
    preArchiveStatus: row.pre_archive_status === "active" || row.pre_archive_status === "coming_soon"
      ? row.pre_archive_status
      : null,
  };
}

async function moduleDecisions(
  db: PartnerSql,
  userId: string,
  verification: AdminAccountVerificationState,
  state: AdminAccountDto["lifecycleState"],
  active: boolean,
): Promise<Readonly<Record<string, AdminAccountModuleDecision>>> {
  const catalogRows = await db.all<Row>(
    `SELECT module_key, display_name, description, route, icon_key, status,
            access_policy, sort_order, created_at, updated_at, archived_at, pre_archive_status
       FROM partner_module_catalog
      ORDER BY sort_order, module_key`,
  );
  const catalog = catalogRows.map(catalogEntry);
  const grants = await db.all<Row>(
    `SELECT module FROM partner_module_grants
      WHERE user_id = ? AND started_at <= CURRENT_TIMESTAMP AND ended_at IS NULL`,
    [userId],
  );
  const denials = await db.all<Row>(
    `SELECT module FROM partner_module_denials
      WHERE user_id = ? AND started_at <= CURRENT_TIMESTAMP AND ended_at IS NULL`,
    [userId],
  );
  const administrator = await db.get<Row>(
    `SELECT 1 AS present
       FROM partner_global_role_appointments
      WHERE user_id = ? AND role = 'app_admin'
        AND started_at <= CURRENT_TIMESTAMP AND ended_at IS NULL
      LIMIT 1`,
    [userId],
  );
  const worship = await db.get<Row>(
    `SELECT 1 AS present
       FROM worship_department_memberships
      WHERE user_id = ? AND started_at <= CURRENT_TIMESTAMP AND ended_at IS NULL
      LIMIT 1`,
    [userId],
  );
  const derived = deriveModuleAccessDecisions({
    isAppAdmin: Boolean(administrator),
    hasWorshipDepartmentMembership: Boolean(worship),
    activeGrantedModules: grants.map((row) => text(row.module)).filter(Boolean),
    activeDeniedModules: denials.map((row) => text(row.module)).filter(Boolean),
    catalog,
  });
  const result: Record<string, AdminAccountModuleDecision> = {};
  for (const [key, decision] of Object.entries(derived)) {
    const accountOperational = active && state === "operational" && verification === "verified";
    const gated = !accountOperational;
    const gatedSources = gated && decision.source !== "explicit_denial"
      ? [...new Set([
        ...decision.suppressedSources,
        ...decision.sources.filter((source) => source !== "none"),
      ])]
      : decision.suppressedSources;
    result[key] = {
      ...decision,
      granted: gated ? false : decision.granted,
      effectiveAccess: gated ? false : decision.effectiveAccess,
      effective: gated ? false : decision.effectiveAccess === true,
      suppressedSources: gatedSources,
      denial: gated
        ? decision.source === "explicit_denial"
          ? decision.denialExplanation || "Access is explicitly denied by an administrator."
          : verification !== "verified"
            ? "Verify the account email before module access can be effective."
            : "The account is not operational."
        : decision.source === "explicit_denial"
          ? "Access is explicitly denied by an administrator."
          : decision.denialExplanation || null,
      catalog: decision.catalogState ?? decision.status,
    };
  }
  return result;
}

async function accountRow(db: PartnerSql, id: string): Promise<Row | undefined> {
  return db.get<Row>(
    `SELECT p.id, p.display_name, p.member_title, p.active,
            p.lifecycle_state, p.lifecycle_version, p.account_revision,
            p.auth_generation, p.email_masked, p.email_verified_at,
            CASE
              WHEN p.email_verified_at IS NOT NULL THEN 'verified'
              WHEN EXISTS (
                SELECT 1 FROM partner_email_auth_tokens token
                 WHERE token.user_id = p.id
                   AND token.purpose = 'email_verification'
                   AND token.consumed_at IS NULL
                   AND token.invalidated_at IS NULL
                   AND token.expires_at::TIMESTAMPTZ > CURRENT_TIMESTAMP
                   AND token.auth_generation = p.auth_generation
              ) THEN 'pending'
              ELSE 'not_configured'
            END AS verification_state
       FROM partner_profiles p
      WHERE p.id = ? AND p.deleted_at IS NULL`,
    [id],
  );
}

async function mapAccount(db: PartnerSql, row: Row): Promise<AdminAccountDto> {
  const id = text(row.id);
  const verification = verificationState(row.verification_state);
  const state = lifecycleState(row.lifecycle_state);
  const currentEffectiveState = effectiveState(state, verification);
  const placementRow = await db.get<Row>(
    `SELECT placement.id, placement.age_group_id, placement.group_id, placement.unit_id,
            placement.started_at, age_group.name AS age_group_name,
            group_row.name AS group_name, unit_row.name AS unit_name
       FROM partner_roster_placements placement
       JOIN partner_age_groups age_group ON age_group.id = placement.age_group_id
       JOIN partner_groups group_row ON group_row.id = placement.group_id
       LEFT JOIN partner_units unit_row ON unit_row.id = placement.unit_id
      WHERE placement.user_id = ? AND placement.ended_at IS NULL
      ORDER BY placement.started_at, placement.id
      LIMIT 1`,
    [id],
  );
  const scopedRoleRows = await db.all<Row>(
    `SELECT id, role, age_group_id, group_id, unit_id, started_at
       FROM partner_scoped_role_appointments
      WHERE user_id = ? AND started_at <= CURRENT_TIMESTAMP AND ended_at IS NULL
      ORDER BY started_at, id`,
    [id],
  );
  const globalRoleRows = await db.all<Row>(
    `SELECT id, role, started_at
       FROM partner_global_role_appointments
      WHERE user_id = ? AND started_at <= CURRENT_TIMESTAMP AND ended_at IS NULL
      ORDER BY started_at, id`,
    [id],
  );
  const worshipRows = await db.all<Row>(
    `SELECT membership.id, membership.department_id, membership.membership_role,
            membership.started_at, department.name AS department_name
       FROM worship_department_memberships membership
       JOIN worship_departments department ON department.id = membership.department_id
      WHERE membership.user_id = ? AND membership.started_at <= CURRENT_TIMESTAMP
        AND membership.ended_at IS NULL
      ORDER BY membership.started_at, membership.id`,
    [id],
  );
  const sessionCount = await db.get<Row>(
    `SELECT COUNT(*) AS count FROM partner_sessions
      WHERE user_id = ? AND revoked_at IS NULL
        AND expires_at::TIMESTAMPTZ > CURRENT_TIMESTAMP
        AND (idle_expires_at IS NULL OR idle_expires_at::TIMESTAMPTZ > CURRENT_TIMESTAMP)
        AND (absolute_expires_at IS NULL OR absolute_expires_at::TIMESTAMPTZ > CURRENT_TIMESTAMP)
        AND auth_generation = (SELECT auth_generation FROM partner_profiles WHERE id = ?)
        AND profile_lifecycle_version = (SELECT lifecycle_version FROM partner_profiles WHERE id = ?)`,
    [id, id, id],
  );
  const reviewRow = await db.get<Row>(
    `SELECT id, state, created_at, expected_account_revision
       FROM partner_account_lifecycle_reviews
      WHERE user_id = ? AND state = 'pending'
      ORDER BY created_at DESC, id DESC
      LIMIT 1`,
    [id],
  );
  const pendingReview: AdminAccountPendingReviewSummary | null = reviewRow
    ? {
      id: text(reviewRow.id),
      state: "pending",
      createdAt: timestamp(reviewRow.created_at),
      expectedAccountRevision: numberValue(reviewRow.expected_account_revision, 1),
    }
    : null;
  const modules = await moduleDecisions(db, id, verification, state, truthy(row.active));
  const accountOperational = state === "operational" && verification === "verified" && truthy(row.active);
  const allowedActions: AdminAccountAllowedActions = {
    suspend: accountOperational,
    beginDeletionReview: accountOperational,
    approveDeletionReview: false,
    cancelDeletionReview: state === "deletion_review" && pendingReview?.state === "pending",
    reactivate: state === "suspended",
    editProfile: state !== "deactivated",
    manageModules: accountOperational,
    issueRecovery: accountOperational && verification === "verified",
  };
  return {
    id,
    displayName: text(row.display_name),
    memberTitle: row.member_title === null || row.member_title === undefined ? null : text(row.member_title),
    verificationState: verification,
    effectiveState: currentEffectiveState,
    lifecycleState: state,
    emailMasked: verification === "verified" && row.email_masked ? text(row.email_masked) : null,
    accountRevision: numberValue(row.account_revision, 1),
    lifecycleVersion: numberValue(row.lifecycle_version, 1),
    authGeneration: numberValue(row.auth_generation, 1),
    placement: placementRow
      ? {
        id: text(placementRow.id),
        ageGroupId: text(placementRow.age_group_id),
        groupId: text(placementRow.group_id),
        unitId: placementRow.unit_id ? text(placementRow.unit_id) : null,
        ageGroupName: text(placementRow.age_group_name),
        groupName: text(placementRow.group_name),
        unitName: placementRow.unit_name ? text(placementRow.unit_name) : null,
        startedAt: timestamp(placementRow.started_at),
      }
      : null,
    roles: [
      ...globalRoleRows.map((role) => ({
        id: text(role.id),
        role: text(role.role),
        scope: { ageGroupId: null, groupId: null, unitId: null },
        startedAt: timestamp(role.started_at),
      })),
      ...scopedRoleRows.map((role) => ({
        id: text(role.id),
        role: text(role.role),
        scope: {
          ageGroupId: text(role.age_group_id) || null,
          groupId: text(role.group_id) || null,
          unitId: role.unit_id ? text(role.unit_id) : null,
        },
        startedAt: timestamp(role.started_at),
      })),
    ],
    worship: worshipRows.flatMap((membership) => {
      const role = membership.membership_role === "coordinator" || membership.membership_role === "member"
        ? membership.membership_role
        : null;
      return role
        ? [{
          id: text(membership.id),
          departmentId: text(membership.department_id),
          departmentName: text(membership.department_name),
          role,
          startedAt: timestamp(membership.started_at),
        }]
        : [];
    }),
    activeSessionCount: Math.max(0, Math.floor(numberValue(sessionCount?.count))),
    pendingReview,
    allowedActions,
    modules,
  };
}

export async function getAdminAccount(idValue: unknown): Promise<AdminAccountDto> {
  const id = accountId(idValue);
  const db = getPartnerDb();
  requirePostgres(db);
  const row = await accountRow(db, id);
  if (!row) throw new PartnerError("not_found", "The account was not found.", 404);
  return mapAccount(db, row);
}

function statusFilter(value: unknown): string {
  const status = value === undefined || value === "" ? "all" : text(value);
  if (!ADMIN_DIRECTORY_STATUSES.has(status)) invalid("The account status filter is invalid.");
  return status;
}

function statusClause(status: string): string {
  if (status === "all") return "";
  if (status === "verified") return " AND p.email_verified_at IS NOT NULL";
  if (status === "operational") {
    return " AND p.lifecycle_state = ? AND p.email_verified_at IS NOT NULL";
  }
  if (status === "pending_verification") {
    return ` AND p.email_verified_at IS NULL AND EXISTS (
      SELECT 1 FROM partner_email_auth_tokens token
       WHERE token.user_id = p.id AND token.purpose = 'email_verification'
         AND token.consumed_at IS NULL AND token.invalidated_at IS NULL
         AND token.expires_at::TIMESTAMPTZ > CURRENT_TIMESTAMP AND token.auth_generation = p.auth_generation
    )`;
  }
  if (status === "not_configured") {
    return ` AND p.email_verified_at IS NULL AND NOT EXISTS (
      SELECT 1 FROM partner_email_auth_tokens token
       WHERE token.user_id = p.id AND token.purpose = 'email_verification'
         AND token.consumed_at IS NULL AND token.invalidated_at IS NULL
         AND token.expires_at::TIMESTAMPTZ > CURRENT_TIMESTAMP AND token.auth_generation = p.auth_generation
    )`;
  }
  return ` AND p.lifecycle_state = ?`;
}

async function listRows(
  db: PartnerSql,
  input: { status?: unknown; cursor?: unknown; limit?: unknown; displayName?: string; emailHash?: Buffer },
): Promise<{ rows: Row[]; limit: number }> {
  const status = statusFilter(input.status);
  const limit = parseDirectoryLimit(input.limit);
  const cursor = input.cursor === undefined ? null : decodeAdminAccountCursor(input.cursor);
  if (input.cursor !== undefined && !cursor) invalid("The account cursor is invalid.");
  const params: unknown[] = [];
  const where: string[] = ["p.deleted_at IS NULL"];
  if (input.emailHash) {
    where.push("p.email_lookup_hash = ?");
    params.push(input.emailHash);
  }
  if (input.displayName) {
    const escaped = input.displayName.replace(/[\\%_]/g, "\\$&");
    where.push("p.display_name ILIKE ? ESCAPE '\\'");
    params.push(`%${escaped}%`);
  }
  if (status !== "all") {
    where.push(statusClause(status).replace(/^ AND /, ""));
    if (status === "operational" || status === "suspended" || status === "deletion_review" || status === "deactivated") {
      params.push(status);
    }
  }
  if (cursor) {
    where.push("(p.display_name > ? OR (p.display_name = ? AND p.id > ?))");
    params.push(cursor.displayName, cursor.displayName, cursor.id);
  }
  const rows = await db.all<Row>(
    `SELECT p.id, p.display_name
       FROM partner_profiles p
      WHERE ${where.join(" AND ")}
      ORDER BY p.display_name, p.id
      LIMIT ?`,
    [...params, limit + 1],
  );
  return { rows, limit };
}

export async function listAdminAccounts(input: {
  status?: unknown;
  cursor?: unknown;
  limit?: unknown;
} = {}): Promise<AdminAccountDirectoryResult> {
  const db = getPartnerDb();
  requirePostgres(db);
  const listed = await listRows(db, input);
  const hasNext = listed.rows.length > listed.limit;
  const rows = hasNext ? listed.rows.slice(0, listed.limit) : listed.rows;
  const accounts: AdminAccountDto[] = [];
  for (const row of rows) {
    const profile = await accountRow(db, text(row.id));
    if (profile) accounts.push(await mapAccount(db, profile));
  }
  const last = rows.at(-1);
  return {
    accounts,
    nextCursor: hasNext && last ? encodeAdminAccountCursor(text(last.display_name), text(last.id)) : null,
    limit: listed.limit,
  };
}

export async function searchAdminAccounts(input: Record<string, unknown>): Promise<AdminAccountDirectoryResult> {
  const hasDisplayName = typeof input.displayName === "string" && input.displayName.trim().length > 0;
  const hasEmail = typeof input.email === "string" && input.email.trim().length > 0;
  if (!hasDisplayName && !hasEmail) invalid("Enter a display name or exact email address.");
  if (hasDisplayName && input.displayName && text(input.displayName).trim().length > 120) {
    invalid("The display name search is too long.");
  }
  const db = getPartnerDb();
  requirePostgres(db);
  const emailHash = hasEmail ? accountEmailLookupHash(normalizeAccountEmail(input.email)) : undefined;
  const listed = await listRows(db, {
    displayName: hasDisplayName ? text(input.displayName).trim() : undefined,
    emailHash,
    cursor: input.cursor,
    limit: input.limit,
  });
  const hasNext = listed.rows.length > listed.limit;
  const rows = hasNext ? listed.rows.slice(0, listed.limit) : listed.rows;
  const accounts: AdminAccountDto[] = [];
  for (const row of rows) {
    const profile = await accountRow(db, text(row.id));
    if (profile) accounts.push(await mapAccount(db, profile));
  }
  const last = rows.at(-1);
  return {
    accounts,
    nextCursor: hasNext && last ? encodeAdminAccountCursor(text(last.display_name), text(last.id)) : null,
    limit: listed.limit,
  };
}

export async function runAdminMutation(
  actor: PartnerActor,
  operation: string,
  key: string,
  fingerprint: unknown,
  work: (tx: PassedTransactionContext) => Promise<{ body: unknown; status?: number }>,
): Promise<AdminAccountMutationResult> {
  const db = getPartnerDb();
  requirePostgres(db);
  const fingerprintHash = requestFingerprintHash(fingerprint);
  return withPassedTransactionContext(db, async (rawTx) => {
    const tx = asPassedTransactionContext(rawTx);
    await revalidateCurrentSession(tx, {
      sessionId: actor.sessionId,
      actorUserId: actor.user.id,
      requireAppAdmin: true,
    });
    const reservation = await beginIdempotentMutationInTransaction(tx, {
      actorUserId: actor.user.id,
      operation,
      keyValue: key,
      fingerprint: fingerprintHash,
    });
    if (reservation.kind === "completed") {
      return { body: reservation.response, status: reservation.responseStatus, replay: true };
    }
    const result = await work(tx);
    await completeIdempotentMutationInTransaction(tx, reservation.id, result.body, {
      responseStatus: result.status ?? 200,
    });
    return { body: result.body, status: result.status ?? 200, replay: false };
  });
}

async function lockAccountMutation(
  tx: PassedTransactionContext,
  actor: PartnerActor,
  targetUserId: string,
): Promise<void> {
  await acquireCanonicalAuthorityLocks(tx, {
    userIds: [actor.user.id, targetUserId],
    includeLifecycleEvent: true,
  });
  await revalidateCurrentSession(tx, {
    sessionId: actor.sessionId,
    actorUserId: actor.user.id,
    requireAppAdmin: true,
  });
}

export async function updateAdminAccount(
  actor: PartnerActor,
  targetValue: unknown,
  input: Record<string, unknown>,
  idempotencyValue: unknown,
): Promise<AdminAccountMutationResult> {
  const targetUserId = accountId(targetValue);
  const key = requireIdempotencyKey(idempotencyValue);
  const expectedAccountRevision = requiredRevision(input.expectedAccountRevision);
  const reason = requiredReason(input.reason);
  const displayName = input.displayName === undefined ? undefined : text(input.displayName).trim();
  const memberTitle = input.memberTitle === undefined || input.memberTitle === null
    ? input.memberTitle
    : text(input.memberTitle).trim();
  if (displayName !== undefined && (displayName.length < 2 || displayName.length > 80)) {
    invalid("Display name must be 2 to 80 characters.");
  }
  const allowedTitles = new Set(["pastor", "elder", "missionary", "deacon", "brother", "sister"]);
  if (memberTitle !== undefined && memberTitle !== null && !allowedTitles.has(memberTitle)) {
    invalid("The member title is invalid.");
  }
  if (displayName === undefined && memberTitle === undefined) invalid("Choose a profile field to change.");
  return runAdminMutation(
    actor,
    "PATCH:/api/partner/admin/accounts/[accountId]",
    key,
    { targetUserId, expectedAccountRevision, reason, displayName, memberTitle },
    async (tx) => {
      await lockAccountMutation(tx, actor, targetUserId);
      const before = await tx.get<Row>(
        `SELECT id, display_name, member_title, lifecycle_state, account_revision
           FROM partner_profiles WHERE id = ? AND deleted_at IS NULL FOR UPDATE`,
        [targetUserId],
      );
      if (!before) throw new PartnerError("not_found", "The account was not found.", 404);
      if (before.lifecycle_state === "deactivated") {
        throw new PartnerError("account_unavailable", "The account is not available for profile changes.", 409);
      }
      if (numberValue(before.account_revision, 1) !== expectedAccountRevision) {
        throw new PartnerError("stale_account", "The account changed. Refresh before trying again.", 409);
      }
      const now = await databaseNow(tx);
      const sets: string[] = [];
      const params: unknown[] = [];
      if (displayName !== undefined) { sets.push("display_name = ?"); params.push(displayName); }
      if (memberTitle !== undefined) { sets.push("member_title = ?"); params.push(memberTitle); }
      sets.push("updated_at = ?");
      params.push(now, targetUserId, expectedAccountRevision);
      const updated = await tx.run(
        `UPDATE partner_profiles SET ${sets.join(", ")}
          WHERE id = ? AND account_revision = ? AND deleted_at IS NULL`,
        params,
      );
      if (updated.changes !== 1) throw new PartnerError("stale_account", "The account changed. Refresh before trying again.", 409);
      await advanceAccountRevision(tx, targetUserId);
      const after = await accountRow(tx, targetUserId);
      await insertAudit(tx, actor.user.id, "admin.account_profile.updated", "account", targetUserId,
        {
          accountRevision: expectedAccountRevision,
          reason,
          displayNameChanged: displayName !== undefined,
          memberTitleChanged: memberTitle !== undefined,
        },
        {
          accountRevision: numberValue(after?.account_revision),
          reason,
          displayNameChanged: displayName !== undefined,
          memberTitleChanged: memberTitle !== undefined,
        },
      );
      if (!after) throw new PartnerError("not_found", "The account was not found.", 404);
      return { body: await mapAccount(tx, after) };
    },
  );
}

export async function mutateAdminAccountLifecycle(
  actor: PartnerActor,
  targetValue: unknown,
  input: Record<string, unknown>,
  idempotencyValue: unknown,
): Promise<AdminAccountMutationResult> {
  const targetUserId = accountId(targetValue);
  const key = requireIdempotencyKey(idempotencyValue);
  const actionValue = text(input.action);
  if (!ADMIN_ACCOUNT_LIFECYCLE_ACTIONS.includes(actionValue as AdminAccountLifecycleAction)) invalid("The lifecycle action is invalid.");
  if (isApprovalAction(actionValue)) {
    throw new PartnerError(
      "lifecycle_approval_pending",
      "Deletion-review approval is pending contact and access cleanup integration.",
      503,
    );
  }
  const action = actionValue as AdminAccountLifecycleAction;
  const expectedAccountRevision = requiredRevision(input.expectedAccountRevision);
  const reason = requiredReason(input.reason);
  const reviewId = input.reviewId === undefined ? undefined : accountId(input.reviewId);
  if ((action === "approve_deletion_review" || action === "cancel_deletion_review") && !reviewId) {
    invalid("A lifecycle review is required for this action.");
  }
  if (action !== "approve_deletion_review" && action !== "cancel_deletion_review" && reviewId) {
    invalid("A review is only accepted when deciding a deletion review.");
  }
  const noticeBoundary = lifecycleNoticeBoundary;
  if (!noticeBoundary) {
    throw new PartnerError(
      "lifecycle_notice_unavailable",
      "Account lifecycle changes are not available until the notification boundary is installed.",
      503,
    );
  }
  return runAdminMutation(
    actor,
    `PATCH:/api/partner/admin/accounts/[accountId]/lifecycle:${action}`,
    key,
    { targetUserId, action, expectedAccountRevision, reason, reviewId },
    async (tx) => {
      const base = {
        actorUserId: actor.user.id,
        targetUserId,
        sessionId: actor.sessionId,
        expectedAccountRevision,
        reason,
      } as const;
      let result;
      if (action === "suspend") result = await suspendAccount(tx, base);
      else if (action === "begin_deletion_review") result = await beginDeletionReview(tx, base);
      else if (action === "reactivate") result = await reactivateSuspendedAccount(tx, base);
      else result = await decideDeletionReview(tx, {
        ...base,
        reviewId: reviewId as string,
        decision: action === "approve_deletion_review" ? "approved" : "cancelled",
      });
      await noticeBoundary.enqueue({
        tx,
        actorUserId: actor.user.id,
        targetUserId,
        action,
        reason,
      });
      await insertAudit(tx, actor.user.id, `admin.account_lifecycle.${action}`, "account", targetUserId,
        { expectedAccountRevision, reason },
        { state: result.state, accountRevision: result.accountRevision, lifecycleVersion: result.lifecycleVersion, reviewId: result.reviewId ?? null, reason },
      );
      const account = await accountRow(tx, targetUserId);
      if (!account) throw new PartnerError("not_found", "The account was not found.", 404);
      return { body: await mapAccount(tx, account), status: action === "begin_deletion_review" ? 201 : 200 };
    },
  );
}

/**
 * Auth owns lifecycle notice encryption and outbox records. This narrow seam
 * stays optional until that client primitive is available, so this domain
 * never recreates token or encrypted-recipient handling.
 */
export interface AdminLifecycleNoticeBoundary {
  enqueue(input: Readonly<{
    tx: PassedTransactionContext;
    actorUserId: string;
    targetUserId: string;
    action: AdminAccountLifecycleAction;
    reason: string;
  }>): Promise<void>;
}

let lifecycleNoticeBoundary: AdminLifecycleNoticeBoundary | null = null;

export function setAdminLifecycleNoticeBoundaryForTests(boundary: AdminLifecycleNoticeBoundary | null): void {
  lifecycleNoticeBoundary = boundary;
}

export async function mutateAdminModule(
  actor: PartnerActor,
  targetValue: unknown,
  moduleValue: unknown,
  input: Record<string, unknown>,
  idempotencyValue: unknown,
): Promise<AdminAccountMutationResult> {
  const targetUserId = accountId(targetValue);
  const moduleKey = text(moduleValue);
  if (!/^[a-z][a-z0-9_]{1,63}$/.test(moduleKey)) invalid("The module key is invalid.");
  if (typeof input.enabled !== "boolean") invalid("Choose whether the module is enabled.");
  const enabled = input.enabled;
  const key = requireIdempotencyKey(idempotencyValue);
  const reason = requiredReason(input.reason);
  const expectedAccessRevision = requiredRevision(input.expectedAccessRevision);
  return runAdminMutation(
    actor,
    `PATCH:/api/partner/admin/accounts/[accountId]/modules/[moduleKey]`,
    key,
    { targetUserId, module: moduleKey, enabled, reason, expectedAccessRevision },
    async (tx) => {
      await lockAccountMutation(tx, actor, targetUserId);
      const target = await tx.get<Row>(
        `SELECT id, active, lifecycle_state, account_revision, email_verified_at
           FROM partner_profiles WHERE id = ? AND deleted_at IS NULL FOR UPDATE`,
        [targetUserId],
      );
      if (!target) throw new PartnerError("not_found", "The account was not found.", 404);
      if (numberValue(target.account_revision, 1) !== expectedAccessRevision) {
        throw new PartnerError("stale_access", "The account access changed. Refresh before trying again.", 409);
      }
      const catalogRow = await tx.get<Row>(
        `SELECT module_key, display_name, description, route, icon_key, status,
                access_policy, sort_order, created_at, updated_at, archived_at, pre_archive_status
           FROM partner_module_catalog WHERE module_key = ? FOR UPDATE`,
        [moduleKey],
      );
      if (!catalogRow) throw new PartnerError("module_not_found", "The module is not in the catalog.", 404);
      const entry = catalogEntry(catalogRow);
      if (enabled && !canActivateModuleCatalogEntry(entry)) {
        throw new PartnerError("module_not_active", "That module is not available for private access.", 409);
      }
      if (enabled && !target.email_verified_at) {
        throw new PartnerError(UNVERIFIED_MODULE_GRANT_ERROR.code, UNVERIFIED_MODULE_GRANT_ERROR.message, 409);
      }
      if (enabled && (target.lifecycle_state !== "operational" || !truthy(target.active))) {
        throw new PartnerError("account_not_operational", "Only an operational account can receive module access.", 409);
      }
      const grant = await tx.get<Row>(
        `SELECT id, started_at, grant_reason FROM partner_module_grants
          WHERE user_id = ? AND module = ? AND started_at <= CURRENT_TIMESTAMP AND ended_at IS NULL FOR UPDATE`,
        [targetUserId, moduleKey],
      );
      const denial = await tx.get<Row>(
        `SELECT id, denial_reason FROM partner_module_denials
          WHERE user_id = ? AND module = ? AND started_at <= CURRENT_TIMESTAMP AND ended_at IS NULL FOR UPDATE`,
        [targetUserId, moduleKey],
      );
      const now = await databaseNow(tx);
      if (enabled) {
        if (!grant) {
          const grantId = newId("mgt");
          await tx.run(
            `INSERT INTO partner_module_grants
              (id, user_id, module, started_at, granted_by_user_id, grant_reason, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?)`,
            [grantId, targetUserId, moduleKey, now, actor.user.id, reason, now],
          );
        }
        if (denial) {
          await tx.run(
            `UPDATE partner_module_denials
                SET ended_at = ?, ended_by_user_id = ?, ending_reason = ?, updated_at = ?
              WHERE id = ? AND ended_at IS NULL`,
            [now, actor.user.id, reason, now, denial.id],
          );
        }
      } else {
        if (grant) {
          await tx.run(
            `UPDATE partner_module_grants
                SET ended_at = ?, ended_by_user_id = ?, ending_reason = ?
              WHERE id = ? AND ended_at IS NULL`,
            [now, actor.user.id, reason, grant.id],
          );
        }
        if (denial) {
          await tx.run(
            `UPDATE partner_module_denials
                SET denied_by_user_id = ?, denial_reason = ?, updated_at = ?
              WHERE id = ? AND ended_at IS NULL`,
            [actor.user.id, reason, now, denial.id],
          );
        } else {
          const denialId = newId("mdn");
          await tx.run(
            `INSERT INTO partner_module_denials
              (id, user_id, module, started_at, denied_by_user_id, denial_reason, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
            [denialId, targetUserId, moduleKey, now, actor.user.id, reason, now, now],
          );
        }
      }
      await advanceAccountRevision(tx, targetUserId);
      await insertAudit(tx, actor.user.id, enabled ? "admin.module.enabled" : "admin.module.disabled", "account", targetUserId,
        { accountId: targetUserId, expectedAccessRevision, reason },
        { accountId: targetUserId, module: moduleKey, enabled, reason },
      );
      const after = await accountRow(tx, targetUserId);
      if (!after) throw new PartnerError("not_found", "The account was not found.", 404);
      return { body: await mapAccount(tx, after) };
    },
  );
}

export interface AdminRecoveryIssuanceBoundary {
  issue(input: Readonly<{
    tx: PassedTransactionContext;
    actorUserId: string;
    targetUserId: string;
    reason: string;
    expiresAt: string;
  }>): Promise<AdminAccountRecoveryQueueResult>;
}

const ADMIN_RECOVERY_RESULT_KEYS = new Set([
  "queued",
  "requestId",
  "accountId",
  "expiresAt",
  "provider",
]);

function safeRecoveryResult(
  value: unknown,
  targetUserId: string,
  expiresAt: string,
): AdminAccountRecoveryQueueResult {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new PartnerError("recovery_unavailable", "Recovery issuance returned an invalid receipt.", 503);
  }
  const receipt = value as Record<string, unknown>;
  const keys = Reflect.ownKeys(receipt);
  if (keys.length !== ADMIN_RECOVERY_RESULT_KEYS.size || keys.some((key) =>
    typeof key !== "string" || !ADMIN_RECOVERY_RESULT_KEYS.has(key))) {
    throw new PartnerError("recovery_unavailable", "Recovery issuance returned an invalid receipt.", 503);
  }
  if (receipt.queued !== true || receipt.accountId !== targetUserId || receipt.expiresAt !== expiresAt
      || receipt.provider !== "pending_auth_integration"
      || typeof receipt.requestId !== "string"
      || !/^rcv_[a-f0-9]{32}$/.test(receipt.requestId)) {
    throw new PartnerError("recovery_unavailable", "Recovery issuance returned an invalid receipt.", 503);
  }
  return {
    queued: true,
    requestId: receipt.requestId,
    accountId: targetUserId,
    expiresAt,
    provider: "pending_auth_integration",
  };
}

let recoveryBoundary: AdminRecoveryIssuanceBoundary | null = adminRecoveryIssuanceBoundary;

export function setAdminRecoveryIssuanceBoundaryForTests(boundary: AdminRecoveryIssuanceBoundary | null): void {
  recoveryBoundary = boundary;
}

export async function queueAdminRecovery(
  actor: PartnerActor,
  targetValue: unknown,
  input: Record<string, unknown>,
  idempotencyValue: unknown,
): Promise<AdminAccountMutationResult> {
  const targetUserId = accountId(targetValue);
  const key = requireIdempotencyKey(idempotencyValue);
  const expectedAccountRevision = requiredRevision(input.expectedAccountRevision);
  const reason = requiredReason(input.reason);
  return runAdminMutation(
    actor,
    "POST:/api/partner/admin/accounts/[accountId]/recovery",
    key,
    { targetUserId, expectedAccountRevision, reason },
    async (tx) => {
      await lockAccountMutation(tx, actor, targetUserId);
      const target = await tx.get<Row>(
        `SELECT id, active, lifecycle_state, account_revision, email_verified_at
           FROM partner_profiles WHERE id = ? AND deleted_at IS NULL FOR UPDATE`,
        [targetUserId],
      );
      if (!target) throw new PartnerError("not_found", "The account was not found.", 404);
      if (numberValue(target.account_revision, 1) !== expectedAccountRevision) {
        throw new PartnerError("stale_account", "The account changed. Refresh before trying again.", 409);
      }
      if (target.lifecycle_state !== "operational" || !truthy(target.active) || !target.email_verified_at) {
        throw new PartnerError("recovery_unavailable", "Recovery requires an operational account with verified recovery.", 409);
      }
      if (!recoveryBoundary) {
        throw new PartnerError(
          "recovery_unavailable",
          "Recovery issuance is not available until the authentication boundary is installed.",
          503,
        );
      }
      const expiresAt = await recoveryExpiryFromDatabase(tx);
      const receipt = await recoveryBoundary.issue({
        tx,
        actorUserId: actor.user.id,
        targetUserId,
        reason,
        expiresAt,
      });
      const queued = safeRecoveryResult(receipt, targetUserId, expiresAt);
      await advanceAccountRevision(tx, targetUserId);
      await insertAudit(tx, actor.user.id, "admin.account_recovery.requested", "account", targetUserId,
        { expectedAccountRevision, reason }, { queued: true, provider: queued.provider, reason },
      );
      return { body: queued, status: 202 };
    },
  );
}

export async function listAdminAudit(input: Record<string, unknown>): Promise<Readonly<{ events: readonly Row[]; nextCursor: string | null }>> {
  const db = getPartnerDb();
  requirePostgres(db);
  const limit = parseDirectoryLimit(input.limit);
  const cursor = input.cursor === undefined ? null : decodeAuditCursor(input.cursor);
  if (input.cursor !== undefined && !cursor) invalid("The audit cursor is invalid.");
  const params: unknown[] = [];
  const where = ["1 = 1"];
  if (typeof input.accountId === "string" && input.accountId) {
    where.push("resource_id = ?");
    params.push(accountId(input.accountId));
  }
  if (typeof input.action === "string" && input.action) {
    if (!/^[a-z0-9_.:-]{1,120}$/.test(input.action)) invalid("The audit action filter is invalid.");
    where.push("action = ?");
    params.push(input.action);
  }
  if (cursor) {
    where.push("(created_at < ? OR (created_at = ? AND id < ?))");
    params.push(cursor.createdAt, cursor.createdAt, cursor.id);
  }
  const rows = await db.all<Row>(
    `SELECT id, actor_user_id, action, resource_type, resource_id, before_json, after_json, created_at
       FROM partner_audit_events WHERE ${where.join(" AND ")}
      ORDER BY created_at DESC, id DESC LIMIT ?`,
    [...params, limit + 1],
  );
  const page = rows.length > limit ? rows.slice(0, limit) : rows;
  const last = page.at(-1);
  return {
    events: page.map((row) => ({
      id: text(row.id),
      actorUserId: text(row.actor_user_id),
      action: text(row.action),
      resourceType: text(row.resource_type),
      resourceId: text(row.resource_id),
      before: safeParseAudit(row.before_json),
      after: safeParseAudit(row.after_json),
      createdAt: timestamp(row.created_at),
    })),
    nextCursor: rows.length > limit && last
      ? encodeAuditCursor(timestamp(last.created_at), text(last.id))
      : null,
  };
}

function encodeAuditCursor(createdAt: string, id: string): string {
  return Buffer.from(JSON.stringify({ createdAt, id }), "utf8").toString("base64url");
}

function decodeAuditCursor(value: unknown): { createdAt: string; id: string } | null {
  if (typeof value !== "string" || value.length < 2 || value.length > 512) return null;
  try {
    const decoded = JSON.parse(Buffer.from(value, "base64url").toString("utf8")) as Record<string, unknown>;
    if (typeof decoded.createdAt !== "string" || typeof decoded.id !== "string") return null;
    if (!/^[a-z]+_[a-f0-9]{32}$/.test(decoded.id) || decoded.createdAt.length > 80) return null;
    return { createdAt: decoded.createdAt, id: decoded.id };
  } catch {
    return null;
  }
}

function safeParseAudit(value: unknown): unknown {
  try {
    const sanitized = sanitizeAuditValue(typeof value === "string" ? JSON.parse(value) : value ?? {});
    return sanitized && typeof sanitized === "object" && !Array.isArray(sanitized) ? sanitized : {};
  } catch {
    return {};
  }
}

const SENSITIVE_AUDIT_PATTERNS: readonly RegExp[] = [
  /[A-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Z0-9-]+(?:\.[A-Z0-9-]+)+/i,
  /(?:https?|ftp):\/\/\S+/i,
  /\bwww\.\S+/i,
  /\b(?:bearer|basic)\s+\S+/i,
  /[?&](?:token|code|secret|key|auth|session|signature|sig)=[^&\s]+/i,
  /\b(?:password|passcode|secret|credential|authorization|cookie|api[_ -]?key|private[_ -]?key|client[_ -]?secret|(?:access|refresh|id|auth|recovery|verification|push)[_ -]?token)\s*[:=]\s*\S+/i,
  /\/(?:recover|reset|verify|verification|recovery)[\/#][A-Za-z0-9._~+\-=]{8,}/i,
  /\b[A-Fa-f0-9]{32,}\b/,
  /(?<![A-Za-z0-9_-])[A-Za-z0-9_-]{40,}(?![A-Za-z0-9_-])/,
];

function containsSensitiveAuditText(value: string): boolean {
  return SENSITIVE_AUDIT_PATTERNS.some((pattern) => pattern.test(value));
}

function sanitizeAuditText(value: string): string | undefined {
  return containsSensitiveAuditText(value) ? undefined : value;
}

const SAFE_AUDIT_KEYS = new Set([
  "accountId",
  "userId",
  "targetUserId",
  "module",
  "enabled",
  "state",
  "accountRevision",
  "lifecycleVersion",
  "reviewId",
  "expectedAccountRevision",
  "expectedAccessRevision",
  "queued",
  "provider",
  "reason",
  "displayNameChanged",
  "memberTitleChanged",
]);

function sanitizeAuditValue(value: unknown, depth = 0): unknown {
  if (value === null || typeof value === "boolean") return value;
  if (typeof value === "number") return Number.isFinite(value) ? value : undefined;
  if (typeof value === "string") {
    const bounded = value.length <= 500 ? value : value.slice(0, 500);
    return sanitizeAuditText(bounded);
  }
  if (!value || typeof value !== "object" || Array.isArray(value) || depth >= 2) return undefined;
  const sanitized: Record<string, unknown> = {};
  for (const [key, nested] of Object.entries(value as Record<string, unknown>)) {
    if (!SAFE_AUDIT_KEYS.has(key)) continue;
    const safeNested = sanitizeAuditValue(nested, depth + 1);
    if (safeNested !== undefined) sanitized[key] = safeNested;
  }
  return sanitized;
}
