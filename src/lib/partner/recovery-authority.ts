import { createHash } from "node:crypto";

import {
  acquireCanonicalAuthorityLocks,
  asCanonicalAuthorityTransaction,
  asPassedTransactionContext,
  type CanonicalAuthorityLockOptions,
  type PassedTransactionContext,
} from "./account-authority";
import type { PartnerSql } from "./db";
import { PartnerError } from "./types";

type Row = Record<string, unknown>;

function unavailable(): PartnerError {
  return new PartnerError(
    "recovery_unavailable",
    "This recovery link is unavailable. Ask an authorized leader for a new link.",
    404,
  );
}

function tokenHash(value: string): Buffer {
  return createHash("sha256").update(value, "utf8").digest();
}

function text(value: unknown): string {
  if (value instanceof Date) return value.toISOString();
  return String(value ?? "");
}

function isTrue(value: unknown): boolean {
  return value === true || value === 1 || value === "1" || value === "t" || value === "true";
}

function sameValue(left: unknown, right: unknown): boolean {
  if (left === null || left === undefined || right === null || right === undefined) {
    return (left === null || left === undefined) && (right === null || right === undefined);
  }
  if (Buffer.isBuffer(left) || Buffer.isBuffer(right)) {
    return Buffer.from(left as Uint8Array).equals(Buffer.from(right as Uint8Array));
  }
  return text(left) === text(right);
}

function sameFields(left: Row | undefined, right: Row | undefined, fields: readonly string[]): boolean {
  if (!left || !right) return !left && !right;
  return fields.every((field) => sameValue(left[field], right[field]));
}

function sameRows(left: readonly Row[], right: readonly Row[], fields: readonly string[]): boolean {
  return left.length === right.length && left.every((row, index) => sameFields(row, right[index], fields));
}

function uniqueSorted(values: readonly string[]): string[] {
  return [...new Set(values.map((value) => value.trim()).filter(Boolean))].sort();
}

function advisoryKeysForScope(scope: Row | undefined): string[] {
  if (!scope) return [];
  const keys: string[] = [];
  if (scope.age_group_id) {
    keys.push(`partner-organization:age-group:${text(scope.age_group_id)}`);
  }
  if (scope.group_id) {
    keys.push(`partner-organization:group:${text(scope.group_id)}`);
  }
  if (scope.unit_id) {
    keys.push(`partner-organization:unit:${text(scope.unit_id)}`);
  }
  return keys;
}

function leadershipKeysForAppointment(appointment: Row | undefined): string[] {
  if (!appointment || appointment.role !== "group_leader" || !appointment.group_id) {
    return [];
  }
  return [`partner-leadership-scope:group_leader:${text(appointment.group_id)}`];
}

export type RecoveryAuthorityDiscovery = Readonly<{
  recovery: Row;
  issuer: Row;
  target: Row;
  provenance: Row | undefined;
  placement: Row | undefined;
  protectedGlobalRoles: readonly Row[];
  protectedScopedRoles: readonly Row[];
  lockOptions: CanonicalAuthorityLockOptions;
}>;

const RECOVERY_FIELDS = [
  "id",
  "token_hash",
  "target_user_id",
  "issued_by_user_id",
  "issued_under_scoped_appointment_id",
  "issued_under_global_appointment_id",
  "reason",
  "created_at",
  "expires_at",
  "consumed_at",
  "consumed_session_id",
  "revoked_at",
  "revoked_by_user_id",
  "revocation_reason",
  "revoke_existing_sessions",
  "enrollment_completed_at",
] as const;

const PROFILE_FIELDS = [
  "id",
  "active",
  "lifecycle_state",
  "lifecycle_version",
  "account_revision",
  "auth_generation",
  "deleted_at",
  "auth_locked_at",
  "transfer_in_progress",
] as const;

const PROVENANCE_FIELDS = [
  "id",
  "user_id",
  "role",
  "age_group_id",
  "group_id",
  "unit_id",
  "roster_placement_id",
  "started_at",
  "ended_at",
] as const;

const PLACEMENT_FIELDS = [
  "id",
  "user_id",
  "age_group_id",
  "group_id",
  "unit_id",
  "started_at",
  "ended_at",
] as const;

const PROTECTED_GLOBAL_FIELDS = ["id", "user_id", "role", "started_at", "ended_at"] as const;
const PROTECTED_SCOPED_FIELDS = [
  "id",
  "user_id",
  "role",
  "age_group_id",
  "group_id",
  "unit_id",
  "started_at",
  "ended_at",
] as const;

