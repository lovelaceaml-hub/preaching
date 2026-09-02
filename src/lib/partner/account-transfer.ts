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
  { key: "memberships.user_id", table: "partner_memberships", column: "user_id", resourceKind: "membership", selectSource: "SELECT id, role, age_group_id, group_id, unit_id, user_id FROM partner_memberships WHERE user_id = ? AND active = 1 ORDER BY id FOR UPDATE", selectDestination: "SELECT id, role, age_group_id, group_id, unit_id, user_id FROM partner_memberships WHERE user_id = ? AND active = 1 ORDER BY id FOR UPDATE", moveSource: "UPDATE partner_memberships SET user_id = ? WHERE id = ?", moveDestination: "UPDATE partner_memberships SET user_id = ? WHERE id = ?", rowId: idRow, value: userRow },
  { key: "roster_placements.user_id", table: "partner_roster_placements", column: "user_id", resourceKind: "roster_placement", selectSource: "SELECT id, age_group_id, group_id, unit_id, user_id FROM partner_roster_placements WHERE user_id = ? AND ended_at IS NULL ORDER BY id FOR UPDATE", selectDestination: "SELECT id, age_group_id, group_id, unit_id, user_id FROM partner_roster_placements WHERE user_id = ? AND ended_at IS NULL ORDER BY id FOR UPDATE", moveSource: "UPDATE partner_roster_placements SET user_id = ? WHERE id = ?", moveDestination: "UPDATE partner_roster_placements SET user_id = ? WHERE id = ?", rowId: idRow, value: userRow },
  { key: "availability_week_revisions.user_id", table: "partner_availability_week_revisions", column: "user_id", resourceKind: "availability_week_revision", selectSource: "SELECT id, user_id FROM partner_availability_week_revisions WHERE user_id = ? ORDER BY id FOR UPDATE", selectDestination: "SELECT id, user_id FROM partner_availability_week_revisions WHERE user_id = ? ORDER BY id FOR UPDATE", moveSource: "UPDATE partner_availability_week_revisions SET user_id = ? WHERE id = ?", moveDestination: "UPDATE partner_availability_week_revisions SET user_id = ? WHERE id = ?", rowId: idRow, value: userRow },
  { key: "availability_template_confirmations.user_id", table: "partner_availability_template_confirmations", column: "user_id", resourceKind: "availability_template_confirmation", selectSource: "SELECT id, user_id, week_start FROM partner_availability_template_confirmations WHERE user_id = ? ORDER BY id FOR UPDATE", selectDestination: "SELECT id, user_id, week_start FROM partner_availability_template_confirmations WHERE user_id = ? ORDER BY id FOR UPDATE", moveSource: "UPDATE partner_availability_template_confirmations SET user_id = ? WHERE id = ?", moveDestination: "UPDATE partner_availability_template_confirmations SET user_id = ? WHERE id = ?", rowId: idRow, value: userRow },
  { key: "availability_template_revisions.user_id", table: "partner_availability_template_revisions", column: "user_id", resourceKind: "availability_template_revision", selectSource: "SELECT id, user_id FROM partner_availability_template_revisions WHERE user_id = ? ORDER BY id FOR UPDATE", selectDestination: "SELECT id, user_id FROM partner_availability_template_revisions WHERE user_id = ? ORDER BY id FOR UPDATE", moveSource: "UPDATE partner_availability_template_revisions SET user_id = ? WHERE id = ?", moveDestination: "UPDATE partner_availability_template_revisions SET user_id = ? WHERE id = ?", rowId: idRow, value: userRow },
  { key: "availability_templates.user_id", table: "partner_availability_templates", column: "user_id", resourceKind: "availability_template", selectSource: "SELECT id, user_id, weekday, slot FROM partner_availability_templates WHERE user_id = ? ORDER BY id FOR UPDATE", selectDestination: "SELECT id, user_id, weekday, slot FROM partner_availability_templates WHERE user_id = ? ORDER BY id FOR UPDATE", moveSource: "UPDATE partner_availability_templates SET user_id = ? WHERE id = ?", moveDestination: "UPDATE partner_availability_templates SET user_id = ? WHERE id = ?", rowId: idRow, value: userRow },
  { key: "location_favorites.user_id", table: "partner_member_location_favorites", column: "user_id", resourceKind: "location_favorite", selectSource: "SELECT id, location_id, user_id FROM partner_member_location_favorites WHERE user_id = ? AND removed_at IS NULL ORDER BY id FOR UPDATE", selectDestination: "SELECT id, location_id, user_id FROM partner_member_location_favorites WHERE user_id = ? AND removed_at IS NULL ORDER BY id FOR UPDATE", moveSource: "UPDATE partner_member_location_favorites SET user_id = ? WHERE id = ?", moveDestination: "UPDATE partner_member_location_favorites SET user_id = ? WHERE id = ?", endSource: { sql: "UPDATE partner_member_location_favorites SET removed_at = CURRENT_TIMESTAMP WHERE id = ? AND removed_at IS NULL", params: (_actor, rowId) => [rowId] }, rowId: idRow, value: userRow },
  { key: "region_favorites.user_id", table: "partner_member_region_favorites", column: "user_id", resourceKind: "region_favorite", selectSource: "SELECT id, region, user_id FROM partner_member_region_favorites WHERE user_id = ? AND removed_at IS NULL ORDER BY id FOR UPDATE", selectDestination: "SELECT id, region, user_id FROM partner_member_region_favorites WHERE user_id = ? AND removed_at IS NULL ORDER BY id FOR UPDATE", moveSource: "UPDATE partner_member_region_favorites SET user_id = ? WHERE id = ?", moveDestination: "UPDATE partner_member_region_favorites SET user_id = ? WHERE id = ?", endSource: { sql: "UPDATE partner_member_region_favorites SET removed_at = CURRENT_TIMESTAMP WHERE id = ? AND removed_at IS NULL", params: (_actor, rowId) => [rowId] }, rowId: idRow, value: userRow },
  { key: "assignment_report_members.user_id", table: "partner_assignment_report_members", column: "user_id", resourceKind: "assignment_report_member", selectSource: "SELECT report_id, user_id FROM partner_assignment_report_members WHERE user_id = ? ORDER BY report_id FOR UPDATE", selectDestination: "SELECT report_id, user_id FROM partner_assignment_report_members WHERE user_id = ? ORDER BY report_id FOR UPDATE", moveSource: "UPDATE partner_assignment_report_members SET user_id = ? WHERE report_id = ?", moveDestination: "UPDATE partner_assignment_report_members SET user_id = ? WHERE report_id = ?", rowId: (row) => String(row.report_id ?? ""), value: userRow },
  { key: "availability_preferences.user_id", table: "partner_availability_preferences", column: "user_id", resourceKind: "availability_preferences", selectSource: "SELECT user_id FROM partner_availability_preferences WHERE user_id = ? FOR UPDATE", selectDestination: "SELECT user_id FROM partner_availability_preferences WHERE user_id = ? FOR UPDATE", moveSource: "UPDATE partner_availability_preferences SET user_id = ? WHERE user_id = ?", moveDestination: "UPDATE partner_availability_preferences SET user_id = ? WHERE user_id = ?", rowId: userRow, value: userRow },
  { key: "worship_accommodations.subject_user_id", table: "worship_accommodations", column: "subject_user_id", resourceKind: "worship_accommodation", selectSource: "SELECT id, department_id, roster_entry_id, subject_user_id FROM worship_accommodations WHERE subject_user_id = ? AND archived_at IS NULL ORDER BY id FOR UPDATE", selectDestination: "SELECT id, department_id, roster_entry_id, subject_user_id FROM worship_accommodations WHERE subject_user_id = ? AND archived_at IS NULL ORDER BY id FOR UPDATE", moveSource: "UPDATE worship_accommodations SET subject_user_id = ? WHERE id = ?", moveDestination: "UPDATE worship_accommodations SET subject_user_id = ? WHERE id = ?", rowId: idRow, value: userRow },
  { key: "worship_department_memberships.user_id", table: "worship_department_memberships", column: "user_id", resourceKind: "worship_department_membership", selectSource: "SELECT id, department_id, user_id FROM worship_department_memberships WHERE user_id = ? AND ended_at IS NULL ORDER BY id FOR UPDATE", selectDestination: "SELECT id, department_id, user_id FROM worship_department_memberships WHERE user_id = ? AND ended_at IS NULL ORDER BY id FOR UPDATE", moveSource: "UPDATE worship_department_memberships SET user_id = ? WHERE id = ?", moveDestination: "UPDATE worship_department_memberships SET user_id = ? WHERE id = ?", endSource: { sql: "UPDATE worship_department_memberships SET ended_at = CURRENT_TIMESTAMP, ended_by_user_id = ?, ending_reason = 'Account transfer collision' WHERE id = ? AND ended_at IS NULL", params: (actor, rowId) => [actor, rowId] }, rowId: idRow, value: userRow },
  { key: "worship_roster_entries.user_id", table: "worship_roster_entries", column: "user_id", resourceKind: "worship_roster_entry", selectSource: "SELECT id, department_id, user_id FROM worship_roster_entries WHERE user_id = ? AND active = TRUE AND archived_at IS NULL ORDER BY id FOR UPDATE", selectDestination: "SELECT id, department_id, user_id FROM worship_roster_entries WHERE user_id = ? AND active = TRUE AND archived_at IS NULL ORDER BY id FOR UPDATE", moveSource: "UPDATE worship_roster_entries SET user_id = ? WHERE id = ?", moveDestination: "UPDATE worship_roster_entries SET user_id = ? WHERE id = ?", rowId: idRow, value: userRow },
  { key: "worship_song_plan_visibility.user_id", table: "worship_song_plan_visibility", column: "user_id", resourceKind: "worship_song_plan_visibility", selectSource: "SELECT id, user_id FROM worship_song_plan_visibility WHERE user_id = ? ORDER BY id FOR UPDATE", selectDestination: "SELECT id, user_id FROM worship_song_plan_visibility WHERE user_id = ? ORDER BY id FOR UPDATE", moveSource: "UPDATE worship_song_plan_visibility SET user_id = ? WHERE id = ?", moveDestination: "UPDATE worship_song_plan_visibility SET user_id = ? WHERE id = ?", rowId: idRow, value: userRow },
  { key: "leader_appointments.user_id", table: "partner_leader_appointments", column: "user_id", resourceKind: "leader_appointment", selectSource: "SELECT id, membership_id, role, age_group_id, group_id, unit_id, started_at, user_id FROM partner_leader_appointments WHERE user_id = ? AND ended_at IS NULL ORDER BY id FOR UPDATE", selectDestination: "SELECT id, membership_id, role, age_group_id, group_id, unit_id, started_at, user_id FROM partner_leader_appointments WHERE user_id = ? AND ended_at IS NULL ORDER BY id FOR UPDATE", moveSource: "UPDATE partner_leader_appointments SET user_id = ? WHERE id = ?", moveDestination: "UPDATE partner_leader_appointments SET user_id = ? WHERE id = ?", endSource: { sql: "UPDATE partner_leader_appointments SET ended_at = CURRENT_TIMESTAMP, ended_by = ? WHERE id = ? AND ended_at IS NULL", params: (actor, rowId) => [actor, rowId] }, rowId: idRow, value: userRow },
  { key: "scoped_roles.user_id", table: "partner_scoped_role_appointments", column: "user_id", resourceKind: "scoped_role", selectSource: "SELECT id, roster_placement_id, role, age_group_id, group_id, unit_id, started_at, appointed_by_user_id, appointment_reason, user_id FROM partner_scoped_role_appointments WHERE user_id = ? AND ended_at IS NULL ORDER BY id FOR UPDATE", selectDestination: "SELECT id, roster_placement_id, role, age_group_id, group_id, unit_id, started_at, appointed_by_user_id, appointment_reason, user_id FROM partner_scoped_role_appointments WHERE user_id = ? AND ended_at IS NULL ORDER BY id FOR UPDATE", moveSource: "UPDATE partner_scoped_role_appointments SET user_id = ? WHERE id = ?", moveDestination: "UPDATE partner_scoped_role_appointments SET user_id = ? WHERE id = ?", endSource: { sql: "UPDATE partner_scoped_role_appointments SET ended_at = CURRENT_TIMESTAMP, ended_by_user_id = ? WHERE id = ? AND ended_at IS NULL", params: (actor, rowId) => [actor, rowId] }, rowId: idRow, value: userRow },
  { key: "global_roles.user_id", table: "partner_global_role_appointments", column: "user_id", resourceKind: "global_role", selectSource: "SELECT id, role, supervising_overseer_appointment_id, started_at, appointed_by_user_id, appointment_reason, user_id FROM partner_global_role_appointments WHERE user_id = ? AND ended_at IS NULL ORDER BY id FOR UPDATE", selectDestination: "SELECT id, role, supervising_overseer_appointment_id, started_at, appointed_by_user_id, appointment_reason, user_id FROM partner_global_role_appointments WHERE user_id = ? AND ended_at IS NULL ORDER BY id FOR UPDATE", moveSource: "UPDATE partner_global_role_appointments SET user_id = ? WHERE id = ?", moveDestination: "UPDATE partner_global_role_appointments SET user_id = ? WHERE id = ?", endSource: { sql: "UPDATE partner_global_role_appointments SET ended_at = CURRENT_TIMESTAMP, ended_by_user_id = ? WHERE id = ? AND ended_at IS NULL", params: (actor, rowId) => [actor, rowId] }, rowId: idRow, value: userRow },
  { key: "phone_identities.user_id", table: "partner_phone_identities", column: "user_id", resourceKind: "phone_identity", selectSource: "SELECT id, user_id, phone_lookup_hash, replaced_at FROM partner_phone_identities WHERE user_id = ? AND replaced_at IS NULL ORDER BY id FOR UPDATE", selectDestination: "SELECT id, user_id, phone_lookup_hash, replaced_at FROM partner_phone_identities WHERE user_id = ? AND replaced_at IS NULL ORDER BY id FOR UPDATE", moveSource: "UPDATE partner_phone_identities SET user_id = ? WHERE id = ?", moveDestination: "UPDATE partner_phone_identities SET user_id = ? WHERE id = ?", endSource: { sql: "UPDATE partner_phone_identities SET replaced_at = CURRENT_TIMESTAMP, replaced_by_identity_id = ? WHERE id = ? AND replaced_at IS NULL", params: (_actor, rowId, destinationRowId) => [destinationRowId ?? rowId, rowId] }, rowId: idRow, value: userRow },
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
    case "worship_accommodations.subject_user_id":
      return `${value("department_id")}:${value("roster_entry_id")}`;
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

