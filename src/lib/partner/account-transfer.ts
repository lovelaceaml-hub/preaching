import "server-only";

import { createHash } from "node:crypto";
import { getPartnerDb, type PartnerSql, type SqlRunResult } from "./db";
import {
  acquireCanonicalAuthorityLocks,
  advanceAuthorityRevisionAtomically,
  asPassedTransactionContext,
  revalidateCurrentSession,
  transitionProfileAtomically,
  withPassedTransactionContext,
  type CanonicalAuthorityLockOptions,
  type PassedTransactionContext,
} from "./account-authority";
import {
  beginIdempotentMutationInTransaction,
  completeIdempotentMutationInTransaction,
  requestFingerprintHash,
  type MutationReservation,
} from "./idempotency";
import {
  ACCOUNT_TRANSFER_INVENTORY_DIGEST,
  ACCOUNT_TRANSFER_REVERSIBLE_TARGETS,
  accountTransferInventoryDigest,
  loadAccountTransferInventory,
} from "./account-transfer-inventory";
import { ADMIN_ACCOUNT_ID_PATTERN } from "./admin-account-contracts";
import { newId } from "./crypto";
import { PartnerError, type PartnerActor } from "./types";

type Row = Record<string, unknown>;

export type AccountTransferPreviewInput = Readonly<{
  sourceUserId: unknown;
  destinationUserId: unknown;
  reason: unknown;
}>;
export type AccountTransferApplyInput = Readonly<{
  transferId: unknown;
  transferRevision: unknown;
}>;
export type AccountTransferReversalPreviewInput = Readonly<{
  transferId: unknown;
  reason: unknown;
}>;
export type AccountTransferReversalApplyInput = Readonly<{
  transferId: unknown;
  transferRevision: unknown;
  reversalRevision: unknown;
  reason: unknown;
}>;

export type AccountTransferItemDto = Readonly<{
  ordinal: number;
  itemKey: string;
  resourceKind: string;
  resourceId: string;
  action: string;
  collisionPolicy: string;
  historyPolicy: string;
  lockPolicy: string;
  freezePolicy: string;
  reversalPolicy: string;
  beforeDigest: string | null;
  afterDigest: string | null;
}>;

export type AccountTransferPreviewDto = Readonly<{
  transferId: string;
  transferRevision: number;
  state: "previewed" | "blocked";
  canApply: boolean;
  blockers: readonly string[];
  itemCount: number;
  items: readonly AccountTransferItemDto[];
  inventoryDigest: string;
}>;

export type AccountTransferReversalPreviewDto = Readonly<{
  transferId: string;
  reversalRevision: number;
  canReverse: boolean;
  blockers: readonly string[];
  appliedPostDigest: string | null;
}>;

export type AccountTransferMutationResult = Readonly<{
  body: unknown;
  status: number;
  replay: boolean;
}>;

const PREVIEW_OPERATION = "POST:/api/partner/admin/accounts/transfer/preview";
const APPLY_OPERATION = "POST:/api/partner/admin/accounts/transfer/apply";
const REVERSAL_APPLY_OPERATION = "POST:/api/partner/admin/accounts/transfer/reversal/apply";
const PRINTABLE_CONTROL = /\p{C}/u;
// rooms_calendar_exports.user_id never changes. Calendar ownership remains
// the historical reservation owner and is intentionally outside CARRIERS.

function flagEnabled(): boolean {
  return process.env.LV_ZION_ACCOUNT_TRANSFER_ENABLED === "true";
}

function requireEnabled(): void {
  if (!flagEnabled()) throw new PartnerError("not_found", "Not found.", 404);
}

const REQUIRED_SCHEMA_VERSION = 1046;

/**
 * Fail closed against a database that predates the transfer schema and the
 * corrected app-admin quorum, instead of running half the contract.
 */
async function requireTransferSchema(tx: PassedTransactionContext): Promise<void> {
  const row = await tx.get<Row>("SELECT 1 AS present FROM partner_schema_migrations WHERE version = ? LIMIT 1", [REQUIRED_SCHEMA_VERSION]);
  if (!row) {
    throw new PartnerError("transfer_schema_unavailable", "Account transfer requires a newer database schema.", 503);
  }
}

function requirePostgres(db: PartnerSql): void {
  if (db.dialect !== "postgres") {
    throw new PartnerError(
      "account_transfer_unavailable",
      "Account transfer requires the PostgreSQL foundation.",
      503,
    );
  }
}