async function recoveryRowByToken(db: PartnerSql, token: string): Promise<Row | undefined> {
  if (typeof token !== "string" || token.length < 32 || token.length > 160) return undefined;
  return db.get<Row>(
    `SELECT id, token_hash, target_user_id, issued_by_user_id,
            issued_under_scoped_appointment_id, issued_under_global_appointment_id,
            reason, created_at, expires_at, consumed_at, consumed_session_id,
            revoked_at, revoked_by_user_id, revocation_reason,
            revoke_existing_sessions, enrollment_completed_at
       FROM partner_recovery_tokens
      WHERE token_hash = ?`,
    [tokenHash(token)],
  );
}

async function recoveryRowById(db: PartnerSql, recoveryTokenId: string): Promise<Row | undefined> {
  return db.get<Row>(
    `SELECT id, token_hash, target_user_id, issued_by_user_id,
            issued_under_scoped_appointment_id, issued_under_global_appointment_id,
            reason, created_at, expires_at, consumed_at, consumed_session_id,
            revoked_at, revoked_by_user_id, revocation_reason,
            revoke_existing_sessions, enrollment_completed_at
       FROM partner_recovery_tokens
      WHERE id = ?`,
    [recoveryTokenId],
  );
}

async function discoveryForRecovery(
  db: PartnerSql,
  recovery: Row | undefined,
): Promise<RecoveryAuthorityDiscovery> {
  if (!recovery) throw unavailable();
  const issuer = await db.get<Row>(
    `SELECT id, active, lifecycle_state, lifecycle_version, account_revision,
            auth_generation, deleted_at, auth_locked_at, transfer_in_progress
       FROM partner_profiles WHERE id = ?`,
    [recovery.issued_by_user_id],
  );
  const target = await db.get<Row>(
    `SELECT id, active, lifecycle_state, lifecycle_version, account_revision,
            auth_generation, deleted_at, auth_locked_at, transfer_in_progress
       FROM partner_profiles WHERE id = ?`,
    [recovery.target_user_id],
  );
  if (!issuer || !target) throw unavailable();

  const provenance = recovery.issued_under_global_appointment_id
    ? await db.get<Row>(
      `SELECT id, user_id, role, started_at, ended_at
         FROM partner_global_role_appointments
        WHERE id = ? AND started_at <= CURRENT_TIMESTAMP`,
      [recovery.issued_under_global_appointment_id],
    )
    : await db.get<Row>(
      `SELECT id, user_id, role, age_group_id, group_id, unit_id,
              roster_placement_id, started_at, ended_at
         FROM partner_scoped_role_appointments
        WHERE id = ? AND started_at <= CURRENT_TIMESTAMP`,
      [recovery.issued_under_scoped_appointment_id],
    );
  const placement = await db.get<Row>(
    `SELECT id, user_id, age_group_id, group_id, unit_id, started_at, ended_at
       FROM partner_roster_placements
      WHERE user_id = ? AND started_at <= CURRENT_TIMESTAMP AND ended_at IS NULL
      ORDER BY id
      LIMIT 1`,
    [recovery.target_user_id],
  );
  const protectedGlobalRoles = await db.all<Row>(
    `SELECT id, user_id, role, started_at, ended_at
       FROM partner_global_role_appointments
      WHERE user_id = ? AND started_at <= CURRENT_TIMESTAMP AND ended_at IS NULL
      ORDER BY id`,
    [recovery.target_user_id],
  );
  const protectedScopedRoles = await db.all<Row>(
    `SELECT id, user_id, role, age_group_id, group_id, unit_id,
            started_at, ended_at
       FROM partner_scoped_role_appointments
       WHERE user_id = ? AND role = 'group_leader'
         AND started_at <= CURRENT_TIMESTAMP AND ended_at IS NULL
      ORDER BY id`,
    [recovery.target_user_id],
  );

  const userIds = uniqueSorted([
    text(recovery.issued_by_user_id),
    text(recovery.target_user_id),
    text(provenance?.user_id),
  ]);
  const domainAdvisoryKeys = uniqueSorted([
    ...advisoryKeysForScope(placement),
    ...advisoryKeysForScope(provenance),
  ]);
  const leadershipScopeKeys = uniqueSorted(leadershipKeysForAppointment(provenance));
  return {
    recovery,
    issuer,
    target,
    provenance,
    placement,
    protectedGlobalRoles,
    protectedScopedRoles,
    lockOptions: {
      userIds,
      domainAdvisoryKeys,
      leadershipScopeKeys,
      includeLifecycleEvent: true,
      needsAppAdminQuorum: false,
    },
  };
}