async function applyRoleMove(tx: PassedTransactionContext, transferIdValue: string, destination: string, actorUserId: string, carrier: Carrier, row: Row, createDestination: boolean): Promise<void> {
  const sourceRowId = carrier.rowId(row);
  if (carrier.table === "partner_leader_appointments") {
    requiredRun(await tx.run("UPDATE partner_leader_appointments SET ended_at = CURRENT_TIMESTAMP, ended_by = ? WHERE id = ? AND ended_at IS NULL", [actorUserId, sourceRowId]));
    if (createDestination) await tx.run("INSERT INTO partner_leader_appointments (id, membership_id, user_id, role, age_group_id, group_id, unit_id, started_at) VALUES (?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)", [transferChildId("lea", transferIdValue, sourceRowId), String(row.membership_id), destination, String(row.role), String(row.age_group_id), String(row.group_id), row.unit_id ?? null]);
    return;
  }
  if (carrier.table === "partner_scoped_role_appointments") {
    requiredRun(await tx.run("UPDATE partner_scoped_role_appointments SET ended_at = CURRENT_TIMESTAMP, ended_by_user_id = ? WHERE id = ? AND ended_at IS NULL", [actorUserId, sourceRowId]));
    if (createDestination) await tx.run("INSERT INTO partner_scoped_role_appointments (id, user_id, roster_placement_id, role, age_group_id, group_id, unit_id, started_at, appointed_by_user_id, appointment_reason) VALUES (?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP, ?, ?)", [transferChildId("sra", transferIdValue, sourceRowId), destination, String(row.roster_placement_id), String(row.role), String(row.age_group_id), String(row.group_id), row.unit_id ?? null, String(row.appointed_by_user_id), row.appointment_reason ?? null]);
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

async function discoverBlockers(tx: PassedTransactionContext, source: string, destination: string, profile: { source: Row; destination: Row }): Promise<string[]> {
  const blockers: string[] = [];
  if (profile.source.active !== 1 || profile.source.lifecycle_state !== "operational" || profile.source.deleted_at !== null || profile.source.auth_locked_at !== null || boolValue(profile.source.transfer_in_progress)) blockers.push("source_not_operational");
  if (profile.destination.active !== 1 || profile.destination.lifecycle_state !== "operational" || profile.destination.deleted_at !== null || profile.destination.auth_locked_at !== null || boolValue(profile.destination.transfer_in_progress)) blockers.push("destination_not_operational");
  if (!(await destinationHasCredential(tx, destination))) blockers.push("destination_credential_required");
  const sourceAdmin = await tx.get<Row>("SELECT 1 AS present FROM partner_global_role_appointments WHERE user_id = ? AND role = 'app_admin' AND started_at <= CURRENT_TIMESTAMP AND ended_at IS NULL LIMIT 1", [source]);
  if (sourceAdmin) {
    const adminCount = await tx.get<Row>("SELECT COUNT(*) AS count FROM partner_global_role_appointments appointment JOIN partner_profiles profile ON profile.id = appointment.user_id WHERE appointment.role = 'app_admin' AND appointment.started_at <= CURRENT_TIMESTAMP AND appointment.ended_at IS NULL AND profile.active = 1 AND profile.lifecycle_state = 'operational' AND profile.deleted_at IS NULL AND profile.auth_locked_at IS NULL AND profile.transfer_in_progress = FALSE", []);
    if (numberValue(adminCount?.count) <= 1) blockers.push("last_app_admin");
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
  await tx.run(
    "INSERT INTO partner_account_lifecycle_reviews (id, user_id, requested_by_user_id, state, reason, expected_account_revision) VALUES (?, ?, ?, 'pending', ?, ?)",
    [reviewId, sourceUserId, actor.user.id, lifecycleReason, sourceRevision],
  );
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

async function discoverItems(tx: PassedTransactionContext, source: string, destination: string): Promise<{ items: AccountTransferItemDto[]; snapshots: Array<{ item: AccountTransferItemDto; carrier: Carrier; row: Row; destinationRow?: Row; action: TransferItemAction }> }> {
  const items: AccountTransferItemDto[] = [];
  const snapshots: Array<{ item: AccountTransferItemDto; carrier: Carrier; row: Row; destinationRow?: Row; action: TransferItemAction }> = [];
  const byPair = new Map(ACCOUNT_TRANSFER_REVERSIBLE_TARGETS.map(([table, column]) => [`${table}.${column}`, true]));
  let ordinal = 1;
  for (const carrier of CARRIERS) {
    if (!carrier.fixedAction && !byPair.has(`${carrier.table}.${carrier.column}`)) continue;
    const sourceRows = await tx.all<Row>(carrier.selectSource, [source]);
    const destinationRows = await tx.all<Row>(carrier.selectDestination, [destination]);
    const destinationByKey = new Map(destinationRows.map((row) => [collisionKey(carrier, row), row]));
    const sourceRowIds = new Set(sourceRows.map((row) => carrier.rowId(row)));
    const rowsToProcess = carrier.fixedAction === "manual_review" && carrier.table === "partner_module_denials"
      ? [...sourceRows, ...destinationRows.filter((row) => !sourceRowIds.has(carrier.rowId(row)))]
      : sourceRows;
    for (const row of rowsToProcess) {
      const rowId = carrier.rowId(row) || `${carrier.key}:${ordinal}`;
      const destinationRow = destinationByKey.get(collisionKey(carrier, row));
      const sourceValue = carrier.value(row);
      const destinationValue = destinationRow ? carrier.value(destinationRow) : null;
      const fillsEmptyProfile = carrier.table === "partner_profiles"
        && sourceValue !== null
        && sourceValue !== undefined
        && sourceValue !== ""
        && (destinationValue === null || destinationValue === undefined || destinationValue === "");
      const roleAction = roleChildPrefix(carrier.table) ? "end" : "move";
      const action = carrier.fixedAction ?? (destinationRow && !fillsEmptyProfile ? "merge" : roleAction);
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
  return { items, snapshots };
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
  if (actor.user.id === source) throw new PartnerError("actor_source_forbidden", "The current administrator cannot transfer its own account.", 409);
  const reasonValue = reason(input.reason);
  const key = idempotencyKey(keyValue);
  const fingerprint = { sourceUserId: source, destinationUserId: destination, reason: reasonValue };
  return runIdempotent(actor, (tx) => discoverTransferLockSet(tx, actor.user.id, source, destination), key, PREVIEW_OPERATION, fingerprint, async (tx) => {
    const profile = await profiles(tx, source, destination);
    const blockers = await discoverBlockers(tx, source, destination, profile);
    try { await loadAccountTransferInventory(); } catch { blockers.push("inventory_unverified"); }
    const discovered = await discoverItems(tx, source, destination);
    const allBlockers = [...new Set(blockers)].sort();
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
    if (numberValue(transfer.preview_revision) !== expected || transfer.state !== "previewed") throw new PartnerError("stale_transfer", "The transfer preview is stale.", 409);
    const source = String(transfer.source_user_id);
    const destination = String(transfer.destination_user_id);
    if (actor.user.id === source) throw new PartnerError("actor_source_forbidden", "The current administrator cannot transfer its own account.", 409);
    await revalidateCurrentSession(tx, { sessionId: actor.sessionId, actorUserId: actor.user.id, requireAppAdmin: true });
    const profile = await profiles(tx, source, destination);
    const blockers = await discoverBlockers(tx, source, destination, profile);
    if (blockers.length > 0) throw new PartnerError("transfer_blocked", "The transfer is blocked by current account state.", 409);
    const inventory = await loadAccountTransferInventory();
    if (accountTransferInventoryDigest(inventory) !== ACCOUNT_TRANSFER_INVENTORY_DIGEST) throw new PartnerError("stale_transfer", "The transfer inventory changed. Create a new preview.", 409);
    const discovered = await discoverItems(tx, source, destination);
    const currentRevision = transferRevisionFor(profile.source, profile.destination, blockers, discovered.items);
    if (currentRevision !== expected) throw new PartnerError("stale_transfer", "The transfer preview changed. Create a new preview.", 409);
    const storedDigest = bytes(transfer.preview_digest);
    if (!storedDigest || storedDigest !== bufferDigest(discovered.items).toString("hex")) throw new PartnerError("stale_transfer", "The transfer preview changed. Create a new preview.", 409);
    await tx.run("SELECT partner_internal.freeze_transfer_source(?, ?, ?, ?)", [id, source, actor.user.id, numberValue(transfer.source_account_revision)]);
    const frozen = await profiles(tx, source, destination);
    await tx.run("INSERT INTO partner_internal.account_transfer_contexts (transaction_id, transfer_id, source_user_id, destination_user_id, actor_user_id, phase, locked_source_account_revision, locked_destination_account_revision) VALUES (partner_internal.transfer_transaction_id(), ?, ?, ?, ?, 'apply', ?, ?)", [id, source, destination, actor.user.id, numberValue(frozen.source.account_revision), numberValue(frozen.destination.account_revision)]);
    await tx.run("UPDATE partner_account_transfers SET state = 'applying' WHERE id = ?", [id]);
    await revokeSourceSecurityMaterial(tx, source, actor.user.id);
    for (const record of discovered.snapshots) {
      const rowId = record.carrier.rowId(record.row);
      const sqlRowId = record.carrier.sqlRowId ? record.carrier.sqlRowId(rowId) : rowId;
      const destinationRowId = record.destinationRow ? record.carrier.rowId(record.destinationRow) : undefined;
      if (record.action === "manual_review") {
        throw new PartnerError("transfer_blocked", "The transfer is blocked by a manual-review item.", 409);
      } else if (record.action === "move" || record.action === "end") {
        const rolePrefix = roleChildPrefix(record.carrier.table);
        if (rolePrefix) {
          await applyRoleMove(tx, id, destination, actor.user.id, record.carrier, record.row, true);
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
          await applyRoleMove(tx, id, destination, actor.user.id, record.carrier, record.row, false);
        } else if (record.carrier.endSource) {
          requiredRun(await tx.run(record.carrier.endSource.sql, record.carrier.endSource.params(actor.user.id, sqlRowId, destinationRowId)));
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
    const transfer = await tx.get<Row>("SELECT id, source_user_id, destination_user_id, state, applied_source_account_revision, applied_destination_account_revision, post_digest FROM partner_account_transfers WHERE id = ?", [id]);
    if (!transfer || transfer.state !== "applied") throw new PartnerError("not_reversible", "The transfer cannot be reversed.", 409);
    const source = String(transfer.source_user_id);
    const destination = String(transfer.destination_user_id);
    const lockPlan = await discoverTransferLockSet(tx, actor.user.id, source, destination);
    await acquireCanonicalAuthorityLocks(tx, { userIds: lockPlan.userIds, leadershipScopeKeys: lockPlan.leadershipScopeKeys, domainAdvisoryKeys: lockPlan.domainAdvisoryKeys, partnerInvitationIds: lockPlan.partnerInvitationIds, worshipInvitationIds: lockPlan.worshipInvitationIds, needsAppAdminQuorum: true, includeLifecycleEvent: true });
    await revalidateCurrentSession(tx, { sessionId: actor.sessionId, actorUserId: actor.user.id, requireAppAdmin: true });
    const profile = await profiles(tx, source, destination);
    const blockers = (await discoverBlockers(tx, source, destination, profile)).filter((code) => code !== "source_not_operational" && code !== "destination_credential_required");
    const drift = await reversalDriftCodes(tx, id, destination);
    const reversalRevision = reversalRevisionFor(transfer, blockers, drift);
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
    return discoverTransferLockSet(tx, actor.user.id, String(transfer.source_user_id), String(transfer.destination_user_id));
  }, key, REVERSAL_APPLY_OPERATION, { transferId: id, transferRevision: expectedTransferRevision, reversalRevision: expectedReversalRevision, reason: reasonValue }, async (tx, _reservation, authority) => {
    const transfer = await tx.get<Row>("SELECT * FROM partner_account_transfers WHERE id = ? FOR UPDATE", [id]);
    if (!transfer || transfer.state !== "applied") throw new PartnerError("not_reversible", "The transfer cannot be reversed.", 409);
    if (numberValue(transfer.preview_revision) !== expectedTransferRevision) throw new PartnerError("stale_reversal", "The reversal preview is stale.", 409);
    const source = String(transfer.source_user_id);
    const destination = String(transfer.destination_user_id);
    await revalidateCurrentSession(tx, { sessionId: actor.sessionId, actorUserId: actor.user.id, requireAppAdmin: true });
    const profile = await profiles(tx, source, destination);
    if (numberValue(profile.source.account_revision) !== numberValue(transfer.applied_source_account_revision) || numberValue(profile.destination.account_revision) !== numberValue(transfer.applied_destination_account_revision) || !boolValue(profile.source.transfer_in_progress)) throw new PartnerError("stale_reversal", "The applied transfer changed. Create a new preview.", 409);
    const blockers = (await discoverBlockers(tx, source, destination, profile)).filter((code) => code !== "source_not_operational" && code !== "destination_credential_required");
    const drift = await reversalDriftCodes(tx, id, destination);
    const currentReversalRevision = reversalRevisionFor(transfer, blockers, drift);
    if (expectedReversalRevision !== currentReversalRevision || blockers.length > 0 || drift.length > 0) throw new PartnerError("stale_reversal", "The applied transfer changed. Create a new preview.", 409);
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
            requiredRun(await tx.run("UPDATE partner_leader_appointments SET ended_at = COALESCE(ended_at, CURRENT_TIMESTAMP), ended_by = COALESCE(ended_by, ?) WHERE id = ? AND user_id = ?", [actor.user.id, childId, destination]));
            requiredRun(await tx.run("UPDATE partner_leader_appointments SET ended_at = NULL, ended_by = NULL WHERE id = ? AND user_id = ?", [sourceRowId, source]));
          } else if (carrier.table === "partner_scoped_role_appointments") {
            requiredRun(await tx.run("UPDATE partner_scoped_role_appointments SET ended_at = COALESCE(ended_at, CURRENT_TIMESTAMP), ended_by_user_id = COALESCE(ended_by_user_id, ?), ending_reason = COALESCE(ending_reason, 'Account transfer reversed') WHERE id = ? AND user_id = ?", [actor.user.id, childId, destination]));
            requiredRun(await tx.run("UPDATE partner_scoped_role_appointments SET ended_at = NULL, ended_by_user_id = NULL, ending_reason = NULL WHERE id = ? AND user_id = ?", [sourceRowId, source]));
          } else {
            requiredRun(await tx.run("UPDATE partner_global_role_appointments SET ended_at = COALESCE(ended_at, CURRENT_TIMESTAMP), ended_by_user_id = COALESCE(ended_by_user_id, ?) WHERE id = ? AND user_id = ?", [actor.user.id, childId, destination]));
            requiredRun(await tx.run("UPDATE partner_global_role_appointments SET ended_at = NULL, ended_by_user_id = NULL, ending_reason = NULL WHERE id = ? AND user_id = ?", [sourceRowId, source]));
          }
        } else if (carrier && carrier.table !== "partner_profiles") {
          const sqlRowId = carrier.sqlRowId ? carrier.sqlRowId(String(item.row_id)) : String(item.row_id);
          requiredRun(await tx.run(carrier.moveSource, [source, sqlRowId]));
        } else if (carrier) {
          const beforeValue = before?.value_kind === "text" ? before.text_value : before?.value_kind === "integer" ? before.integer_value : before?.value_kind === "boolean" ? before.boolean_value : before?.value_kind === "timestamp" ? before.timestamp_value : null;
          if (beforeValue !== null && beforeValue !== undefined && beforeValue !== "") {
            requiredRun(await tx.run(carrier.moveDestination, [null, destination]));
          }
        }
      } else if (String(item.action) === "merge") {
        if (carrier?.table === "partner_assignment_members") {
          requiredRun(await tx.run("UPDATE partner_assignment_members SET active = 1, ended_at = NULL, replaced_by_id = NULL WHERE id = ? AND user_id = ?", [String(item.row_id), source]));
        } else if (carrier?.table === "partner_member_location_favorites") {
          requiredRun(await tx.run("UPDATE partner_member_location_favorites SET removed_at = NULL WHERE id = ? AND user_id = ?", [String(item.row_id), source]));
        } else if (carrier?.table === "partner_member_region_favorites") {
          requiredRun(await tx.run("UPDATE partner_member_region_favorites SET removed_at = NULL WHERE id = ? AND user_id = ?", [String(item.row_id), source]));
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
            requiredRun(await tx.run("UPDATE partner_global_role_appointments SET ended_at = NULL, ended_by_user_id = NULL, ending_reason = NULL WHERE id = ? AND user_id = ?", [String(item.row_id), source]));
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
    const restored = await transitionProfileAtomically(tx, {
      userId: source,
      fromState: "deactivated",
      toState: "operational",
      expectedLifecycleVersion: numberValue(profile.source.lifecycle_version),
      expectedAccountRevision: numberValue(profile.source.account_revision),
      expectedAuthGeneration: numberValue(profile.source.auth_generation),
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