function text(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function accountId(value: unknown): string {
  if (typeof value !== "string" || !ADMIN_ACCOUNT_ID_PATTERN.test(value)) {
    throw new PartnerError("invalid_account_id", "The account identifier is invalid.", 400);
  }
  return value;
}

function transferId(value: unknown): string {
  if (typeof value !== "string" || !/^tr_[a-f0-9]{32}$/.test(value)) {
    throw new PartnerError("invalid_transfer_id", "The transfer identifier is invalid.", 400);
  }
  return value;
}

function reason(value: unknown): string {
  if (typeof value !== "string") {
    throw new PartnerError("invalid_reason", "A printable reason between 2 and 500 characters is required.", 400);
  }
  const result = value.trim();
  if (result.length < 2 || result.length > 500 || PRINTABLE_CONTROL.test(result)) {
    throw new PartnerError("invalid_reason", "A printable reason between 2 and 500 characters is required.", 400);
  }
  return result;
}

function revision(value: unknown, code = "invalid_revision"): number {
  const result = typeof value === "number" ? value : Number(value);
  if (!Number.isSafeInteger(result) || result < 1) {
    throw new PartnerError(code, "A positive expected revision is required.", 400);
  }
  return result;
}

function idempotencyKey(value: unknown): string {
  const result = text(value).trim();
  if (result.length < 8 || result.length > 200 || !/^[A-Za-z0-9._:-]+$/.test(result)) {
    throw new PartnerError("invalid_idempotency_key", "A retry key is required for this change.", 400);
  }
  return result;
}

function bufferDigest(value: unknown): Buffer {
  return createHash("sha256").update(JSON.stringify(value) ?? "null", "utf8").digest();
}

function digestText(value: unknown): string {
  return bufferDigest(value).toString("hex");
}

function bytes(value: unknown): string | null {
  if (!(value instanceof Uint8Array)) return null;
  return Buffer.from(value).toString("hex");
}

function numberValue(value: unknown, fallback = 0): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function boolValue(value: unknown): boolean {
  return value === true || value === 1 || value === "1" || value === "true";
}

function requiredRun(result: SqlRunResult): void {
  if (!result || typeof result.changes !== "number") throw new Error("Invalid SQL mutation result.");
}

type Carrier = Readonly<{
  key: string;
  table: string;
  column: string;
  resourceKind: string;
  selectSource: string;
  selectDestination: string;
  moveSource: string;
  moveDestination: string;
  endSource?: Readonly<{
    sql: string;
    params: (actorUserId: string, rowId: string, destinationRowId?: string) => unknown[];
  }>;
  rowId: (row: Row) => string;
  sqlRowId?: (rowId: string) => string;
  value: (row: Row) => unknown;
  fixedAction?: "manual_review";
  /**
   * The account-keyed uniqueness class this row occupies, when the table's
   * active-row unique index is keyed on the account alone. The index carries no
   * non-account key columns, so a destination that already holds an active row
   * in the class leaves no room for a second one and the source row can only be
   * a destination-wins collision, never a move.
   */
  activeUniquenessClass?: (row: Row) => string | null;
  /** Blocker raised when the destination occupies that class with a different row. */
  nonEquivalentCollisionCode?: string;
}>;

const idRow = (row: Row): string => String(row.id ?? "");
const userRow = (row: Row): string => String(row.user_id ?? row.subject_user_id ?? "");
const recipientRow = (row: Row): string => String(row.recipient_hash ?? "");
const nameRow = (row: Row): string => String(row.name ?? "");
const encodedNameRow = (row: Row): string => Buffer.from(nameRow(row), "utf8").toString("base64url");
const decodeNameRow = (rowId: string): string => Buffer.from(rowId, "base64url").toString("utf8");

function opaqueResourceId(table: string, rowId: string): string {
  return createHash("sha256")
    .update(`${table}:${rowId}`, "utf8")
    .digest("hex");
}

const CARRIERS: readonly Carrier[] = [
  { key: "profiles.display_name", table: "partner_profiles", column: "display_name", resourceKind: "profile", selectSource: "SELECT id, display_name FROM partner_profiles WHERE id = ? FOR UPDATE", selectDestination: "SELECT id, display_name FROM partner_profiles WHERE id = ? FOR UPDATE", moveSource: "UPDATE partner_profiles SET display_name = display_name WHERE id = ?", moveDestination: "UPDATE partner_profiles SET display_name = ? WHERE id = ?", rowId: idRow, value: (row) => row.display_name },
  { key: "profiles.member_title", table: "partner_profiles", column: "member_title", resourceKind: "profile", selectSource: "SELECT id, member_title FROM partner_profiles WHERE id = ? FOR UPDATE", selectDestination: "SELECT id, member_title FROM partner_profiles WHERE id = ? FOR UPDATE", moveSource: "UPDATE partner_profiles SET member_title = member_title WHERE id = ?", moveDestination: "UPDATE partner_profiles SET member_title = ? WHERE id = ?", rowId: idRow, value: (row) => row.member_title },
  { key: "profiles.login_name_normalized", table: "partner_profiles", column: "login_name_normalized", resourceKind: "profile", selectSource: "SELECT id, login_name_normalized FROM partner_profiles WHERE id = ? FOR UPDATE", selectDestination: "SELECT id, login_name_normalized FROM partner_profiles WHERE id = ? FOR UPDATE", moveSource: "UPDATE partner_profiles SET login_name_normalized = login_name_normalized WHERE id = ?", moveDestination: "UPDATE partner_profiles SET login_name_normalized = ? WHERE id = ?", rowId: idRow, value: (row) => row.login_name_normalized },
  { key: "assignment_members.user_id", table: "partner_assignment_members", column: "user_id", resourceKind: "assignment_member", selectSource: "SELECT id, assignment_id, seat_number, user_id FROM partner_assignment_members WHERE user_id = ? AND active = 1 AND ended_at IS NULL ORDER BY id FOR UPDATE", selectDestination: "SELECT id, assignment_id, seat_number, user_id FROM partner_assignment_members WHERE user_id = ? AND active = 1 AND ended_at IS NULL ORDER BY id FOR UPDATE", moveSource: "UPDATE partner_assignment_members SET user_id = ? WHERE id = ?", moveDestination: "UPDATE partner_assignment_members SET user_id = ? WHERE id = ?", endSource: { sql: "UPDATE partner_assignment_members SET active = 0, ended_at = CURRENT_TIMESTAMP, replaced_by_id = ? WHERE id = ? AND active = 1 AND ended_at IS NULL", params: (_actor, rowId, destinationRowId) => [destinationRowId ?? rowId, rowId] }, rowId: idRow, value: userRow },
  { key: "availability.user_id", table: "partner_availability", column: "user_id", resourceKind: "availability", selectSource: "SELECT id, age_group_id, date, slot, user_id FROM partner_availability WHERE user_id = ? ORDER BY id FOR UPDATE", selectDestination: "SELECT id, age_group_id, date, slot, user_id FROM partner_availability WHERE user_id = ? ORDER BY id FOR UPDATE", moveSource: "UPDATE partner_availability SET user_id = ? WHERE id = ?", moveDestination: "UPDATE partner_availability SET user_id = ? WHERE id = ?", rowId: idRow, value: userRow },
  { key: "identities.user_id", table: "partner_identities", column: "user_id", resourceKind: "identity", selectSource: "SELECT recipient_hash, user_id FROM partner_identities WHERE user_id = ? ORDER BY recipient_hash FOR UPDATE", selectDestination: "SELECT recipient_hash, user_id FROM partner_identities WHERE user_id = ? ORDER BY recipient_hash FOR UPDATE", moveSource: "UPDATE partner_identities SET user_id = ? WHERE recipient_hash = ?", moveDestination: "UPDATE partner_identities SET user_id = ? WHERE recipient_hash = ?", rowId: recipientRow, value: userRow },
  // The next two carriers, and the phone identity carrier below, have an
  // active-row unique index keyed on the account alone. Only an already-active
  // EQUIVALENT destination row wins; a destination row in the same uniqueness
  // class with a different equivalence key is neither a safe move nor a safe
  // merge, so it stops for manual review instead of discarding the source row.
  // An equivalent destination-wins merge ends the source row, which is the
  // matrix source-cleanup clause: a still-active membership on a tombstoned
  // profile would keep counting toward the scope archive blockers in
  // service.ts, which count "WHERE scope = ? AND active = 1" without joining
  // partner_profiles.active. Ending a roster placement fires
  // trg_partner_end_scoped_roles_with_placement, so both of these ends are
  // deferred to DEFERRED_SOURCE_CLEANUP_KEYS below and run only after every
  // leader and scoped appointment has already been ended and recreated, which
  // leaves that cascade with nothing to reach. Reversal restores both rows from
  // the journalled before-values.
  { key: "memberships.user_id", table: "partner_memberships", column: "user_id", resourceKind: "membership", selectSource: "SELECT id, role, age_group_id, group_id, unit_id, user_id FROM partner_memberships WHERE user_id = ? AND active = 1 ORDER BY id FOR UPDATE", selectDestination: "SELECT id, role, age_group_id, group_id, unit_id, user_id FROM partner_memberships WHERE user_id = ? AND active = 1 ORDER BY id FOR UPDATE", moveSource: "UPDATE partner_memberships SET user_id = ? WHERE id = ?", moveDestination: "UPDATE partner_memberships SET user_id = ? WHERE id = ?", endSource: { sql: "UPDATE partner_memberships SET active = 0, ended_at = COALESCE(ended_at, CURRENT_TIMESTAMP::TEXT) WHERE id = ? AND active = 1", params: (_actor, rowId) => [rowId] }, rowId: idRow, value: userRow, activeUniquenessClass: () => "uniq_partner_active_membership", nonEquivalentCollisionCode: "nonequivalent_membership_collision" },
  { key: "roster_placements.user_id", table: "partner_roster_placements", column: "user_id", resourceKind: "roster_placement", selectSource: "SELECT id, age_group_id, group_id, unit_id, user_id FROM partner_roster_placements WHERE user_id = ? AND ended_at IS NULL ORDER BY id FOR UPDATE", selectDestination: "SELECT id, age_group_id, group_id, unit_id, user_id FROM partner_roster_placements WHERE user_id = ? AND ended_at IS NULL ORDER BY id FOR UPDATE", moveSource: "UPDATE partner_roster_placements SET user_id = ? WHERE id = ?", moveDestination: "UPDATE partner_roster_placements SET user_id = ? WHERE id = ?", endSource: { sql: "UPDATE partner_roster_placements SET ended_at = CURRENT_TIMESTAMP, ended_by_user_id = ?, ending_reason = 'Account transfer collision' WHERE id = ? AND ended_at IS NULL", params: (actorUserId, rowId) => [actorUserId, rowId] }, rowId: idRow, value: userRow, activeUniquenessClass: () => "uniq_partner_active_roster_placement", nonEquivalentCollisionCode: "nonequivalent_placement_collision" },
  { key: "availability_week_revisions.user_id", table: "partner_availability_week_revisions", column: "user_id", resourceKind: "availability_week_revision", selectSource: "SELECT id, user_id FROM partner_availability_week_revisions WHERE user_id = ? ORDER BY id FOR UPDATE", selectDestination: "SELECT id, user_id FROM partner_availability_week_revisions WHERE user_id = ? ORDER BY id FOR UPDATE", moveSource: "UPDATE partner_availability_week_revisions SET user_id = ? WHERE id = ?", moveDestination: "UPDATE partner_availability_week_revisions SET user_id = ? WHERE id = ?", rowId: idRow, value: userRow },
  { key: "availability_template_confirmations.user_id", table: "partner_availability_template_confirmations", column: "user_id", resourceKind: "availability_template_confirmation", selectSource: "SELECT id, user_id, week_start FROM partner_availability_template_confirmations WHERE user_id = ? ORDER BY id FOR UPDATE", selectDestination: "SELECT id, user_id, week_start FROM partner_availability_template_confirmations WHERE user_id = ? ORDER BY id FOR UPDATE", moveSource: "UPDATE partner_availability_template_confirmations SET user_id = ? WHERE id = ?", moveDestination: "UPDATE partner_availability_template_confirmations SET user_id = ? WHERE id = ?", rowId: idRow, value: userRow },
  { key: "availability_template_revisions.user_id", table: "partner_availability_template_revisions", column: "user_id", resourceKind: "availability_template_revision", selectSource: "SELECT id, user_id FROM partner_availability_template_revisions WHERE user_id = ? ORDER BY id FOR UPDATE", selectDestination: "SELECT id, user_id FROM partner_availability_template_revisions WHERE user_id = ? ORDER BY id FOR UPDATE", moveSource: "UPDATE partner_availability_template_revisions SET user_id = ? WHERE id = ?", moveDestination: "UPDATE partner_availability_template_revisions SET user_id = ? WHERE id = ?", rowId: idRow, value: userRow },
  { key: "availability_templates.user_id", table: "partner_availability_templates", column: "user_id", resourceKind: "availability_template", selectSource: "SELECT id, user_id, weekday, slot FROM partner_availability_templates WHERE user_id = ? ORDER BY id FOR UPDATE", selectDestination: "SELECT id, user_id, weekday, slot FROM partner_availability_templates WHERE user_id = ? ORDER BY id FOR UPDATE", moveSource: "UPDATE partner_availability_templates SET user_id = ? WHERE id = ?", moveDestination: "UPDATE partner_availability_templates SET user_id = ? WHERE id = ?", rowId: idRow, value: userRow },
  { key: "location_favorites.user_id", table: "partner_member_location_favorites", column: "user_id", resourceKind: "location_favorite", selectSource: "SELECT id, location_id, user_id FROM partner_member_location_favorites WHERE user_id = ? AND removed_at IS NULL ORDER BY id FOR UPDATE", selectDestination: "SELECT id, location_id, user_id FROM partner_member_location_favorites WHERE user_id = ? AND removed_at IS NULL ORDER BY id FOR UPDATE", moveSource: "UPDATE partner_member_location_favorites SET user_id = ? WHERE id = ?", moveDestination: "UPDATE partner_member_location_favorites SET user_id = ? WHERE id = ?", endSource: { sql: "UPDATE partner_member_location_favorites SET removed_at = CURRENT_TIMESTAMP WHERE id = ? AND removed_at IS NULL", params: (_actor, rowId) => [rowId] }, rowId: idRow, value: userRow },
  { key: "region_favorites.user_id", table: "partner_member_region_favorites", column: "user_id", resourceKind: "region_favorite", selectSource: "SELECT id, region, user_id FROM partner_member_region_favorites WHERE user_id = ? AND removed_at IS NULL ORDER BY id FOR UPDATE", selectDestination: "SELECT id, region, user_id FROM partner_member_region_favorites WHERE user_id = ? AND removed_at IS NULL ORDER BY id FOR UPDATE", moveSource: "UPDATE partner_member_region_favorites SET user_id = ? WHERE id = ?", moveDestination: "UPDATE partner_member_region_favorites SET user_id = ? WHERE id = ?", endSource: { sql: "UPDATE partner_member_region_favorites SET removed_at = CURRENT_TIMESTAMP WHERE id = ? AND removed_at IS NULL", params: (_actor, rowId) => [rowId] }, rowId: idRow, value: userRow },
  { key: "assignment_report_members.user_id", table: "partner_assignment_report_members", column: "user_id", resourceKind: "assignment_report_member", selectSource: "SELECT report_id, user_id FROM partner_assignment_report_members WHERE user_id = ? ORDER BY report_id FOR UPDATE", selectDestination: "SELECT report_id, user_id FROM partner_assignment_report_members WHERE user_id = ? ORDER BY report_id FOR UPDATE", moveSource: "UPDATE partner_assignment_report_members SET user_id = ? WHERE report_id = ?", moveDestination: "UPDATE partner_assignment_report_members SET user_id = ? WHERE report_id = ?", rowId: (row) => String(row.report_id ?? ""), value: userRow },
  { key: "availability_preferences.user_id", table: "partner_availability_preferences", column: "user_id", resourceKind: "availability_preferences", selectSource: "SELECT user_id FROM partner_availability_preferences WHERE user_id = ? FOR UPDATE", selectDestination: "SELECT user_id FROM partner_availability_preferences WHERE user_id = ? FOR UPDATE", moveSource: "UPDATE partner_availability_preferences SET user_id = ? WHERE user_id = ?", moveDestination: "UPDATE partner_availability_preferences SET user_id = ? WHERE user_id = ?", rowId: userRow, value: userRow },
  { key: "worship_accommodations.subject_user_id", table: "worship_accommodations", column: "subject_user_id", resourceKind: "worship_accommodation", selectSource: "SELECT id, department_id, roster_entry_id, subject_user_id FROM worship_accommodations WHERE subject_user_id = ? AND archived_at IS NULL ORDER BY id FOR UPDATE", selectDestination: "SELECT id, department_id, roster_entry_id, subject_user_id FROM worship_accommodations WHERE subject_user_id = ? AND archived_at IS NULL ORDER BY id FOR UPDATE", moveSource: "UPDATE worship_accommodations SET subject_user_id = ? WHERE id = ?", moveDestination: "UPDATE worship_accommodations SET subject_user_id = ? WHERE id = ?", endSource: { sql: "UPDATE worship_accommodations SET archived_at = COALESCE(archived_at, CURRENT_TIMESTAMP), updated_at = CURRENT_TIMESTAMP WHERE id = ? AND archived_at IS NULL", params: (_actorUserId, rowId) => [rowId] }, rowId: idRow, value: userRow },
  { key: "worship_department_memberships.user_id", table: "worship_department_memberships", column: "user_id", resourceKind: "worship_department_membership", selectSource: "SELECT id, department_id, user_id FROM worship_department_memberships WHERE user_id = ? AND ended_at IS NULL ORDER BY id FOR UPDATE", selectDestination: "SELECT id, department_id, user_id FROM worship_department_memberships WHERE user_id = ? AND ended_at IS NULL ORDER BY id FOR UPDATE", moveSource: "UPDATE worship_department_memberships SET user_id = ? WHERE id = ?", moveDestination: "UPDATE worship_department_memberships SET user_id = ? WHERE id = ?", endSource: { sql: "UPDATE worship_department_memberships SET ended_at = CURRENT_TIMESTAMP, ended_by_user_id = ?, ending_reason = 'Account transfer collision' WHERE id = ? AND ended_at IS NULL", params: (actor, rowId) => [actor, rowId] }, rowId: idRow, value: userRow },
  { key: "worship_roster_entries.user_id", table: "worship_roster_entries", column: "user_id", resourceKind: "worship_roster_entry", selectSource: "SELECT id, department_id, user_id FROM worship_roster_entries WHERE user_id = ? AND active = TRUE AND archived_at IS NULL ORDER BY id FOR UPDATE", selectDestination: "SELECT id, department_id, user_id FROM worship_roster_entries WHERE user_id = ? AND active = TRUE AND archived_at IS NULL ORDER BY id FOR UPDATE", moveSource: "UPDATE worship_roster_entries SET user_id = ? WHERE id = ?", moveDestination: "UPDATE worship_roster_entries SET user_id = ? WHERE id = ?", endSource: { sql: "UPDATE worship_roster_entries SET active = FALSE, archived_at = COALESCE(archived_at, CURRENT_TIMESTAMP), archived_by_user_id = COALESCE(archived_by_user_id, ?), updated_at = CURRENT_TIMESTAMP WHERE id = ? AND active = TRUE", params: (actorUserId, rowId) => [actorUserId, rowId] }, rowId: idRow, value: userRow },
  { key: "worship_song_plan_visibility.user_id", table: "worship_song_plan_visibility", column: "user_id", resourceKind: "worship_song_plan_visibility", selectSource: "SELECT id, song_plan_id, user_id FROM worship_song_plan_visibility WHERE user_id = ? ORDER BY id FOR UPDATE", selectDestination: "SELECT id, song_plan_id, user_id FROM worship_song_plan_visibility WHERE user_id = ? ORDER BY id FOR UPDATE", moveSource: "UPDATE worship_song_plan_visibility SET user_id = ? WHERE id = ?", moveDestination: "UPDATE worship_song_plan_visibility SET user_id = ? WHERE id = ?", rowId: idRow, value: userRow },
  { key: "leader_appointments.user_id", table: "partner_leader_appointments", column: "user_id", resourceKind: "leader_appointment", selectSource: "SELECT id, membership_id, role, age_group_id, group_id, unit_id, started_at, user_id FROM partner_leader_appointments WHERE user_id = ? AND ended_at IS NULL ORDER BY id FOR UPDATE", selectDestination: "SELECT id, membership_id, role, age_group_id, group_id, unit_id, started_at, user_id FROM partner_leader_appointments WHERE user_id = ? AND ended_at IS NULL ORDER BY id FOR UPDATE", moveSource: "UPDATE partner_leader_appointments SET user_id = ? WHERE id = ?", moveDestination: "UPDATE partner_leader_appointments SET user_id = ? WHERE id = ?", endSource: { sql: "UPDATE partner_leader_appointments SET ended_at = CURRENT_TIMESTAMP, ended_by = ? WHERE id = ? AND ended_at IS NULL", params: (actor, rowId) => [actor, rowId] }, rowId: idRow, value: userRow },
  { key: "scoped_roles.user_id", table: "partner_scoped_role_appointments", column: "user_id", resourceKind: "scoped_role", selectSource: "SELECT id, roster_placement_id, role, age_group_id, group_id, unit_id, started_at, appointed_by_user_id, appointment_reason, user_id FROM partner_scoped_role_appointments WHERE user_id = ? AND ended_at IS NULL ORDER BY id FOR UPDATE", selectDestination: "SELECT id, roster_placement_id, role, age_group_id, group_id, unit_id, started_at, appointed_by_user_id, appointment_reason, user_id FROM partner_scoped_role_appointments WHERE user_id = ? AND ended_at IS NULL ORDER BY id FOR UPDATE", moveSource: "UPDATE partner_scoped_role_appointments SET user_id = ? WHERE id = ?", moveDestination: "UPDATE partner_scoped_role_appointments SET user_id = ? WHERE id = ?", endSource: { sql: "UPDATE partner_scoped_role_appointments SET ended_at = CURRENT_TIMESTAMP, ended_by_user_id = ? WHERE id = ? AND ended_at IS NULL", params: (actor, rowId) => [actor, rowId] }, rowId: idRow, value: userRow },
  { key: "global_roles.user_id", table: "partner_global_role_appointments", column: "user_id", resourceKind: "global_role", selectSource: "SELECT id, role, supervising_overseer_appointment_id, started_at, appointed_by_user_id, appointment_reason, user_id FROM partner_global_role_appointments WHERE user_id = ? AND ended_at IS NULL ORDER BY id FOR UPDATE", selectDestination: "SELECT id, role, supervising_overseer_appointment_id, started_at, appointed_by_user_id, appointment_reason, user_id FROM partner_global_role_appointments WHERE user_id = ? AND ended_at IS NULL ORDER BY id FOR UPDATE", moveSource: "UPDATE partner_global_role_appointments SET user_id = ? WHERE id = ?", moveDestination: "UPDATE partner_global_role_appointments SET user_id = ? WHERE id = ?", endSource: { sql: "UPDATE partner_global_role_appointments SET ended_at = CURRENT_TIMESTAMP, ended_by_user_id = ? WHERE id = ? AND ended_at IS NULL", params: (actor, rowId) => [actor, rowId] }, rowId: idRow, value: userRow },
  { key: "phone_identities.user_id", table: "partner_phone_identities", column: "user_id", resourceKind: "phone_identity", selectSource: "SELECT id, user_id, phone_lookup_hash, replaced_at FROM partner_phone_identities WHERE user_id = ? AND replaced_at IS NULL ORDER BY id FOR UPDATE", selectDestination: "SELECT id, user_id, phone_lookup_hash, replaced_at FROM partner_phone_identities WHERE user_id = ? AND replaced_at IS NULL ORDER BY id FOR UPDATE", moveSource: "UPDATE partner_phone_identities SET user_id = ? WHERE id = ?", moveDestination: "UPDATE partner_phone_identities SET user_id = ? WHERE id = ?", endSource: { sql: "UPDATE partner_phone_identities SET replaced_at = CURRENT_TIMESTAMP, replaced_by_identity_id = ? WHERE id = ? AND replaced_at IS NULL", params: (_actor, rowId, destinationRowId) => [destinationRowId ?? rowId, rowId] }, rowId: idRow, value: userRow, activeUniquenessClass: () => "uniq_partner_active_phone_identity_user", nonEquivalentCollisionCode: "nonequivalent_phone_identity_collision" },
  { key: "partner_calendar_feeds.user_id", table: "partner_calendar_feeds", column: "user_id", resourceKind: "partner_calendar_feed", selectSource: "SELECT id, user_id, revoked_at FROM partner_calendar_feeds WHERE user_id = ? AND revoked_at IS NULL ORDER BY id FOR UPDATE", selectDestination: "SELECT id, user_id, revoked_at FROM partner_calendar_feeds WHERE user_id = ? AND revoked_at IS NULL ORDER BY id FOR UPDATE", moveSource: "UPDATE partner_calendar_feeds SET user_id = user_id WHERE id = ?", moveDestination: "UPDATE partner_calendar_feeds SET user_id = user_id WHERE id = ?", rowId: idRow, value: () => null, fixedAction: "manual_review" },
  { key: "worship_calendar_feeds.user_id", table: "worship_calendar_feeds", column: "user_id", resourceKind: "worship_calendar_feed", selectSource: "SELECT id, user_id, revoked_at FROM worship_calendar_feeds WHERE user_id = ? AND revoked_at IS NULL ORDER BY id FOR UPDATE", selectDestination: "SELECT id, user_id, revoked_at FROM worship_calendar_feeds WHERE user_id = ? AND revoked_at IS NULL ORDER BY id FOR UPDATE", moveSource: "UPDATE worship_calendar_feeds SET user_id = user_id WHERE id = ?", moveDestination: "UPDATE worship_calendar_feeds SET user_id = user_id WHERE id = ?", rowId: idRow, value: () => null, fixedAction: "manual_review" },
  { key: "module_grants.user_id", table: "partner_module_grants", column: "user_id", resourceKind: "module_grant", selectSource: "SELECT id, module, user_id FROM partner_module_grants WHERE user_id = ? AND ended_at IS NULL ORDER BY id FOR UPDATE", selectDestination: "SELECT id, module, user_id FROM partner_module_grants WHERE user_id = ? AND ended_at IS NULL ORDER BY id FOR UPDATE", moveSource: "UPDATE partner_module_grants SET user_id = ? WHERE id = ?", moveDestination: "UPDATE partner_module_grants SET user_id = ? WHERE id = ?", endSource: { sql: "UPDATE partner_module_grants SET ended_at = CURRENT_TIMESTAMP, ended_by_user_id = ?, ending_reason = 'Account transfer collision' WHERE id = ? AND ended_at IS NULL", params: (actor, rowId) => [actor, rowId] }, rowId: idRow, value: userRow },
  { key: "module_denials.user_id", table: "partner_module_denials", column: "user_id", resourceKind: "module_denial", selectSource: "SELECT id, module, user_id FROM partner_module_denials WHERE user_id = ? AND ended_at IS NULL ORDER BY id FOR UPDATE", selectDestination: "SELECT id, module, user_id FROM partner_module_denials WHERE user_id = ? AND ended_at IS NULL ORDER BY id FOR UPDATE", moveSource: "UPDATE partner_module_denials SET user_id = user_id WHERE id = ?", moveDestination: "UPDATE partner_module_denials SET user_id = user_id WHERE id = ?", rowId: idRow, value: (row) => row.module, fixedAction: "manual_review" },
  { key: "rooms_coordinator_appointments.user_id", table: "rooms_coordinator_appointments", column: "user_id", resourceKind: "rooms_coordinator", selectSource: "SELECT id, user_id FROM rooms_coordinator_appointments WHERE user_id = ? AND ended_at IS NULL ORDER BY id FOR UPDATE", selectDestination: "SELECT id, user_id FROM rooms_coordinator_appointments WHERE user_id = ? AND ended_at IS NULL ORDER BY id FOR UPDATE", moveSource: "UPDATE rooms_coordinator_appointments SET user_id = ? WHERE id = ?", moveDestination: "UPDATE rooms_coordinator_appointments SET user_id = ? WHERE id = ?", endSource: { sql: "UPDATE rooms_coordinator_appointments SET ended_at = CURRENT_TIMESTAMP, ended_by_user_id = ?, ending_reason = 'Account transfer collision' WHERE id = ? AND ended_at IS NULL", params: (actor, rowId) => [actor, rowId] }, rowId: idRow, value: userRow },
  { key: "worship_song_presiders.user_id", table: "worship_song_presiders", column: "user_id", resourceKind: "song_presider", selectSource: "SELECT name, user_id FROM worship_song_presiders WHERE user_id = ? ORDER BY name FOR UPDATE", selectDestination: "SELECT name, user_id FROM worship_song_presiders WHERE user_id = ? ORDER BY name FOR UPDATE", moveSource: "UPDATE worship_song_presiders SET user_id = ? WHERE name = ?", moveDestination: "UPDATE worship_song_presiders SET user_id = ? WHERE name = ?", rowId: encodedNameRow, sqlRowId: decodeNameRow, value: userRow },
  { key: "worship_song_setlists.presider_user_id", table: "worship_song_setlists", column: "presider_user_id", resourceKind: "song_setlist_presider", selectSource: "SELECT id, presider_user_id FROM worship_song_setlists WHERE presider_user_id = ? ORDER BY id FOR UPDATE", selectDestination: "SELECT id, presider_user_id FROM worship_song_setlists WHERE presider_user_id = ? ORDER BY id FOR UPDATE", moveSource: "UPDATE worship_song_setlists SET presider_user_id = ? WHERE id = ?", moveDestination: "UPDATE worship_song_setlists SET presider_user_id = ? WHERE id = ?", rowId: idRow, value: (row) => row.presider_user_id },
  { key: "worship_member_preferences.user_id", table: "worship_member_preferences", column: "user_id", resourceKind: "worship_member_preferences", selectSource: "SELECT user_id FROM worship_member_preferences WHERE user_id = ? FOR UPDATE", selectDestination: "SELECT user_id FROM worship_member_preferences WHERE user_id = ? FOR UPDATE", moveSource: "UPDATE worship_member_preferences SET user_id = ? WHERE user_id = ?", moveDestination: "UPDATE worship_member_preferences SET user_id = ? WHERE user_id = ?", rowId: userRow, value: userRow },
];

function collisionKey(carrier: Carrier, row: Row): string {
  const value = (name: string): string => String(row[name] ?? "");
  switch (carrier.key) {
    case "profiles.display_name":
    case "profiles.member_title":
    case "profiles.login_name_normalized":
      return carrier.key;
    case "assignment_members.user_id":
      return `${value("assignment_id")}:${value("seat_number")}`;
    case "availability.user_id":
      return `${value("date")}:${value("slot")}`;
    case "memberships.user_id":
      return `${value("role")}:${value("age_group_id")}:${value("group_id")}:${value("unit_id")}`;
    case "roster_placements.user_id":
      return `${value("age_group_id")}:${value("group_id")}:${value("unit_id")}`;
    case "availability_template_confirmations.user_id":
      return value("week_start");
    case "availability_templates.user_id":
      return `${value("weekday")}:${value("slot")}`;
    case "location_favorites.user_id":
      return value("location_id");
    case "region_favorites.user_id":
      return value("region");
    case "assignment_report_members.user_id":
      return value("report_id");
    case "availability_preferences.user_id":
    case "worship_member_preferences.user_id":
      return carrier.key;
    // A department accommodation is equivalent per department. Anchoring the
    // key on the roster entry would let both accounts keep one, which leaves
    // the destination holding two active accommodations in one department.
    case "worship_accommodations.subject_user_id":
      return value("department_id") ? `department:${value("department_id")}` : "global_accommodation";
    case "worship_department_memberships.user_id":
      return value("department_id");
    case "worship_roster_entries.user_id":
      return value("department_id");
    case "worship_song_plan_visibility.user_id":
      return value("song_plan_id");
    case "leader_appointments.user_id":
      return `${value("role")}:${value("group_id")}:${value("unit_id")}`;
    case "scoped_roles.user_id":
      return `${value("role")}:${value("age_group_id")}:${value("group_id")}:${value("unit_id")}`;
    case "global_roles.user_id":
      return value("role");
    // An active module grant is equivalent per module, which is exactly the
    // uniqueness the destination already holds.
    case "module_grants.user_id":
      return value("module");
    case "phone_identities.user_id":
      return value("phone_lookup_hash");
    case "rooms_coordinator_appointments.user_id":
      return carrier.key;
    case "worship_song_presiders.user_id":
      return value("name");
    case "worship_song_setlists.presider_user_id":
      return value("id");
    default:
      return carrier.rowId(row);
  }
}

function transferRevisionFor(
  source: Row,
  destination: Row,
  blockers: readonly string[],
  items: readonly AccountTransferItemDto[],
): number {
  const digest = createHash("sha256")
    .update(JSON.stringify({
      sourceAccountRevision: numberValue(source.account_revision),
      destinationAccountRevision: numberValue(destination.account_revision),
      sourceLifecycleVersion: numberValue(source.lifecycle_version, 1),
      destinationLifecycleVersion: numberValue(destination.lifecycle_version, 1),
      sourceAuthGeneration: numberValue(source.auth_generation, 1),
      destinationAuthGeneration: numberValue(destination.auth_generation, 1),
      blockers: [...blockers].sort(),
      items,
      inventoryDigest: ACCOUNT_TRANSFER_INVENTORY_DIGEST,
    }), "utf8")
    .digest();
  // Six bytes retain enough entropy for an opaque positive BIGINT while
  // staying exactly representable as a JavaScript safe integer.
  return Math.max(1, digest.readUIntBE(0, 6));
}

function reversalRevisionFor(
  transfer: Row,
  blockers: readonly string[],
  drift: readonly string[],
): number {
  const digest = createHash("sha256")
    .update(JSON.stringify({
      transferId: String(transfer.id ?? ""),
      postDigest: bytes(transfer.post_digest),
      sourceRevision: numberValue(transfer.applied_source_account_revision),
      destinationRevision: numberValue(transfer.applied_destination_account_revision),
      blockers: [...blockers].sort(),
      drift: [...drift].sort(),
    }), "utf8")
    .digest();
  return Math.max(1, digest.readUIntBE(0, 6));
}

function transferChildId(prefix: string, transferIdValue: string, sourceRowId: string): string {
  return `${prefix}_${createHash("sha256").update(`${transferIdValue}:${sourceRowId}`, "utf8").digest("hex").slice(0, 32)}`;
}

function roleChildPrefix(table: string): string | null {
  if (table === "partner_leader_appointments") return "lea";
  if (table === "partner_scoped_role_appointments") return "sra";
  if (table === "partner_global_role_appointments") return "gro";
  return null;
}

async function applyRoleMove(tx: PassedTransactionContext, transferIdValue: string, destination: string, actorUserId: string, carrier: Carrier, row: Row, createDestination: boolean, anchors: DestinationAnchors): Promise<void> {
  const sourceRowId = carrier.rowId(row);
  if (carrier.table === "partner_leader_appointments") {
    requiredRun(await tx.run("UPDATE partner_leader_appointments SET ended_at = CURRENT_TIMESTAMP, ended_by = ? WHERE id = ? AND ended_at IS NULL", [actorUserId, sourceRowId]));
    if (createDestination) await tx.run("INSERT INTO partner_leader_appointments (id, membership_id, user_id, role, age_group_id, group_id, unit_id, started_at) VALUES (?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)", [transferChildId("lea", transferIdValue, sourceRowId), requireAnchor(anchors.membership), destination, String(row.role), String(row.age_group_id), String(row.group_id), row.unit_id ?? null]);
    return;
  }
  if (carrier.table === "partner_scoped_role_appointments") {
    requiredRun(await tx.run("UPDATE partner_scoped_role_appointments SET ended_at = CURRENT_TIMESTAMP, ended_by_user_id = ? WHERE id = ? AND ended_at IS NULL", [actorUserId, sourceRowId]));
    if (createDestination) await tx.run("INSERT INTO partner_scoped_role_appointments (id, user_id, roster_placement_id, role, age_group_id, group_id, unit_id, started_at, appointed_by_user_id, appointment_reason) VALUES (?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP, ?, ?)", [transferChildId("sra", transferIdValue, sourceRowId), destination, requireAnchor(anchors.placement), String(row.role), String(row.age_group_id), String(row.group_id), row.unit_id ?? null, String(row.appointed_by_user_id), row.appointment_reason ?? null]);
    return;
  }
  if (carrier.table === "partner_global_role_appointments") {
    requiredRun(await tx.run("UPDATE partner_global_role_appointments SET ended_at = CURRENT_TIMESTAMP, ended_by_user_id = ? WHERE id = ? AND ended_at IS NULL", [actorUserId, sourceRowId]));
    if (createDestination) {
      const supervisorId = row.supervising_overseer_appointment_id ? transferChildId("gro", transferIdValue, String(row.supervising_overseer_appointment_id)) : null;
      await tx.run("INSERT INTO partner_global_role_appointments (id, user_id, role, supervising_overseer_appointment_id, started_at, appointed_by_user_id, appointment_reason) VALUES (?, ?, ?, ?, CURRENT_TIMESTAMP, ?, ?)", [transferChildId("gro", transferIdValue, sourceRowId), destination, String(row.role), supervisorId, row.appointed_by_user_id ?? null, row.appointment_reason ?? null]);
    }
  }
}

/**
 * A global appointment is immutable once ended, so reversal restores the source
 * the same way apply moved it: end the destination child, then recreate one
 * active appointment for the source from the ended historical row.
 */
async function restoreGlobalRoleForSource(tx: PassedTransactionContext, transferIdValue: string, source: string, sourceRowId: string): Promise<void> {
  const ended = await tx.get<Row>("SELECT id, role, supervising_overseer_appointment_id, appointed_by_user_id, appointment_reason FROM partner_global_role_appointments WHERE id = ? AND user_id = ? FOR UPDATE", [sourceRowId, source]);
  if (!ended) throw new PartnerError("stale_reversal", "The reversed role appointment is missing.", 409);
  if (!(await assistantOverseerPrerequisiteHolds(tx, ended))) {
    throw new PartnerError("reversal_role_prerequisite_missing", "The supervising overseer appointment is no longer active.", 409);
  }
  const active = await tx.get<Row>("SELECT id FROM partner_global_role_appointments WHERE user_id = ? AND role = ? AND ended_at IS NULL LIMIT 1", [source, String(ended.role)]);
  if (active) return;
  await tx.run(
    "INSERT INTO partner_global_role_appointments (id, user_id, role, supervising_overseer_appointment_id, started_at, appointed_by_user_id, appointment_reason) VALUES (?, ?, ?, ?, CURRENT_TIMESTAMP, ?, ?)",
    [transferChildId("gro", transferIdValue, `reverse:${sourceRowId}`), source, String(ended.role), ended.supervising_overseer_appointment_id ?? null, ended.appointed_by_user_id ?? null, ended.appointment_reason ?? null],
  );
}

// Ending these source rows cascades or shadows other carriers, so their end
// runs after every other carrier write in the same transaction.
const DEFERRED_SOURCE_CLEANUP_KEYS: ReadonlySet<string> = new Set([
  "memberships.user_id",
  "roster_placements.user_id",
  "worship_roster_entries.user_id",
]);

const STATIC_BLOCKERS: readonly Readonly<{ code: string; sql: string; params: (source: string, destination: string) => unknown[] }>[] = [
  { code: "lifecycle_review", sql: "SELECT id FROM partner_account_lifecycle_reviews WHERE user_id IN (?, ?) AND state = 'pending' ORDER BY id FOR UPDATE", params: (s, d) => [s, d] },
  { code: "email_change_review", sql: "SELECT id FROM partner_email_change_requests WHERE user_id IN (?, ?) AND state IN ('pending_old_approval', 'pending_new_verification') ORDER BY id FOR UPDATE", params: (s, d) => [s, d] },
  { code: "pending_invitation", sql: "SELECT invitation.id FROM partner_invitations invitation WHERE invitation.accepted_at IS NULL AND invitation.revoked_at IS NULL AND invitation.expires_at::TIMESTAMPTZ > CURRENT_TIMESTAMP AND invitation.intended_recipient_hash IN (SELECT identity.recipient_hash FROM partner_identities identity WHERE identity.user_id IN (?, ?)) ORDER BY invitation.id FOR UPDATE", params: (s, d) => [s, d] },
  { code: "pending_enrollment", sql: "SELECT id FROM partner_restricted_enrollment_sessions WHERE user_id IN (?, ?) AND consumed_at IS NULL AND expires_at > CURRENT_TIMESTAMP ORDER BY id FOR UPDATE", params: (s, d) => [s, d] },
  { code: "pending_worship_enrollment", sql: "SELECT id FROM worship_enrollment_sessions WHERE user_id IN (?, ?) AND consumed_at IS NULL AND expires_at > CURRENT_TIMESTAMP ORDER BY id FOR UPDATE", params: (s, d) => [s, d] },
  { code: "open_recovery", sql: "SELECT id FROM partner_recovery_tokens WHERE target_user_id IN (?, ?) AND consumed_at IS NULL AND revoked_at IS NULL AND expires_at > CURRENT_TIMESTAMP ORDER BY id FOR UPDATE", params: (s, d) => [s, d] },
  { code: "live_outbox", sql: "SELECT id FROM partner_outbox WHERE user_id IN (?, ?) AND state IN ('queued', 'claimed', 'sending', 'retry_wait') ORDER BY id FOR UPDATE", params: (s, d) => [s, d] },
  { code: "open_rooms_workflow", sql: "SELECT id FROM rooms_access_requests WHERE requester_user_id IN (?, ?) AND status NOT IN ('declined', 'cancelled') ORDER BY id FOR UPDATE", params: (s, d) => [s, d] },
  { code: "open_location_request", sql: "SELECT id FROM partner_location_requests WHERE requested_by_user_id IN (?, ?) AND status = 'pending' ORDER BY id FOR UPDATE", params: (s, d) => [s, d] },
  { code: "open_join_link", sql: "SELECT id FROM partner_group_join_links WHERE created_by_user_id IN (?, ?) AND revoked_at IS NULL ORDER BY id FOR UPDATE", params: (s, d) => [s, d] },
  { code: "open_join_application", sql: "SELECT application.id FROM partner_group_join_applications application JOIN partner_group_join_links link ON link.id = application.join_link_id WHERE link.created_by_user_id IN (?, ?) AND application.status IN ('pending', 'reviewing') ORDER BY application.id FOR UPDATE", params: (s, d) => [s, d] },
  { code: "rooms_offer", sql: "SELECT id FROM rooms_override_replacement_offers WHERE displaced_user_id IN (?, ?) AND state NOT IN ('expired', 'declined', 'cancelled', 'accepted') ORDER BY id FOR UPDATE", params: (s, d) => [s, d] },
  { code: "rooms_appeal", sql: "SELECT id FROM rooms_override_appeals WHERE appellant_user_id IN (?, ?) AND status = 'pending' ORDER BY id FOR UPDATE", params: (s, d) => [s, d] },
  { code: "rooms_hold", sql: "SELECT id FROM rooms_restoration_holds WHERE displaced_user_id IN (?, ?) AND state IN ('open', 'claimed') ORDER BY id FOR UPDATE", params: (s, d) => [s, d] },
  { code: "rooms_override", sql: "SELECT id FROM rooms_override_requests WHERE requester_user_id IN (?, ?) AND status IN ('pending', 'awaiting_owner', 'approved') ORDER BY id FOR UPDATE", params: (s, d) => [s, d] },
  { code: "rooms_suspension", sql: "SELECT id FROM rooms_override_suspensions WHERE user_id IN (?, ?) AND lifted_at IS NULL AND expired_at IS NULL AND starts_at <= CURRENT_TIMESTAMP AND ends_at > CURRENT_TIMESTAMP ORDER BY id FOR UPDATE", params: (s, d) => [s, d] },
  { code: "undelivered_reminder", sql: "SELECT id FROM rooms_reservation_reminders WHERE user_id IN (?, ?) AND enabled = TRUE AND notified_at IS NULL ORDER BY id FOR UPDATE", params: (s, d) => [s, d] },
  { code: "live_reminder_job", sql: "SELECT id FROM partner_reminder_jobs WHERE user_id IN (?, ?) AND status IN ('queued', 'processing') ORDER BY id FOR UPDATE", params: (s, d) => [s, d] },
  { code: "unread_partner_notification", sql: "SELECT id FROM partner_notifications WHERE recipient_user_id IN (?, ?) AND read_at IS NULL ORDER BY id FOR UPDATE", params: (s, d) => [s, d] },
  { code: "pending_worship_notification", sql: "SELECT id FROM worship_notifications WHERE recipient_user_id IN (?, ?) AND push_state IN ('queued', 'sending') ORDER BY id FOR UPDATE", params: (s, d) => [s, d] },
  { code: "open_support_request", sql: "SELECT id FROM partner_support_requests WHERE requester_user_id IN (?, ?) AND status IN ('new', 'in_progress') ORDER BY id FOR UPDATE", params: (s, d) => [s, d] },
  { code: "sheet_workflow", sql: "SELECT id FROM worship_change_requests WHERE requested_by_user_id IN (?, ?) AND workflow_state IN ('pending', 'claimed', 'replacement_prepared') ORDER BY id FOR UPDATE", params: (s, d) => [s, d] },
];

async function profiles(tx: PassedTransactionContext, source: string, destination: string): Promise<{ source: Row; destination: Row }> {
  const rows = new Map<string, Row>();
  // The authority lock sequence already holds both user locks. Profile rows
  // still follow the same ascending-ID order so a second transfer cannot
  // deadlock while resolving the pair.
  for (const userId of [source, destination].sort()) {
    const row = await tx.get<Row>("SELECT id, active, lifecycle_state, lifecycle_version, account_revision, auth_generation, transfer_in_progress, deleted_at, auth_locked_at FROM partner_profiles WHERE id = ? FOR UPDATE", [userId]);
    if (row) rows.set(userId, row);
  }
  const sourceRow = rows.get(source);
  const destinationRow = rows.get(destination);
  if (!sourceRow || !destinationRow) throw new PartnerError("not_found", "The account was not found.", 404);
  return { source: sourceRow, destination: destinationRow };
}

async function destinationHasCredential(tx: PassedTransactionContext, destination: string): Promise<boolean> {
  const row = await tx.get<Row>("SELECT EXISTS (SELECT 1 FROM partner_password_credentials WHERE user_id = ? UNION ALL SELECT 1 FROM partner_pin_credentials WHERE user_id = ? UNION ALL SELECT 1 FROM partner_webauthn_credentials WHERE user_id = ? AND revoked_at IS NULL) AS usable", [destination, destination, destination]);
  return boolValue(row?.usable);
}

/**
 * Authenticating administrators other than `excludeUserId`, using the same
 * definition as partner_internal.assert_app_admin_quorum. The credential table
 * constrains the stored key material to the sizes that function re-checks, so
 * presence plus algorithm is the same predicate and no credential column is
 * read here.
 */
async function countOtherAuthenticatingAdministrators(tx: PassedTransactionContext, excludeUserId: string): Promise<number> {
  const row = await tx.get<Row>("SELECT COUNT(DISTINCT profile.id) AS count FROM partner_global_role_appointments appointment JOIN partner_profiles profile ON profile.id = appointment.user_id JOIN partner_password_credentials credential ON credential.user_id = profile.id AND credential.algorithm = 'scrypt-v1' WHERE appointment.role = 'app_admin' AND appointment.started_at <= CURRENT_TIMESTAMP AND appointment.ended_at IS NULL AND profile.id <> ? AND profile.active = 1 AND profile.lifecycle_state = 'operational' AND profile.deleted_at IS NULL AND profile.auth_locked_at IS NULL", [excludeUserId]);
  return numberValue(row?.count);
}

/**
 * Only an unanchored accommodation ever moves, so reversal restores the subject
 * alone and never re-derives an anchor. If the row acquired a roster anchor
 * after apply, putting the subject back would break
 * trg_worship_validate_accommodation_scope, so that is refused by name before
 * any write. accommodationAnchorDrift reports the same condition in preview.
 */
async function restoreAccommodationToSource(tx: PassedTransactionContext, source: string, rowId: string): Promise<void> {
  const row = await tx.get<Row>("SELECT id, department_id, roster_entry_id FROM worship_accommodations WHERE id = ? FOR UPDATE", [rowId]);
  if (!row) throw new PartnerError("stale_reversal", "The reversed accommodation is missing.", 409);
  if (!(await accommodationAnchorHoldsForSource(tx, row, source))) {
    throw new PartnerError("stale_reversal", "The accommodation roster anchor changed. Create a new preview.", 409);
  }
  requiredRun(await tx.run("UPDATE worship_accommodations SET subject_user_id = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?", [source, rowId]));
}

/** The anchor a reversal would leave behind must already belong to the source. */
async function accommodationAnchorHoldsForSource(tx: PassedTransactionContext, row: Row, source: string): Promise<boolean> {
  const entryId = row.roster_entry_id === null || row.roster_entry_id === undefined ? null : String(row.roster_entry_id);
  if (entryId === null) return true;
  const entry = await tx.get<Row>("SELECT id FROM worship_roster_entries WHERE id = ? AND user_id = ? AND department_id IS NOT DISTINCT FROM ? LIMIT 1", [entryId, source, row.department_id ?? null]);
  return entry !== undefined;
}

/** Preview-visible drift for a moved accommodation that gained a roster anchor. */
async function accommodationAnchorDrift(tx: PassedTransactionContext, transferIdValue: string, source: string): Promise<string[]> {
  const items = await tx.all<Row>("SELECT row_id, action FROM partner_internal.account_transfer_journal WHERE transfer_id = ? AND phase = 'apply' AND table_name = 'worship_accommodations' ORDER BY ordinal", [transferIdValue]);
  for (const item of items) {
    if (String(item.action) !== "move") continue;
    const row = await tx.get<Row>("SELECT id, department_id, roster_entry_id FROM worship_accommodations WHERE id = ?", [String(item.row_id)]);
    if (!row || !(await accommodationAnchorHoldsForSource(tx, row, source))) return ["accommodation_anchor_drift"];
  }
  return [];
}

/**
 * partner_validate_global_role_appointment refuses an assistant_overseer whose
 * supervising appointment is missing, is not an overseer, or has ended. Predict
 * that instead of letting the raw exception surface out of a reversal replay.
 */
async function assistantOverseerPrerequisiteHolds(tx: PassedTransactionContext, ended: Row): Promise<boolean> {
  if (String(ended.role ?? "") !== "assistant_overseer") return true;
  const supervisorId = ended.supervising_overseer_appointment_id;
  if (supervisorId === null || supervisorId === undefined) return false;
  const supervisor = await tx.get<Row>("SELECT id FROM partner_global_role_appointments WHERE id = ? AND role = 'overseer' AND ended_at IS NULL LIMIT 1", [String(supervisorId)]);
  return supervisor !== undefined;
}

/**
 * Every journalled global-role restore this reversal would replay, checked for
 * the assistant-overseer prerequisite before any write happens.
 */
async function reversalRolePrerequisiteBlockers(tx: PassedTransactionContext, transferIdValue: string, source: string): Promise<string[]> {
  const items = await tx.all<Row>("SELECT row_id FROM partner_internal.account_transfer_journal WHERE transfer_id = ? AND phase = 'apply' AND table_name = 'partner_global_role_appointments' ORDER BY ordinal", [transferIdValue]);
  for (const item of items) {
    const ended = await tx.get<Row>("SELECT role, supervising_overseer_appointment_id FROM partner_global_role_appointments WHERE id = ? AND user_id = ?", [String(item.row_id), source]);
    if (ended && !(await assistantOverseerPrerequisiteHolds(tx, ended))) return ["reversal_role_prerequisite_missing"];
  }
  return [];
}

/**
 * The capable-administrator count exactly as partner_internal.assert_app_admin_quorum
 * computes it at the moment `subjectUserId`'s app_admin appointment is ended:
 * every operational, active, unlocked, undeleted app_admin holding a scrypt-v1
 * password credential, INCLUDING the subject itself when the subject meets
 * those same conditions. The subject is not assumed to count, because
 * destinationHasCredential also accepts a PIN or a passkey and neither one
 * makes an account an authenticating administrator. The database raises when
 * this count is 1 or less, so the service blocks on the same threshold.
 */
async function capableAdministratorCount(tx: PassedTransactionContext, subjectUserId: string): Promise<number> {
  const subject = await tx.get<Row>("SELECT 1 AS capable FROM partner_global_role_appointments appointment JOIN partner_profiles profile ON profile.id = appointment.user_id JOIN partner_password_credentials credential ON credential.user_id = profile.id AND credential.algorithm = 'scrypt-v1' WHERE appointment.role = 'app_admin' AND appointment.started_at <= CURRENT_TIMESTAMP AND appointment.ended_at IS NULL AND profile.id = ? AND profile.active = 1 AND profile.lifecycle_state = 'operational' AND profile.deleted_at IS NULL AND profile.auth_locked_at IS NULL LIMIT 1", [subjectUserId]);
  return (await countOtherAuthenticatingAdministrators(tx, subjectUserId)) + (subject ? 1 : 0);
}

/**
 * Reversal replays the journal and ends the destination child appointments it
 * created. Mirror the last-administrator rule for an app_admin child so preview
 * and the database agree instead of failing inside the replay.
 *
 * A consequence recorded deliberately: reversing an administrator transfer in
 * which the source and the destination were the only two administrators is
 * blocked, because the source is deactivated during the replay and a
 * deactivated profile is not a capable administrator. Restore that pair by
 * appointing another authenticating administrator first.
 */
async function reversalQuorumBlockers(tx: PassedTransactionContext, transferIdValue: string, destination: string): Promise<string[]> {
  const items = await tx.all<Row>("SELECT row_id, action FROM partner_internal.account_transfer_journal WHERE transfer_id = ? AND phase = 'apply' AND table_name = 'partner_global_role_appointments' ORDER BY ordinal", [transferIdValue]);
  for (const item of items) {
    if (!["move", "end"].includes(String(item.action))) continue;
    const child = await tx.get<Row>("SELECT id FROM partner_global_role_appointments WHERE id = ? AND user_id = ? AND role = 'app_admin' AND ended_at IS NULL LIMIT 1", [transferChildId("gro", transferIdValue, String(item.row_id)), destination]);
    if (!child) continue;
    if (await capableAdministratorCount(tx, destination) <= 1) return ["last_app_admin"];
  }
  return [];
}

async function discoverBlockers(tx: PassedTransactionContext, actorUserId: string, source: string, destination: string, profile: { source: Row; destination: Row }): Promise<string[]> {
  const blockers: string[] = [];
  // Every refusal has to be visible in preview. An administrator acting on its
  // own account cannot complete a transfer: apply advances the destination
  // authority revision and revokes the source sessions, either of which
  // invalidates that actor before the source tombstone runs.
  if (actorUserId === source) blockers.push("actor_source_forbidden");
  if (actorUserId === destination) blockers.push("actor_destination_forbidden");
  if (profile.source.active !== 1 || profile.source.lifecycle_state !== "operational" || profile.source.deleted_at !== null || profile.source.auth_locked_at !== null || boolValue(profile.source.transfer_in_progress)) blockers.push("source_not_operational");
  if (profile.destination.active !== 1 || profile.destination.lifecycle_state !== "operational" || profile.destination.deleted_at !== null || profile.destination.auth_locked_at !== null || boolValue(profile.destination.transfer_in_progress)) blockers.push("destination_not_operational");
  if (!(await destinationHasCredential(tx, destination))) blockers.push("destination_credential_required");
  const sourceAdmin = await tx.get<Row>("SELECT 1 AS present FROM partner_global_role_appointments WHERE user_id = ? AND role = 'app_admin' AND started_at <= CURRENT_TIMESTAMP AND ended_at IS NULL LIMIT 1", [source]);
  if (sourceAdmin) {
    // Apply ends the source app_admin appointment, so the subject of the
    // canonical quorum is the source. Count exactly what that quorum counts,
    // the subject included, and refuse on the same threshold so the refusal
    // appears in preview instead of raising inside apply.
    if (await capableAdministratorCount(tx, source) <= 1) blockers.push("last_app_admin");
  }
  for (const blocker of STATIC_BLOCKERS) {
    const rows = await tx.all<Row>(blocker.sql, blocker.params(source, destination));
    if (rows.length > 0) blockers.push(blocker.code);
  }
  const rooms = await tx.all<Row>("SELECT id, status, ended_early_at, cancelled_at, decided_at FROM rooms_reservations WHERE owner_user_id IN (?, ?) AND (status = 'pending_legacy' OR (status = 'confirmed' AND ends_at > CURRENT_TIMESTAMP AND ended_early_at IS NULL AND cancelled_at IS NULL AND decided_at IS NULL)) ORDER BY id FOR UPDATE", [source, destination]);
  if (rooms.length > 0) blockers.push("rooms_reservation");
  const grants = await tx.all<Row>("SELECT id, module, user_id FROM partner_module_grants WHERE user_id IN (?, ?) AND ended_at IS NULL ORDER BY user_id, id FOR UPDATE", [source, destination]);
  const denials = await tx.all<Row>("SELECT id, module, user_id FROM partner_module_denials WHERE user_id IN (?, ?) AND ended_at IS NULL ORDER BY user_id, id FOR UPDATE", [source, destination]);
  if (denials.length > 0) blockers.push("active_module_denial");
  const grantModules = new Set(grants.map((grant) => String(grant.module ?? "")));
  if (denials.some((denial) => grantModules.has(String(denial.module ?? "")))) blockers.push("grant_denial_conflict");
  const ministry = await tx.all<Row>("SELECT id FROM partner_ministry_contacts WHERE owner_user_id IN (?, ?) AND archived_at IS NULL ORDER BY id FOR UPDATE", [source, destination]);
  if (ministry.length > 0) blockers.push("preaching_ministry_ownership");
  const partnerFeeds = await tx.all<Row>("SELECT id FROM partner_calendar_feeds WHERE user_id = ? AND revoked_at IS NULL ORDER BY id FOR UPDATE", [source]);
  if (partnerFeeds.length > 0) blockers.push("active_source_partner_calendar_feed");
  const worshipFeeds = await tx.all<Row>("SELECT id FROM worship_calendar_feeds WHERE user_id = ? AND revoked_at IS NULL ORDER BY id FOR UPDATE", [source]);
  if (worshipFeeds.length > 0) blockers.push("active_source_worship_calendar_feed");
  return [...new Set(blockers)].sort();
}

async function revokeSourceSecurityMaterial(tx: PassedTransactionContext, source: string, actorUserId: string): Promise<void> {
  // The source remains a historical account. Authentication material is never
  // rebound to the destination, and no secret column is selected or copied.
  requiredRun(await tx.run("UPDATE partner_sessions SET revoked_at = COALESCE(revoked_at, CURRENT_TIMESTAMP::TEXT), revocation_reason_code = COALESCE(revocation_reason_code, 'security_response') WHERE user_id = ? AND revoked_at IS NULL", [source]));
  requiredRun(await tx.run("UPDATE partner_email_auth_tokens SET invalidated_at = COALESCE(invalidated_at, CURRENT_TIMESTAMP) WHERE user_id = ? AND consumed_at IS NULL AND invalidated_at IS NULL", [source]));
  requiredRun(await tx.run("UPDATE partner_webauthn_credentials SET revoked_at = COALESCE(revoked_at, CURRENT_TIMESTAMP), revoked_by_user_id = COALESCE(revoked_by_user_id, ?), revocation_reason = COALESCE(revocation_reason, 'Account transfer source frozen') WHERE user_id = ? AND revoked_at IS NULL", [actorUserId, source]));
  requiredRun(await tx.run("UPDATE partner_webauthn_challenges SET consumed_at = COALESCE(consumed_at, CURRENT_TIMESTAMP) WHERE user_id = ? AND consumed_at IS NULL", [source]));
  requiredRun(await tx.run("UPDATE partner_recovery_tokens SET revoked_at = COALESCE(revoked_at, CURRENT_TIMESTAMP), revoked_by_user_id = COALESCE(revoked_by_user_id, ?), revocation_reason = COALESCE(revocation_reason, 'Account transfer source frozen') WHERE target_user_id = ? AND consumed_at IS NULL AND revoked_at IS NULL", [actorUserId, source]));
  requiredRun(await tx.run("UPDATE partner_restricted_enrollment_sessions SET consumed_at = COALESCE(consumed_at, CURRENT_TIMESTAMP) WHERE user_id = ? AND consumed_at IS NULL", [source]));
  requiredRun(await tx.run("UPDATE partner_invitations SET revoked_at = COALESCE(revoked_at, CURRENT_TIMESTAMP::TEXT), revoked_by_user_id = COALESCE(revoked_by_user_id, ?) WHERE inviter_user_id = ? AND accepted_at IS NULL AND revoked_at IS NULL", [actorUserId, source]));
  requiredRun(await tx.run("UPDATE partner_invitations SET revoked_at = COALESCE(revoked_at, CURRENT_TIMESTAMP::TEXT), revoked_by_user_id = COALESCE(revoked_by_user_id, ?) WHERE accepted_at IS NULL AND revoked_at IS NULL AND intended_recipient_hash IN (SELECT identity.recipient_hash FROM partner_identities identity WHERE identity.user_id = ?)", [actorUserId, source]));
  requiredRun(await tx.run("UPDATE worship_invitations SET revoked_at = COALESCE(revoked_at, CURRENT_TIMESTAMP), revoked_by_user_id = COALESCE(revoked_by_user_id, ?) WHERE inviter_user_id = ? AND accepted_at IS NULL AND revoked_at IS NULL", [actorUserId, source]));
  requiredRun(await tx.run("UPDATE partner_calendar_feeds SET revoked_at = COALESCE(revoked_at, CURRENT_TIMESTAMP) WHERE user_id = ? AND revoked_at IS NULL", [source]));
  requiredRun(await tx.run("UPDATE worship_calendar_feeds SET revoked_at = COALESCE(revoked_at, CURRENT_TIMESTAMP) WHERE user_id = ? AND revoked_at IS NULL", [source]));
  requiredRun(await tx.run("UPDATE worship_push_subscriptions SET revoked_at = COALESCE(revoked_at, CURRENT_TIMESTAMP) WHERE user_id = ? AND revoked_at IS NULL", [source]));
}

async function tombstoneSourceProfile(
  tx: PassedTransactionContext,
  actor: PartnerActor,
  transferIdValue: string,
  source: Row,
  authority: CanonicalAuthorityLockOptions,
): Promise<void> {
  const sourceUserId = String(source.id);
  const sourceRevision = numberValue(source.account_revision);
  const reviewId = newId("alr");
  const lifecycleReason = "Account transfer source deactivation";
  const deletionReview = await transitionProfileAtomically(tx, {
    userId: sourceUserId,
    fromState: "operational",
    toState: "deletion_review",
    expectedLifecycleVersion: numberValue(source.lifecycle_version, 1),
    expectedAccountRevision: sourceRevision,
    expectedAuthGeneration: numberValue(source.auth_generation, 1),
    active: false,
    actorUserId: actor.user.id,
    sessionId: actor.sessionId,
    eventType: "deletion_review_started",
    reasonCode: "deletion_review",
    reason: lifecycleReason,
    canonicalAuthority: authority,
  });
  // The canonical guard approves a deactivation only against the revision the
  // deletion review recorded immediately before this transition. An earlier
  // authority effect in the same transaction (ending a source app_admin
  // appointment, for instance) already consumed that transaction's single
  // account bump, so anchor the review on the observed post-transition
  // revision rather than on the pre-transition read.
  const reviewAnchor = numberValue(deletionReview.account_revision, sourceRevision) - 1;
  if (reviewAnchor < 1) throw new PartnerError("transfer_blocked", "The source account revision is too low to anchor a deletion review.", 409);
  await tx.run(
    "INSERT INTO partner_account_lifecycle_reviews (id, user_id, requested_by_user_id, state, reason, expected_account_revision) VALUES (?, ?, ?, 'pending', ?, ?)",
    [reviewId, sourceUserId, actor.user.id, lifecycleReason, reviewAnchor],
  );
  requiredRun(await tx.run(
    "UPDATE partner_account_lifecycle_reviews SET state = 'approved', decided_at = CURRENT_TIMESTAMP, decided_by_user_id = ?, decision_reason = ? WHERE id = ? AND user_id = ? AND state = 'pending'",
    [actor.user.id, lifecycleReason, reviewId, sourceUserId],
  ));
  const deactivated = await transitionProfileAtomically(tx, {
    userId: sourceUserId,
    fromState: "deletion_review",
    toState: "deactivated",
    expectedLifecycleVersion: numberValue(deletionReview.lifecycle_version),
    expectedAccountRevision: numberValue(deletionReview.account_revision),
    expectedAuthGeneration: numberValue(deletionReview.auth_generation),
    active: false,
    actorUserId: actor.user.id,
    sessionId: actor.sessionId,
    eventType: "deletion_review_approved",
    reasonCode: "account_deactivated",
    reason: lifecycleReason,
    canonicalAuthority: authority,
  });
  await tx.run(
    "INSERT INTO partner_deletion_tombstones (id, resource_type, resource_id, tombstone_label, deleted_by_user_id, impact_json) VALUES (?, 'member', ?, ?, ?, ?)",
    [newId("tmb"), sourceUserId, "Account transfer source tombstone", actor.user.id, JSON.stringify({ transferId: transferIdValue, lifecycleState: deactivated.lifecycle_state })],
  );
}

async function insertTransferAudit(tx: PassedTransactionContext, actorUserId: string, transferIdValue: string, action: string, before: unknown, after: unknown): Promise<void> {
  await tx.run("INSERT INTO partner_audit_events (id, actor_user_id, action, resource_type, resource_id, before_json, after_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)", [newId("aud"), actorUserId, action, "account_transfer", transferIdValue, JSON.stringify(before), JSON.stringify(after)]);
}

type TransferItemAction = "move" | "merge" | "end" | "manual_review";

type DestinationAnchor = Readonly<{ rowId: string; ageGroupId: string; groupId: string; unitId: string }> | null;
type DestinationAnchors = Readonly<{ membership: DestinationAnchor; placement: DestinationAnchor; worshipRosterEntries: ReadonlyMap<string, string> }>;

function anchorOf(row: Row | undefined): DestinationAnchor {
  return row
    ? { rowId: String(row.id ?? ""), ageGroupId: String(row.age_group_id ?? ""), groupId: String(row.group_id ?? ""), unitId: String(row.unit_id ?? "") }
    : null;
}

/**
 * The active roster placement and membership the destination holds once this
 * transfer settles: its own row when it already has an equivalent one,
 * otherwise the source row that moves across. Both unique indexes are keyed on
 * the account alone, so exactly one of the two rows can survive, and a
 * recreated leader or scoped appointment must be anchored to that survivor.
 */
async function destinationAnchors(tx: PassedTransactionContext, source: string, destination: string): Promise<DestinationAnchors> {
  const placementSql = "SELECT id, age_group_id, group_id, unit_id FROM partner_roster_placements WHERE user_id = ? AND ended_at IS NULL ORDER BY id LIMIT 1";
  const membershipSql = "SELECT id, age_group_id, group_id, unit_id FROM partner_memberships WHERE user_id = ? AND active = 1 ORDER BY id LIMIT 1";
  const placement = anchorOf(await tx.get<Row>(placementSql, [destination]) ?? await tx.get<Row>(placementSql, [source]));
  const membership = anchorOf(await tx.get<Row>(membershipSql, [destination]) ?? await tx.get<Row>(membershipSql, [source]));
  // Only a roster entry the destination ALREADY owns can anchor a moved
  // accommodation. Anchoring to the source's own entry would run the move while
  // that entry still belongs to the source, and
  // trg_worship_validate_accommodation_scope requires the subject and the
  // roster member to agree. An anchored accommodation with no destination entry
  // in its department is a manual-review collision instead.
  const entrySql = "SELECT id, department_id FROM worship_roster_entries WHERE user_id = ? AND active = TRUE AND archived_at IS NULL ORDER BY id";
  // Deterministic tie-break: the lowest id wins when a department holds more
  // than one active entry. Every anchor lookup in this module uses that rule.
  const worshipRosterEntries = new Map<string, string>();
  for (const row of await tx.all<Row>(entrySql, [destination])) {
    const departmentId = String(row.department_id ?? "");
    if (!worshipRosterEntries.has(departmentId)) worshipRosterEntries.set(departmentId, String(row.id ?? ""));
  }
  return { membership, placement, worshipRosterEntries };
}

function matchesAnchorScope(anchor: DestinationAnchor, row: Row): boolean {
  if (!anchor) return false;
  if (anchor.ageGroupId !== String(row.age_group_id ?? "") || anchor.groupId !== String(row.group_id ?? "")) return false;
  return String(row.role ?? "") !== "unit_leader" || anchor.unitId === String(row.unit_id ?? "");
}

function requireAnchor(anchor: DestinationAnchor): string {
  if (!anchor) throw new PartnerError("transfer_blocked", "The destination cannot carry that appointment scope.", 409);
  return anchor.rowId;
}

async function discoverItems(tx: PassedTransactionContext, source: string, destination: string): Promise<{ items: AccountTransferItemDto[]; snapshots: Array<{ item: AccountTransferItemDto; carrier: Carrier; row: Row; destinationRow?: Row; action: TransferItemAction }>; anchors: DestinationAnchors; blockers: string[] }> {
  const items: AccountTransferItemDto[] = [];
  const snapshots: Array<{ item: AccountTransferItemDto; carrier: Carrier; row: Row; destinationRow?: Row; action: TransferItemAction }> = [];
  const blockers: string[] = [];
  const byPair = new Map(ACCOUNT_TRANSFER_REVERSIBLE_TARGETS.map(([table, column]) => [`${table}.${column}`, true]));
  // A leader or scoped appointment may only be recreated for the destination
  // against the exact active membership or roster placement the destination
  // will hold after this transfer.
  const anchors = await destinationAnchors(tx, source, destination);
  let ordinal = 1;
  for (const carrier of CARRIERS) {
    if (!carrier.fixedAction && !byPair.has(`${carrier.table}.${carrier.column}`)) continue;
    const sourceRows = await tx.all<Row>(carrier.selectSource, [source]);
    const destinationRows = await tx.all<Row>(carrier.selectDestination, [destination]);
    const destinationByKey = new Map(destinationRows.map((row) => [collisionKey(carrier, row), row]));
    // Rows the destination already holds in an account-keyed uniqueness class.
    const destinationByUniquenessClass = new Map<string, Row>();
    for (const row of destinationRows) {
      const uniquenessClass = carrier.activeUniquenessClass?.(row) ?? null;
      if (uniquenessClass && !destinationByUniquenessClass.has(uniquenessClass)) destinationByUniquenessClass.set(uniquenessClass, row);
    }
    const sourceRowIds = new Set(sourceRows.map((row) => carrier.rowId(row)));
    const rowsToProcess = carrier.fixedAction === "manual_review" && carrier.table === "partner_module_denials"
      ? [...sourceRows, ...destinationRows.filter((row) => !sourceRowIds.has(carrier.rowId(row)))]
      : sourceRows;
    for (const row of rowsToProcess) {
      const rowId = carrier.rowId(row) || `${carrier.key}:${ordinal}`;
      // Only an already-active equivalent destination row wins. A destination
      // row that merely occupies the same account-keyed uniqueness class is a
      // collision that is neither a safe move nor a safe merge.
      const uniquenessClass = carrier.activeUniquenessClass?.(row) ?? null;
      const destinationRow = destinationByKey.get(collisionKey(carrier, row));
      const nonEquivalentClassCollision = !destinationRow
        && uniquenessClass !== null
        && destinationByUniquenessClass.get(uniquenessClass) !== undefined;
      const sourceValue = carrier.value(row);
      const destinationValue = destinationRow ? carrier.value(destinationRow) : null;
      const fillsEmptyProfile = carrier.table === "partner_profiles"
        && sourceValue !== null
        && sourceValue !== undefined
        && sourceValue !== ""
        && (destinationValue === null || destinationValue === undefined || destinationValue === "");
      const roleAction = roleChildPrefix(carrier.table) ? "end" : "move";
      // Recreating a scoped role for the destination is safe only when the
      // destination will hold the matching active roster placement. A source
      // placement that lost its own uniqueness class to the destination cannot
      // carry its scoped role across, so that role stops for manual review.
      // An accommodation anchored to a roster entry never moves. Moving it
      // would have to rewrite roster_entry_id as well, because
      // trg_worship_validate_accommodation_scope requires the subject and the
      // roster member to agree, and migration 045 cannot journal that second
      // column: the before-value guard forces column_name to equal the item's
      // column, and UNIQUE (transfer_id, item_key, column_name) allows only one
      // row per column. Without a journaled anchor a reversal could only guess,
      // so an anchored accommodation is a manual-review collision instead.
      const unsupportedAccommodationAnchor = carrier.table === "worship_accommodations"
        && !destinationRow
        && row.roster_entry_id !== null
        && row.roster_entry_id !== undefined;
      // Recreating an assistant_overseer for the destination needs a
      // destination supervisor appointment that this transfer cannot mint, and
      // ending the source overseer first is refused by its own guard. The
      // matrix stops a collision that is neither a safe move nor a safe merge.
      const unsupportedSupervisedRole = carrier.table === "partner_global_role_appointments"
        && String(row.role ?? "") === "assistant_overseer"
        && !destinationRow;
      const unsupportedRoleScope = !destinationRow && (
        (carrier.table === "partner_scoped_role_appointments" && !matchesAnchorScope(anchors.placement, row))
        || (carrier.table === "partner_leader_appointments" && !matchesAnchorScope(anchors.membership, row))
      );
      const action = carrier.fixedAction
        ?? (nonEquivalentClassCollision || unsupportedRoleScope || unsupportedAccommodationAnchor || unsupportedSupervisedRole
          ? "manual_review"
          : (destinationRow && !fillsEmptyProfile ? "merge" : roleAction));
      if (unsupportedRoleScope) blockers.push("unsupported_role_scope");
      if (unsupportedAccommodationAnchor) blockers.push("unsupported_accommodation_anchor");
      if (unsupportedSupervisedRole) blockers.push("unsupported_supervised_role");
      if (nonEquivalentClassCollision && carrier.nonEquivalentCollisionCode) blockers.push(carrier.nonEquivalentCollisionCode);
      const afterValue = action === "merge"
        ? destinationValue
        : (carrier.table === "partner_profiles" ? (fillsEmptyProfile ? sourceValue : destinationValue) : destination);
      const beforeDigest = action === "manual_review"
        ? null
        : digestText({ table: carrier.table, column: carrier.column, id: rowId, value: sourceValue });
      const afterDigest = action === "manual_review"
        ? null
        : digestText({ table: carrier.table, column: carrier.column, id: rowId, value: afterValue });
      const resourceId = opaqueResourceId(carrier.table, rowId);
      const item: AccountTransferItemDto = {
        ordinal,
        itemKey: `${carrier.key}:${resourceId}`.slice(0, 200),
        resourceKind: carrier.resourceKind,
        resourceId,
        action,
        collisionPolicy: action === "merge" ? "destination_wins" : action === "end" ? "end_and_recreate" : action === "manual_review" ? "manual_review_required" : "fill_destination",
        historyPolicy: "preserve_source_history",
        lockPolicy: "canonical_parent_before_child",
        freezePolicy: "source_frozen",
        reversalPolicy: "exact_digest_only",
        beforeDigest,
        afterDigest,
      };
      items.push(item);
      snapshots.push({ item, carrier, row, destinationRow, action });
      ordinal += 1;
    }
  }
  // A blocked preview still records the complete safe discovery set. The
  // inventory digest remains in the response and the blocker prevents apply.
  return { items, snapshots, anchors, blockers: [...new Set(blockers)].sort() };
}

async function reversalDriftCodes(tx: PassedTransactionContext, transferIdValue: string, destination: string): Promise<string[]> {
  const drift: string[] = [];
  const items = await tx.all<Row>("SELECT ordinal, item_key, table_name, row_id, column_name, action, before_digest, after_digest FROM partner_account_transfer_items WHERE transfer_id = ? ORDER BY ordinal", [transferIdValue]);
  const journal = await tx.all<Row>("SELECT ordinal, item_key, table_name, row_id, column_name, action, before_digest, after_digest FROM partner_internal.account_transfer_journal WHERE transfer_id = ? AND phase = 'apply' ORDER BY ordinal", [transferIdValue]);
  if (items.length === 0 || journal.length !== items.length) drift.push("journal_incomplete");
  const journalByKey = new Map(journal.map((row) => [String(row.item_key), row]));
  for (const item of items) {
    const key = String(item.item_key);
    const action = String(item.action);
    const requiresSnapshot = ["move", "merge", "end"].includes(action);
    const carrier = CARRIERS.find((candidate) => candidate.table === String(item.table_name) && candidate.column === String(item.column_name));
    const applied = journalByKey.get(key);
    const snapshot = requiresSnapshot
      ? await tx.get<Row>("SELECT value_digest FROM partner_internal.account_transfer_before_values WHERE transfer_id = ? AND item_key = ? AND value_version = 1 FOR SHARE", [transferIdValue, key])
      : undefined;
    if (!carrier || !applied || (requiresSnapshot && (!snapshot || bytes(snapshot.value_digest) !== bytes(item.before_digest))) || Number(applied.ordinal) !== Number(item.ordinal) || String(applied.action) !== action || String(applied.table_name) !== String(item.table_name) || String(applied.row_id) !== String(item.row_id) || String(applied.column_name) !== String(item.column_name) || bytes(applied.before_digest) !== bytes(item.before_digest) || bytes(applied.after_digest) !== bytes(item.after_digest)) {
      drift.push("unknown_carrier");
      continue;
    }
    const rows = await tx.all<Row>(carrier.selectDestination, [destination]);
    if (action === "reissue") {
      drift.push("secret_action_not_reversible");
      continue;
    }
    const childPrefix = roleChildPrefix(carrier.table);
    const expectedRowId = childPrefix && ["move", "end"].includes(action)
      ? transferChildId(childPrefix, transferIdValue, String(item.row_id))
      : String(item.row_id);
    const current = action === "merge"
      ? rows.find((row) => digestText({ table: carrier.table, column: carrier.column, id: String(item.row_id), value: carrier.value(row) }) === bytes(applied.after_digest ?? item.after_digest))
      : carrier.table === "partner_profiles"
        ? rows.find((row) => carrier.rowId(row) === destination)
        : rows.find((row) => carrier.rowId(row) === expectedRowId);
    if (!current) {
      drift.push("row_drift");
      continue;
    }
    const currentDigest = digestText({ table: carrier.table, column: carrier.column, id: String(item.row_id), value: carrier.value(current) });
    const expectedDigest = bytes(applied.after_digest ?? item.after_digest);
    if (!expectedDigest || currentDigest !== expectedDigest) drift.push("row_digest_drift");
  }
  const transfer = await tx.get<Row>("SELECT source_user_id, destination_user_id FROM partner_account_transfers WHERE id = ? FOR SHARE", [transferIdValue]);
  const redirect = await tx.get<Row>("SELECT id, source_user_id, destination_user_id, source_account_revision, destination_account_revision, event_digest FROM partner_account_transfer_redirects WHERE transfer_id = ? AND event_type = 'created' AND event_sequence = 1 FOR SHARE", [transferIdValue]);
  if (!redirect) drift.push("redirect_missing");
  else if (!transfer || String(redirect.source_user_id) !== String(transfer.source_user_id) || String(redirect.destination_user_id) !== String(transfer.destination_user_id) || String(redirect.destination_user_id) !== destination || bytes(redirect.event_digest) !== bufferDigest({ id: transferIdValue, source: String(transfer.source_user_id), destination: String(transfer.destination_user_id) }).toString("hex")) drift.push("redirect_drift");
  return [...new Set(drift)].sort();
}

async function insertPreviewRows(tx: PassedTransactionContext, actor: PartnerActor, source: string, destination: string, transferIdValue: string, reasonValue: string, fingerprint: Buffer, profile: { source: Row; destination: Row }, transferRevision: number, records: readonly { item: AccountTransferItemDto; carrier: Carrier; row: Row }[]): Promise<void> {
  const items = records.map((record) => record.item);
  await tx.run("INSERT INTO partner_account_transfers (id, source_user_id, destination_user_id, actor_user_id, reason, request_fingerprint_hash, preview_revision, preview_digest, source_account_revision, destination_account_revision, source_lifecycle_version, destination_lifecycle_version, source_auth_generation, destination_auth_generation, state) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'previewed')", [transferIdValue, source, destination, actor.user.id, reasonValue, fingerprint, transferRevision, bufferDigest(items), numberValue(profile.source.account_revision), numberValue(profile.destination.account_revision), numberValue(profile.source.lifecycle_version, 1), numberValue(profile.destination.lifecycle_version, 1), numberValue(profile.source.auth_generation, 1), numberValue(profile.destination.auth_generation, 1)]);
  await tx.run("INSERT INTO partner_internal.account_transfer_contexts (transaction_id, transfer_id, source_user_id, destination_user_id, actor_user_id, phase, locked_source_account_revision, locked_destination_account_revision) VALUES (partner_internal.transfer_transaction_id(), ?, ?, ?, ?, 'preview', ?, ?)", [transferIdValue, source, destination, actor.user.id, numberValue(profile.source.account_revision), numberValue(profile.destination.account_revision)]);
  for (const record of records) {
    const item = record.item;
    const rowId = record.carrier.rowId(record.row);
    await tx.run("INSERT INTO partner_account_transfer_items (transfer_id, ordinal, item_key, resource_kind, resource_id, table_name, row_id, column_name, action, preview_revision, collision_policy, history_policy, lock_policy, freeze_policy, reversal_policy, before_digest, after_digest) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)", [transferIdValue, item.ordinal, item.itemKey, item.resourceKind, item.resourceId, record.carrier.table, rowId, record.carrier.column, item.action, transferRevision, item.collisionPolicy, item.historyPolicy, item.lockPolicy, item.freezePolicy, item.reversalPolicy, item.beforeDigest ? Buffer.from(item.beforeDigest, "hex") : null, item.afterDigest ? Buffer.from(item.afterDigest, "hex") : null]);
  }
}

function stringArray(value: unknown): string[] {
  if (Array.isArray(value)) return value.map((entry) => String(entry).trim()).filter(Boolean).sort();
  if (typeof value !== "string" || value.trim() === "") return [];
  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed) ? parsed.map((entry) => String(entry).trim()).filter(Boolean).sort() : [];
  } catch {
    return [];
  }
}