/** Read every recovery witness before opening the mutation transaction. */
export async function discoverRecoveryAuthority(
  db: PartnerSql,
  token: string,
): Promise<RecoveryAuthorityDiscovery> {
  if (db.dialect !== "postgres") throw unavailable();
  return discoveryForRecovery(db, await recoveryRowByToken(db, token));
}

async function lockedRecoveryRow(
  tx: PassedTransactionContext,
  recoveryId: string,
  expectedToken: string | null,
): Promise<Row> {
  const clauses = expectedToken === null
    ? "id = ?"
    : "id = ? AND token_hash = ?";
  const params = expectedToken === null
    ? [recoveryId]
    : [recoveryId, tokenHash(expectedToken)];
  const row = await tx.get<Row>(
    `SELECT id, token_hash, target_user_id, issued_by_user_id,
            issued_under_scoped_appointment_id, issued_under_global_appointment_id,
            reason, created_at, expires_at, consumed_at, consumed_session_id,
            revoked_at, revoked_by_user_id, revocation_reason,
            revoke_existing_sessions, enrollment_completed_at,
            (expires_at > CURRENT_TIMESTAMP) AS currently_valid
       FROM partner_recovery_tokens
      WHERE ${clauses}
      FOR UPDATE`,
    params,
  );
  if (!row || !isTrue(row.currently_valid) || row.consumed_at !== null
    || row.revoked_at !== null || row.enrollment_completed_at !== null) {
    throw unavailable();
  }
  return row;
}

function assertRecoveryWitness(
  recovery: Row,
  discovery: RecoveryAuthorityDiscovery,
): void {
  if (!sameFields(recovery, discovery.recovery, RECOVERY_FIELDS)) throw unavailable();
  const issuerId = text(recovery.issued_by_user_id);
  const targetId = text(recovery.target_user_id);
  if (issuerId !== text(discovery.issuer.id) || targetId !== text(discovery.target.id)) {
    throw unavailable();
  }
}

function assertActiveProfile(profile: Row, expected: Row): void {
  if (!sameFields(profile, expected, PROFILE_FIELDS)) throw unavailable();
  if (text(profile.id) === "" || Number(profile.active) !== 1
    || text(profile.lifecycle_state) !== "operational"
    || profile.deleted_at !== null || profile.auth_locked_at !== null
    || Boolean(profile.transfer_in_progress)) {
    throw unavailable();
  }
}

function assertRecoveryAuthority(
  recovery: Row,
  issuer: Row,
  target: Row,
  provenance: Row | undefined,
  placement: Row | undefined,
  protectedGlobalRoles: readonly Row[],
  protectedScopedRoles: readonly Row[],
  discovery: RecoveryAuthorityDiscovery,
): void {
  assertActiveProfile(issuer, discovery.issuer);
  assertActiveProfile(target, discovery.target);
  if (!sameFields(provenance, discovery.provenance, PROVENANCE_FIELDS)) throw unavailable();
  if (!sameFields(placement, discovery.placement, PLACEMENT_FIELDS)) throw unavailable();
  if (provenance && (text(provenance.user_id) !== text(recovery.issued_by_user_id)
    || text(provenance.ended_at) !== "")) {
    throw unavailable();
  }
  if (!sameRows(protectedGlobalRoles, discovery.protectedGlobalRoles, PROTECTED_GLOBAL_FIELDS)
    || !sameRows(protectedScopedRoles, discovery.protectedScopedRoles, PROTECTED_SCOPED_FIELDS)) {
    throw unavailable();
  }

  const protectedTarget = protectedGlobalRoles.length > 0 || protectedScopedRoles.length > 0;
  if (recovery.issued_under_global_appointment_id) {
    if (!provenance || text(provenance.user_id) !== text(recovery.issued_by_user_id)
      || text(provenance.role) !== "app_admin"
      || text(provenance.ended_at) !== "") {
      throw unavailable();
    }
    if (protectedTarget && text(recovery.target_user_id) === text(recovery.issued_by_user_id)) {
      throw unavailable();
    }
    return;
  }
  if (!provenance || text(provenance.user_id) !== text(recovery.issued_by_user_id)
    || text(provenance.role) !== "group_leader"
    || text(provenance.ended_at) !== ""
    || !placement
    || text(provenance.group_id) !== text(placement.group_id)
    || protectedTarget) {
    throw unavailable();
  }
}