async function discoverTransferLockSet(tx: PassedTransactionContext, actorUserId: string, source: string, destination: string): Promise<TransferLockPlan> {
  const leadershipScopeKeys: string[] = [];
  const leaderRows = await tx.all<Row>("SELECT role, group_id, unit_id FROM partner_leader_appointments WHERE user_id IN (?, ?) AND ended_at IS NULL ORDER BY id", [source, destination]);
  const scopedRows = await tx.all<Row>("SELECT role, group_id, unit_id FROM partner_scoped_role_appointments WHERE user_id IN (?, ?) AND ended_at IS NULL ORDER BY id", [source, destination]);
  for (const row of [...leaderRows, ...scopedRows]) {
    const role = String(row.role ?? "");
    const groupId = String(row.group_id ?? "").trim();
    const unitId = String(row.unit_id ?? "").trim();
    if (role === "group_leader" && groupId) leadershipScopeKeys.push(`partner-leadership-scope:group_leader:${groupId}`);
    if (role === "unit_leader" && unitId) leadershipScopeKeys.push(`partner-leadership-scope:unit_leader:${unitId}`);
  }
  const transitionAuthority = await tx.get<Row>(
    "SELECT * FROM partner_internal.discover_transition_authority(?, ?)",
    [source, actorUserId],
  );
  const transitionUserIds = stringArray(transitionAuthority?.user_ids);
  const transitionDomainKeys = stringArray(transitionAuthority?.domain_keys);
  const transitionLeadershipScopeKeys = stringArray(transitionAuthority?.leadership_scope_keys);
  const transitionPartnerInvitationIds = stringArray(transitionAuthority?.partner_invitation_ids);
  const transitionWorshipInvitationIds = stringArray(transitionAuthority?.worship_invitation_ids);
  const witnessUserIds = [...new Set([...(transitionUserIds.length > 0 ? transitionUserIds : [actorUserId, source]), actorUserId, source])].sort();
  return {
    userIds: [...new Set([...witnessUserIds, destination])].sort(),
    leadershipScopeKeys: [...new Set([...leadershipScopeKeys, ...transitionLeadershipScopeKeys])].sort(),
    domainAdvisoryKeys: transitionDomainKeys,
    partnerInvitationIds: transitionPartnerInvitationIds,
    worshipInvitationIds: transitionWorshipInvitationIds,
    transitionWitness: {
      targetUserId: source,
      actorUserId,
      userIds: witnessUserIds,
      domainAdvisoryKeys: transitionDomainKeys,
      leadershipScopeKeys: transitionLeadershipScopeKeys,
      partnerInvitationIds: transitionPartnerInvitationIds,
      worshipInvitationIds: transitionWorshipInvitationIds,
    },
  };
}

function previewBody(transferIdValue: string, transferRevision: number, state: "previewed" | "blocked", blockers: readonly string[], items: readonly AccountTransferItemDto[]): AccountTransferPreviewDto {
  return { transferId: transferIdValue, transferRevision, state, canApply: state === "previewed" && blockers.length === 0, blockers, itemCount: items.length, items, inventoryDigest: ACCOUNT_TRANSFER_INVENTORY_DIGEST };
}

type TransferLockPlan = Readonly<{
  userIds: readonly string[];
  leadershipScopeKeys?: readonly string[];
  domainAdvisoryKeys?: readonly string[];
  partnerInvitationIds?: readonly string[];
  worshipInvitationIds?: readonly string[];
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

type TransferLockResolver = (tx: PassedTransactionContext) => Promise<TransferLockPlan | readonly string[]>;

async function runIdempotent<T>(actor: PartnerActor, userIds: readonly string[] | TransferLockResolver, key: string, operation: string, fingerprint: unknown, work: (tx: PassedTransactionContext, reservation: Extract<MutationReservation, { kind: "execute" }>, authority: CanonicalAuthorityLockOptions) => Promise<{ body: T; status: number }>): Promise<AccountTransferMutationResult> {
  const db = getPartnerDb();
  requirePostgres(db);
  return withPassedTransactionContext(db, async (rawTx) => {
    const tx = asPassedTransactionContext(rawTx);
    await requireTransferSchema(tx);
    const discovered = typeof userIds === "function"
      ? await userIds(tx)
      : userIds;
    const normalizedPlan: TransferLockPlan = typeof discovered === "object"
      && discovered !== null
      && "userIds" in discovered
      ? discovered as TransferLockPlan
      : { userIds: discovered as readonly string[] };
    const authority: CanonicalAuthorityLockOptions = {
      userIds: normalizedPlan.userIds,
      leadershipScopeKeys: normalizedPlan.leadershipScopeKeys ?? [],
      domainAdvisoryKeys: normalizedPlan.domainAdvisoryKeys ?? [],
      partnerInvitationIds: normalizedPlan.partnerInvitationIds ?? [],
      worshipInvitationIds: normalizedPlan.worshipInvitationIds ?? [],
      needsAppAdminQuorum: true,
      includeLifecycleEvent: true,
      ...(normalizedPlan.transitionWitness ? { transitionWitness: normalizedPlan.transitionWitness } : {}),
    };
    await acquireCanonicalAuthorityLocks(tx, authority);
    await revalidateCurrentSession(tx, { sessionId: actor.sessionId, actorUserId: actor.user.id, requireAppAdmin: true });
    const reservation = await beginIdempotentMutationInTransaction(tx, { actorUserId: actor.user.id, operation, keyValue: key, fingerprint });
    if (reservation.kind === "completed") return { body: reservation.response, status: reservation.responseStatus, replay: true };
    const result = await work(tx, reservation, authority);
    await completeIdempotentMutationInTransaction(tx, reservation.id, result.body, { responseStatus: result.status });
    return { body: result.body, status: result.status, replay: false };
  });
}

export async function previewAccountTransfer(actor: PartnerActor, input: AccountTransferPreviewInput, keyValue: unknown): Promise<AccountTransferMutationResult> {
  requireEnabled();
  const source = accountId(input.sourceUserId);
  const destination = accountId(input.destinationUserId);
  if (source === destination) throw new PartnerError("invalid_accounts", "Source and destination must be different.", 400);
  const reasonValue = reason(input.reason);
  const key = idempotencyKey(keyValue);
  const fingerprint = { sourceUserId: source, destinationUserId: destination, reason: reasonValue };
  return runIdempotent(actor, (tx) => discoverTransferLockSet(tx, actor.user.id, source, destination), key, PREVIEW_OPERATION, fingerprint, async (tx) => {
    const profile = await profiles(tx, source, destination);
    const blockers = await discoverBlockers(tx, actor.user.id, source, destination, profile);
    try { await loadAccountTransferInventory(); } catch { blockers.push("inventory_unverified"); }
    const discovered = await discoverItems(tx, source, destination);
    const allBlockers = [...new Set([...blockers, ...discovered.blockers])].sort();
    const state = allBlockers.length > 0 ? "blocked" : "previewed";
    const transferRevision = transferRevisionFor(profile.source, profile.destination, allBlockers, discovered.items);
    const body = previewBody(newId("tr"), transferRevision, state, allBlockers, discovered.items);
    await insertPreviewRows(tx, actor, source, destination, body.transferId, reasonValue, requestFingerprintHash(fingerprint), profile, transferRevision, discovered.snapshots);
    if (state === "blocked") await tx.run("UPDATE partner_account_transfers SET state = 'blocked' WHERE id = ?", [body.transferId]);
    return { body, status: 200 };
  });
}

export async function applyAccountTransfer(actor: PartnerActor, input: AccountTransferApplyInput, keyValue: unknown): Promise<AccountTransferMutationResult> {
  requireEnabled();
  const id = transferId(input.transferId);
  const expected = revision(input.transferRevision, "stale_transfer");
  const key = idempotencyKey(keyValue);
  return runIdempotent(actor, async (tx) => {
    const transfer = await tx.get<Row>("SELECT source_user_id, destination_user_id FROM partner_account_transfers WHERE id = ?", [id]);
    if (!transfer) return { userIds: [actor.user.id], leadershipScopeKeys: [] };
    return discoverTransferLockSet(tx, actor.user.id, String(transfer.source_user_id), String(transfer.destination_user_id));
  }, key, APPLY_OPERATION, { transferId: id, transferRevision: expected }, async (tx, _reservation, authority) => {
    const transfer = await tx.get<Row>("SELECT * FROM partner_account_transfers WHERE id = ? FOR UPDATE", [id]);
    if (!transfer) throw new PartnerError("not_found", "The transfer was not found.", 404);
    const source = String(transfer.source_user_id);
    const destination = String(transfer.destination_user_id);
    if (actor.user.id === source) throw new PartnerError("actor_source_forbidden", "The current administrator cannot transfer its own account.", 409);
    if (actor.user.id === destination) throw new PartnerError("actor_destination_forbidden", "The current administrator cannot receive its own transfer.", 409);
    if (numberValue(transfer.preview_revision) !== expected || transfer.state !== "previewed") throw new PartnerError("stale_transfer", "The transfer preview is stale.", 409);
    await revalidateCurrentSession(tx, { sessionId: actor.sessionId, actorUserId: actor.user.id, requireAppAdmin: true });
    const profile = await profiles(tx, source, destination);
    // A source that another transfer already froze or deactivated can never be
    // frozen again, and partner_internal.freeze_transfer_source raises a raw
    // exception for that. Refuse it here with the named blocked status first.
    if (boolValue(profile.source.transfer_in_progress)
      || profile.source.active !== 1
      || profile.source.lifecycle_state !== "operational"
      || profile.source.deleted_at !== null
      || profile.source.auth_locked_at !== null) {
      throw new PartnerError("transfer_blocked", "The transfer is blocked by current account state.", 409);
    }
    // Matrix order: freeze the source under the held locks, then re-compute the
    // preview, then reject a stale or blocked apply. A rejection rolls the whole
    // transaction back, which also undoes this freeze.
    await tx.run("SELECT partner_internal.freeze_transfer_source(?, ?, ?, ?)", [id, source, actor.user.id, numberValue(transfer.source_account_revision)]);
    const blockers = await discoverBlockers(tx, actor.user.id, source, destination, profile);
    const inventory = await loadAccountTransferInventory();
    if (accountTransferInventoryDigest(inventory) !== ACCOUNT_TRANSFER_INVENTORY_DIGEST) throw new PartnerError("stale_transfer", "The transfer inventory changed. Create a new preview.", 409);
    // Classification blockers come from the same discovery preview recorded, so
    // the refusal and the transfer revision stay identical across both calls.
    const discovered = await discoverItems(tx, source, destination);
    const allBlockers = [...new Set([...blockers, ...discovered.blockers])].sort();
    if (allBlockers.length > 0) throw new PartnerError("transfer_blocked", "The transfer is blocked by current account state.", 409);
    const currentRevision = transferRevisionFor(profile.source, profile.destination, allBlockers, discovered.items);
    if (currentRevision !== expected) throw new PartnerError("stale_transfer", "The transfer preview changed. Create a new preview.", 409);
    const storedDigest = bytes(transfer.preview_digest);
    if (!storedDigest || storedDigest !== bufferDigest(discovered.items).toString("hex")) throw new PartnerError("stale_transfer", "The transfer preview changed. Create a new preview.", 409);
    const frozen = await profiles(tx, source, destination);
    await tx.run("INSERT INTO partner_internal.account_transfer_contexts (transaction_id, transfer_id, source_user_id, destination_user_id, actor_user_id, phase, locked_source_account_revision, locked_destination_account_revision) VALUES (partner_internal.transfer_transaction_id(), ?, ?, ?, ?, 'apply', ?, ?)", [id, source, destination, actor.user.id, numberValue(frozen.source.account_revision), numberValue(frozen.destination.account_revision)]);
    await tx.run("UPDATE partner_account_transfers SET state = 'applying' WHERE id = ?", [id]);
    await revokeSourceSecurityMaterial(tx, source, actor.user.id);
    const deferredSourceCleanup: Array<{ carrier: Carrier; sqlRowId: string; destinationRowId?: string }> = [];
    for (const record of discovered.snapshots) {
      const rowId = record.carrier.rowId(record.row);
      const sqlRowId = record.carrier.sqlRowId ? record.carrier.sqlRowId(rowId) : rowId;
      const destinationRowId = record.destinationRow ? record.carrier.rowId(record.destinationRow) : undefined;
      if (record.action === "manual_review") {
        throw new PartnerError("transfer_blocked", "The transfer is blocked by a manual-review item.", 409);
      } else if (record.action === "move" || record.action === "end") {
        const rolePrefix = roleChildPrefix(record.carrier.table);
        if (rolePrefix) {
          await applyRoleMove(tx, id, destination, actor.user.id, record.carrier, record.row, true, discovered.anchors);
        } else if (record.carrier.table === "partner_profiles") {
          const sourceValue = record.carrier.value(record.row);
          const destinationValue = record.destinationRow ? record.carrier.value(record.destinationRow) : null;
          if (sourceValue !== null && sourceValue !== undefined && (destinationValue === null || destinationValue === undefined || destinationValue === "")) {
            requiredRun(await tx.run(record.carrier.moveDestination, [sourceValue, destination]));
          }
        } else {
          requiredRun(await tx.run(record.carrier.moveSource, [destination, sqlRowId]));
        }
      } else if (record.action === "merge") {
        const rolePrefix = roleChildPrefix(record.carrier.table);
        if (rolePrefix) {
          await applyRoleMove(tx, id, destination, actor.user.id, record.carrier, record.row, false, discovered.anchors);
        } else if (record.carrier.endSource) {
          if (DEFERRED_SOURCE_CLEANUP_KEYS.has(record.carrier.key)) deferredSourceCleanup.push({ carrier: record.carrier, sqlRowId, destinationRowId });
          else requiredRun(await tx.run(record.carrier.endSource.sql, record.carrier.endSource.params(actor.user.id, sqlRowId, destinationRowId)));
        }
      }
      if (["move", "merge", "end"].includes(record.action)) {
        const beforeValue = record.carrier.value(record.row);
        const beforeFields = beforeValue === null || beforeValue === undefined
          ? { kind: "null", text: null, integer: null, boolean: null, timestamp: null }
          : typeof beforeValue === "boolean"
            ? { kind: "boolean", text: null, integer: null, boolean: beforeValue, timestamp: null }
            : typeof beforeValue === "number" && Number.isSafeInteger(beforeValue)
              ? { kind: "integer", text: null, integer: beforeValue, boolean: null, timestamp: null }
              : { kind: "text", text: String(beforeValue), integer: null, boolean: null, timestamp: null };
        await tx.run("INSERT INTO partner_internal.account_transfer_before_values (transfer_id, item_key, value_version, table_name, row_id, column_name, action, preview_revision, value_kind, text_value, integer_value, boolean_value, timestamp_value, value_digest) VALUES (?, ?, 1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)", [id, record.item.itemKey, record.carrier.table, rowId, record.carrier.column, record.action, expected, beforeFields.kind, beforeFields.text, beforeFields.integer, beforeFields.boolean, beforeFields.timestamp, Buffer.from(record.item.beforeDigest ?? "", "hex")]);
      }
      await tx.run("INSERT INTO partner_internal.account_transfer_journal (transaction_id, transfer_id, ordinal, item_key, table_name, row_id, column_name, preview_revision, phase, action, before_digest, after_digest) VALUES (partner_internal.transfer_transaction_id(), ?, ?, ?, ?, ?, ?, ?, 'apply', ?, ?, ?)", [id, record.item.ordinal, record.item.itemKey, record.carrier.table, rowId, record.carrier.column, expected, record.action, record.item.beforeDigest ? Buffer.from(record.item.beforeDigest, "hex") : null, record.item.afterDigest ? Buffer.from(record.item.afterDigest, "hex") : null]);
    }
    // Every leader and scoped appointment is ended and recreated by now, so
    // ending the merged source membership and roster placement cannot cascade
    // into a row this transfer still had to move.
    for (const cleanup of deferredSourceCleanup) {
      if (!cleanup.carrier.endSource) continue;
      requiredRun(await tx.run(cleanup.carrier.endSource.sql, cleanup.carrier.endSource.params(actor.user.id, cleanup.sqlRowId, cleanup.destinationRowId)));
    }
    await tx.run("INSERT INTO partner_account_transfer_redirects (id, transfer_id, event_sequence, event_type, source_user_id, destination_user_id, source_account_revision, destination_account_revision, event_digest) VALUES (?, ?, 1, 'created', ?, ?, ?, ?, ?)", [newId("red"), id, source, destination, numberValue(profile.source.account_revision), numberValue(profile.destination.account_revision), bufferDigest({ id, source, destination })]);
    await advanceAuthorityRevisionAtomically(tx, destination);
    const preTombstone = await profiles(tx, source, destination);
    await tombstoneSourceProfile(tx, actor, id, preTombstone.source, authority);
    const after = await profiles(tx, source, destination);
    const postDigest = bufferDigest({ transfer: id, sourceRevision: after.source.account_revision, destinationRevision: after.destination.account_revision });
    await tx.run("UPDATE partner_account_transfers SET state = 'applied', post_digest = ?, applied_at = CURRENT_TIMESTAMP, applied_source_account_revision = ?, applied_destination_account_revision = ?, applied_source_lifecycle_version = ?, applied_destination_lifecycle_version = ?, applied_source_auth_generation = ?, applied_destination_auth_generation = ? WHERE id = ?", [postDigest, numberValue(after.source.account_revision), numberValue(after.destination.account_revision), numberValue(after.source.lifecycle_version), numberValue(after.destination.lifecycle_version), numberValue(after.source.auth_generation), numberValue(after.destination.auth_generation), id]);
    await insertTransferAudit(tx, actor.user.id, id, "admin.account_transfer.applied", { state: "applying" }, { state: "applied", sourceFrozen: true, itemCount: discovered.items.length, postDigest: postDigest.toString("hex") });
    return { body: { transferId: id, state: "applied", postDigest: postDigest.toString("hex"), sourceFrozen: true, credentialRecoveryRequired: true }, status: 200 };
  });
}

export async function previewAccountTransferReversal(actor: PartnerActor, input: AccountTransferReversalPreviewInput): Promise<Readonly<{ body: unknown; status: number }>> {
  requireEnabled();
  const id = transferId(input.transferId);
  reason(input.reason);
  const db = getPartnerDb();
  requirePostgres(db);
  return withPassedTransactionContext(db, async (rawTx) => {
    const tx = asPassedTransactionContext(rawTx);
    await requireTransferSchema(tx);
    const transfer = await tx.get<Row>("SELECT id, source_user_id, destination_user_id, state, applied_source_account_revision, applied_destination_account_revision, post_digest FROM partner_account_transfers WHERE id = ?", [id]);
    if (!transfer || transfer.state !== "applied") throw new PartnerError("not_reversible", "The transfer cannot be reversed.", 409);
    const source = String(transfer.source_user_id);
    const destination = String(transfer.destination_user_id);
    if (actor.user.id === source) throw new PartnerError("actor_source_forbidden", "The current administrator cannot reverse its own account transfer.", 409);
    if (actor.user.id === destination) throw new PartnerError("actor_destination_forbidden", "The current administrator cannot reverse a transfer into its own account.", 409);
    const lockPlan = await discoverTransferLockSet(tx, actor.user.id, source, destination);
    await acquireCanonicalAuthorityLocks(tx, { userIds: lockPlan.userIds, leadershipScopeKeys: lockPlan.leadershipScopeKeys, domainAdvisoryKeys: lockPlan.domainAdvisoryKeys, partnerInvitationIds: lockPlan.partnerInvitationIds, worshipInvitationIds: lockPlan.worshipInvitationIds, needsAppAdminQuorum: true, includeLifecycleEvent: true });
    await revalidateCurrentSession(tx, { sessionId: actor.sessionId, actorUserId: actor.user.id, requireAppAdmin: true });
    const profile = await profiles(tx, source, destination);
    const blockers = (await discoverBlockers(tx, actor.user.id, source, destination, profile)).filter((code) => code !== "source_not_operational" && code !== "destination_credential_required");
    blockers.push(...await reversalQuorumBlockers(tx, id, destination));
    blockers.push(...await reversalRolePrerequisiteBlockers(tx, id, source));
    const drift = [...await reversalDriftCodes(tx, id, destination), ...await accommodationAnchorDrift(tx, id, source)];
    const reversalRevision = reversalRevisionFor(transfer, [...new Set(blockers)].sort(), drift);
    const revisionsMatch = numberValue(profile.source.account_revision) === numberValue(transfer.applied_source_account_revision) && numberValue(profile.destination.account_revision) === numberValue(transfer.applied_destination_account_revision);
    const postDigestMatches = bytes(transfer.post_digest) === bufferDigest({ transfer: id, sourceRevision: profile.source.account_revision, destinationRevision: profile.destination.account_revision }).toString("hex");
    const canReverse = blockers.length === 0 && drift.length === 0 && revisionsMatch && postDigestMatches;
    return { body: { transferId: id, reversalRevision, canReverse, blockers: canReverse ? [] : [...new Set([...blockers, ...drift, ...(revisionsMatch && postDigestMatches ? [] : ["post_apply_drift"])])].sort(), appliedPostDigest: bytes(transfer.post_digest) }, status: 200 };
  });
}

export async function reverseAccountTransfer(actor: PartnerActor, input: AccountTransferReversalApplyInput, keyValue: unknown): Promise<AccountTransferMutationResult> {
  requireEnabled();
  const id = transferId(input.transferId);
  const expectedTransferRevision = revision(input.transferRevision, "stale_transfer");
  const expectedReversalRevision = revision(input.reversalRevision, "stale_reversal");
  const reasonValue = reason(input.reason);
  const key = idempotencyKey(keyValue);
  return runIdempotent(actor, async (tx) => {
    const transfer = await tx.get<Row>("SELECT source_user_id, destination_user_id FROM partner_account_transfers WHERE id = ?", [id]);
    if (!transfer) return { userIds: [actor.user.id], leadershipScopeKeys: [] };
    // Apply already revoked the source sessions and advanced the destination
    // authority, so an actor on either account fails session revalidation
    // before the guards below. Name the refusal here, under the transfer row
    // read and before any stale check.
    if (actor.user.id === String(transfer.source_user_id)) throw new PartnerError("actor_source_forbidden", "The current administrator cannot reverse its own account transfer.", 409);
    if (actor.user.id === String(transfer.destination_user_id)) throw new PartnerError("actor_destination_forbidden", "The current administrator cannot reverse a transfer into its own account.", 409);
    return discoverTransferLockSet(tx, actor.user.id, String(transfer.source_user_id), String(transfer.destination_user_id));
  }, key, REVERSAL_APPLY_OPERATION, { transferId: id, transferRevision: expectedTransferRevision, reversalRevision: expectedReversalRevision, reason: reasonValue }, async (tx, _reservation, authority) => {
    const transfer = await tx.get<Row>("SELECT * FROM partner_account_transfers WHERE id = ? FOR UPDATE", [id]);
    if (!transfer || transfer.state !== "applied") throw new PartnerError("not_reversible", "The transfer cannot be reversed.", 409);
    if (numberValue(transfer.preview_revision) !== expectedTransferRevision) throw new PartnerError("stale_reversal", "The reversal preview is stale.", 409);
    const source = String(transfer.source_user_id);
    const destination = String(transfer.destination_user_id);
    if (actor.user.id === source) throw new PartnerError("actor_source_forbidden", "The current administrator cannot reverse its own account transfer.", 409);
    if (actor.user.id === destination) throw new PartnerError("actor_destination_forbidden", "The current administrator cannot reverse a transfer into its own account.", 409);
    await revalidateCurrentSession(tx, { sessionId: actor.sessionId, actorUserId: actor.user.id, requireAppAdmin: true });
    const profile = await profiles(tx, source, destination);
    if (numberValue(profile.source.account_revision) !== numberValue(transfer.applied_source_account_revision) || numberValue(profile.destination.account_revision) !== numberValue(transfer.applied_destination_account_revision) || !boolValue(profile.source.transfer_in_progress)) throw new PartnerError("stale_reversal", "The applied transfer changed. Create a new preview.", 409);
    const blockers = (await discoverBlockers(tx, actor.user.id, source, destination, profile)).filter((code) => code !== "source_not_operational" && code !== "destination_credential_required");
    blockers.push(...await reversalQuorumBlockers(tx, id, destination));
    blockers.push(...await reversalRolePrerequisiteBlockers(tx, id, source));
    const reversalBlockers = [...new Set(blockers)].sort();
    if (reversalBlockers.includes("reversal_role_prerequisite_missing")) {
      throw new PartnerError("reversal_role_prerequisite_missing", "The supervising overseer appointment is no longer active.", 409);
    }
    const drift = [...await reversalDriftCodes(tx, id, destination), ...await accommodationAnchorDrift(tx, id, source)];
    const currentReversalRevision = reversalRevisionFor(transfer, reversalBlockers, drift);
    if (expectedReversalRevision !== currentReversalRevision || reversalBlockers.length > 0 || drift.length > 0) throw new PartnerError("stale_reversal", "The applied transfer changed. Create a new preview.", 409);
    const redirect = await tx.get<Row>("SELECT id, source_account_revision, destination_account_revision FROM partner_account_transfer_redirects WHERE transfer_id = ? AND event_type = 'created' AND event_sequence = 1 FOR SHARE", [id]);
    if (!redirect || numberValue(redirect.source_account_revision) !== numberValue(transfer.source_account_revision) || numberValue(redirect.destination_account_revision) !== numberValue(transfer.destination_account_revision)) throw new PartnerError("stale_reversal", "Transfer redirect evidence is stale.", 409);
    await tx.run("INSERT INTO partner_internal.account_transfer_contexts (transaction_id, transfer_id, source_user_id, destination_user_id, actor_user_id, phase, locked_source_account_revision, locked_destination_account_revision) VALUES (partner_internal.transfer_transaction_id(), ?, ?, ?, ?, 'reverse', ?, ?)", [id, source, destination, actor.user.id, numberValue(profile.source.account_revision), numberValue(profile.destination.account_revision)]);
    const journal = await tx.all<Row>("SELECT ordinal, item_key, table_name, row_id, column_name, action, before_digest, after_digest FROM partner_internal.account_transfer_journal WHERE transfer_id = ? AND phase = 'apply' ORDER BY ordinal", [id]);
    for (const item of journal) {
      await tx.run("INSERT INTO partner_internal.account_transfer_journal (transaction_id, transfer_id, ordinal, item_key, table_name, row_id, column_name, preview_revision, phase, action, before_digest, after_digest) VALUES (partner_internal.transfer_transaction_id(), ?, ?, ?, ?, ?, ?, ?, 'reverse', ?, ?, ?)", [id, numberValue(item.ordinal), String(item.item_key), String(item.table_name), String(item.row_id), String(item.column_name), expectedTransferRevision, String(item.action), item.before_digest ?? null, item.after_digest ?? null]);
    }
    await tx.run("INSERT INTO partner_account_transfer_redirects (id, transfer_id, event_sequence, event_type, source_user_id, destination_user_id, source_account_revision, destination_account_revision, previous_event_id, event_digest) VALUES (?, ?, 2, 'reversed', ?, ?, ?, ?, ?, ?)", [newId("red"), id, source, destination, numberValue(transfer.applied_source_account_revision), numberValue(transfer.applied_destination_account_revision), String(redirect.id), bufferDigest({ id, reversal: true })]);
    await tx.run("UPDATE partner_account_transfers SET state = 'reversed', reversed_at = CURRENT_TIMESTAMP WHERE id = ?", [id]);
    for (const item of journal) {
      const before = await tx.get<Row>("SELECT value_kind, text_value, integer_value, boolean_value, timestamp_value FROM partner_internal.account_transfer_before_values WHERE transfer_id = ? AND item_key = ? AND value_version = 1 FOR SHARE", [id, String(item.item_key)]);
      const carrier = CARRIERS.find((candidate) => candidate.table === String(item.table_name) && candidate.column === String(item.column_name));
      const rolePrefix = carrier ? roleChildPrefix(carrier.table) : null;
      if (["move", "end"].includes(String(item.action))) {
        if (carrier && rolePrefix) {
          const sourceRowId = String(item.row_id);
          const childId = transferChildId(rolePrefix, id, sourceRowId);
          if (carrier.table === "partner_leader_appointments") {
            requiredRun(await tx.run("UPDATE partner_leader_appointments SET ended_at = COALESCE(ended_at, CURRENT_TIMESTAMP::TEXT), ended_by = COALESCE(ended_by, ?) WHERE id = ? AND user_id = ?", [actor.user.id, childId, destination]));
            requiredRun(await tx.run("UPDATE partner_leader_appointments SET ended_at = NULL, ended_by = NULL WHERE id = ? AND user_id = ?", [sourceRowId, source]));
          } else if (carrier.table === "partner_scoped_role_appointments") {
            requiredRun(await tx.run("UPDATE partner_scoped_role_appointments SET ended_at = COALESCE(ended_at, CURRENT_TIMESTAMP), ended_by_user_id = COALESCE(ended_by_user_id, ?), ending_reason = COALESCE(ending_reason, 'Account transfer reversed') WHERE id = ? AND user_id = ?", [actor.user.id, childId, destination]));
            requiredRun(await tx.run("UPDATE partner_scoped_role_appointments SET ended_at = NULL, ended_by_user_id = NULL, ending_reason = NULL WHERE id = ? AND user_id = ?", [sourceRowId, source]));
          } else {
            requiredRun(await tx.run("UPDATE partner_global_role_appointments SET ended_at = COALESCE(ended_at, CURRENT_TIMESTAMP), ended_by_user_id = COALESCE(ended_by_user_id, ?) WHERE id = ? AND user_id = ?", [actor.user.id, childId, destination]));
            await restoreGlobalRoleForSource(tx, id, source, sourceRowId);
          }
        } else if (carrier?.table === "worship_accommodations") {
          await restoreAccommodationToSource(tx, source, String(item.row_id));
        } else if (carrier && carrier.table !== "partner_profiles") {
          const sqlRowId = carrier.sqlRowId ? carrier.sqlRowId(String(item.row_id)) : String(item.row_id);
          requiredRun(await tx.run(carrier.moveSource, [source, sqlRowId]));
        } else if (carrier) {
          const beforeValue = before?.value_kind === "text" ? before.text_value : before?.value_kind === "integer" ? before.integer_value : before?.value_kind === "boolean" ? before.boolean_value : before?.value_kind === "timestamp" ? before.timestamp_value : null;
          if (beforeValue !== null && beforeValue !== undefined && beforeValue !== "") {
            // The fill only ran because the destination field was empty. A NOT
            // NULL profile column can only have been the empty string, so
            // restore that rather than writing null into it.
            const emptyValue = carrier.column === "display_name" ? "" : null;
            requiredRun(await tx.run(carrier.moveDestination, [emptyValue, destination]));
          }
        }
      } else if (String(item.action) === "merge") {
        if (carrier?.table === "partner_assignment_members") {
          requiredRun(await tx.run("UPDATE partner_assignment_members SET active = 1, ended_at = NULL, replaced_by_id = NULL WHERE id = ? AND user_id = ?", [String(item.row_id), source]));
        } else if (carrier?.table === "partner_member_location_favorites") {
          requiredRun(await tx.run("UPDATE partner_member_location_favorites SET removed_at = NULL WHERE id = ? AND user_id = ?", [String(item.row_id), source]));
        } else if (carrier?.table === "partner_member_region_favorites") {
          requiredRun(await tx.run("UPDATE partner_member_region_favorites SET removed_at = NULL WHERE id = ? AND user_id = ?", [String(item.row_id), source]));
        } else if (carrier?.table === "worship_accommodations") {
          requiredRun(await tx.run("UPDATE worship_accommodations SET archived_at = NULL, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND subject_user_id = ?", [String(item.row_id), source]));
        } else if (carrier?.table === "worship_roster_entries") {
          requiredRun(await tx.run("UPDATE worship_roster_entries SET active = TRUE, archived_at = NULL, archived_by_user_id = NULL, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND user_id = ?", [String(item.row_id), source]));
        } else if (carrier?.table === "partner_memberships") {
          requiredRun(await tx.run("UPDATE partner_memberships SET active = 1, ended_at = NULL WHERE id = ? AND user_id = ?", [String(item.row_id), source]));
        } else if (carrier?.table === "partner_roster_placements") {
          requiredRun(await tx.run("UPDATE partner_roster_placements SET ended_at = NULL, ended_by_user_id = NULL, ending_reason = NULL WHERE id = ? AND user_id = ?", [String(item.row_id), source]));
        } else if (carrier?.table === "worship_department_memberships") {
          requiredRun(await tx.run("UPDATE worship_department_memberships SET ended_at = NULL, ended_by_user_id = NULL, ending_reason = NULL WHERE id = ? AND user_id = ?", [String(item.row_id), source]));
        } else if (carrier?.table === "partner_phone_identities") {
          requiredRun(await tx.run("UPDATE partner_phone_identities SET replaced_at = NULL, replaced_by_identity_id = NULL WHERE id = ? AND user_id = ?", [String(item.row_id), source]));
        } else if (carrier?.table === "partner_module_grants") {
          requiredRun(await tx.run("UPDATE partner_module_grants SET ended_at = NULL WHERE id = ? AND user_id = ?", [String(item.row_id), source]));
        } else if (carrier?.table === "rooms_coordinator_appointments") {
          requiredRun(await tx.run("UPDATE rooms_coordinator_appointments SET ended_at = NULL WHERE id = ? AND user_id = ?", [String(item.row_id), source]));
        } else if (rolePrefix && carrier) {
          if (carrier.table === "partner_leader_appointments") {
            requiredRun(await tx.run("UPDATE partner_leader_appointments SET ended_at = NULL, ended_by = NULL WHERE id = ? AND user_id = ?", [String(item.row_id), source]));
          } else if (carrier.table === "partner_scoped_role_appointments") {
            requiredRun(await tx.run("UPDATE partner_scoped_role_appointments SET ended_at = NULL, ended_by_user_id = NULL, ending_reason = NULL WHERE id = ? AND user_id = ?", [String(item.row_id), source]));
          } else {
            await restoreGlobalRoleForSource(tx, id, source, String(item.row_id));
          }
        }
      }
    }
    // The canonical lifecycle function normally requires a claimed invitation
    // when activating an inactive profile. Reversal is the explicit, audited
    // exception: mint a one-transaction legacy compatibility witness, consume
    // it through the same transition function, and never restore auth material.
    await tx.run(
      "INSERT INTO partner_internal.legacy_inactive_compatibility (user_id) VALUES (?) ON CONFLICT (user_id) DO UPDATE SET consumed_at = NULL",
      [source],
    );
    // Restoring journalled rows can advance the source authority revision, so
    // reactivation uses the observed post-restore state exactly as apply does
    // before it tombstones. The stale checks above already ran against the
    // applied revisions.
    const preRestore = await profiles(tx, source, destination);
    const restored = await transitionProfileAtomically(tx, {
      userId: source,
      fromState: "deactivated",
      toState: "operational",
      expectedLifecycleVersion: numberValue(preRestore.source.lifecycle_version),
      expectedAccountRevision: numberValue(preRestore.source.account_revision),
      expectedAuthGeneration: numberValue(preRestore.source.auth_generation),
      active: true,
      actorUserId: actor.user.id,
      sessionId: actor.sessionId,
      eventType: "reactivated",
      reasonCode: "lifecycle_transition",
      reason: "Account transfer reversal",
      canonicalAuthority: authority,
    });
    await insertTransferAudit(tx, actor.user.id, id, "admin.account_transfer.reversed", { state: "applied", postDigest: bytes(transfer.post_digest) }, { state: "reversed", sourceLifecycleState: restored.lifecycle_state, credentialRecoveryRequired: true });
    await tx.run("UPDATE partner_profiles SET transfer_in_progress = FALSE WHERE id = ?", [source]);
    return { body: { transferId: id, state: "reversed", sourceLifecycleState: restored.lifecycle_state, credentialRecoveryRequired: true }, status: 200 };
  });
}

export const ACCOUNT_TRANSFER_OPERATIONS = Object.freeze({ PREVIEW_OPERATION, APPLY_OPERATION, REVERSAL_APPLY_OPERATION });