/** Re-read and compare the exact recovery witness after canonical locks. */
export async function revalidateRecoveryAuthority(
  tx: PassedTransactionContext,
  discovery: RecoveryAuthorityDiscovery,
  token: string | null = null,
): Promise<Row> {
  const context = asPassedTransactionContext(tx);
  asCanonicalAuthorityTransaction(context, discovery.lockOptions);
  const recovery = await lockedRecoveryRow(
    context,
    text(discovery.recovery.id),
    token,
  );
  assertRecoveryWitness(recovery, discovery);
  const issuer = await context.get<Row>(
    `SELECT id, active, lifecycle_state, lifecycle_version, account_revision,
            auth_generation, deleted_at, auth_locked_at, transfer_in_progress
       FROM partner_profiles WHERE id = ? FOR UPDATE`,
    [recovery.issued_by_user_id],
  );
  const target = await context.get<Row>(
    `SELECT id, active, lifecycle_state, lifecycle_version, account_revision,
            auth_generation, deleted_at, auth_locked_at, transfer_in_progress
       FROM partner_profiles WHERE id = ? FOR UPDATE`,
    [recovery.target_user_id],
  );
  const provenance = recovery.issued_under_global_appointment_id
    ? await context.get<Row>(
      `SELECT id, user_id, role, started_at, ended_at
         FROM partner_global_role_appointments
        WHERE id = ? AND started_at <= CURRENT_TIMESTAMP FOR UPDATE`,
      [recovery.issued_under_global_appointment_id],
    )
    : await context.get<Row>(
      `SELECT id, user_id, role, age_group_id, group_id, unit_id,
              roster_placement_id, started_at, ended_at
         FROM partner_scoped_role_appointments
        WHERE id = ? AND started_at <= CURRENT_TIMESTAMP FOR UPDATE`,
      [recovery.issued_under_scoped_appointment_id],
    );
  const placement = await context.get<Row>(
    `SELECT id, user_id, age_group_id, group_id, unit_id, started_at, ended_at
       FROM partner_roster_placements
      WHERE user_id = ? AND started_at <= CURRENT_TIMESTAMP AND ended_at IS NULL
      ORDER BY id
      LIMIT 1
      FOR UPDATE`,
    [recovery.target_user_id],
  );
  const protectedGlobalRoles = await context.all<Row>(
    `SELECT id, user_id, role, started_at, ended_at
       FROM partner_global_role_appointments
      WHERE user_id = ? AND ended_at IS NULL
      ORDER BY id
      FOR UPDATE`,
    [recovery.target_user_id],
  );
  const protectedScopedRoles = await context.all<Row>(
    `SELECT id, user_id, role, age_group_id, group_id, unit_id,
            started_at, ended_at
       FROM partner_scoped_role_appointments
       WHERE user_id = ? AND role = 'group_leader'
         AND started_at <= CURRENT_TIMESTAMP AND ended_at IS NULL
      ORDER BY id
      FOR UPDATE`,
    [recovery.target_user_id],
  );
  assertRecoveryAuthority(
    recovery,
    issuer as Row,
    target as Row,
    provenance,
    placement,
    protectedGlobalRoles,
    protectedScopedRoles,
    discovery,
  );
  return recovery;
}

/** Validate a recovery token inside a canonical transaction for callers that already have its id. */
export async function requireRecoveryAuthority(
  tx: PassedTransactionContext,
  recoveryTokenId: string,
): Promise<Row> {
  const context = asPassedTransactionContext(tx);
  if (context.dialect !== "postgres") throw unavailable();
  const discovery = await discoveryForRecovery(context, await recoveryRowById(context, recoveryTokenId));
  await acquireCanonicalAuthorityLocks(context, discovery.lockOptions);
  return revalidateRecoveryAuthority(context, discovery);
}

export async function acquireRecoveryAuthorityLocks(
  tx: PassedTransactionContext,
  discovery: RecoveryAuthorityDiscovery,
): Promise<void> {
  const context = asPassedTransactionContext(tx);
  await acquireCanonicalAuthorityLocks(context, discovery.lockOptions);
}
