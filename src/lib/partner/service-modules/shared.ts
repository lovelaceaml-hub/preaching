import { createHash } from "node:crypto";
import { newId, newOpaqueToken } from "../crypto";
import { type PartnerSql } from "../db";
import { AUTH_POLICY } from "../auth-policy";
import { canScheduleAgeGroup, scopeAllows } from "../capabilities";
import { compactMemberNames } from "../display-names";
import {
  PartnerError,
  type PartnerActor,
  type PartnerMembership,
  type PartnerRole,
} from "../types";
import { type ModuleCatalogEntry } from "../../module-access";

export type Row = Record<string, unknown>;

/**
 * Run database reads one after another and return their results in order.
 * The Postgres pool is `max: 1` and every query carries a deadline counted
 * from the moment it was asked for, so a server-side `Promise.all` of reads
 * only makes them queue and spend their deadlines waiting in line. Each
 * entry is a function so that no read starts before the one ahead of it ends.
 */
export async function readInOrder<T extends readonly (() => Promise<unknown>)[]>(
  ...reads: T
): Promise<{ -readonly [K in keyof T]: T[K] extends () => Promise<infer R> ? R : never }> {
  const results: unknown[] = [];
  for (const read of reads) results.push(await read());
  return results as { -readonly [K in keyof T]: T[K] extends () => Promise<infer R> ? R : never };
}

export function now(): string {
  return new Date().toISOString();
}

export function truthy(value: unknown): boolean {
  return Number(value) === 1 || value === true;
}

export function cleanName(value: unknown): string {
  const name = typeof value === "string" ? value.trim().replace(/\s+/g, " ") : "";
  if (name.length < 2 || name.length > 80) throw new PartnerError("invalid_name", "Name must be 2–80 characters.");
  return name;
}

export function requiredId(value: unknown, label: string): string {
  if (typeof value !== "string" || !/^[a-z]+_[a-f0-9]{32}$/.test(value)) {
    throw new PartnerError("invalid_request", `Invalid ${label}.`);
  }
  return value;
}

export function mapMembership(row: Row): PartnerMembership {
  return {
    id: String(row.id),
    userId: String(row.user_id),
    role: row.role as PartnerRole,
    ageGroupId: row.age_group_id ? String(row.age_group_id) : null,
    groupId: row.group_id ? String(row.group_id) : null,
    unitId: row.unit_id ? String(row.unit_id) : null,
    active: truthy(row.active),
  };
}

/**
 * Both tables are optional on a deployment that has not run their migration
 * yet, so every actor build probes for them. Only a POSITIVE probe is cached:
 * a table cannot vanish, but a missing one appears the moment its migration
 * runs, and re-probing until then keeps that from needing a redeploy.
 */
let worshipMembershipsTableSeen = false;
let moduleCatalogTableSeen = false;
let moduleGrantsTableSeen = false;
let moduleDenialsTableSeen = false;

export function resetAuthorizationTableCacheForTests(): void {
  worshipMembershipsTableSeen = false;
  moduleCatalogTableSeen = false;
  moduleGrantsTableSeen = false;
  moduleDenialsTableSeen = false;
}

export async function activeWorshipDepartmentRoles(
  db: PartnerSql,
  userId: string,
): Promise<Array<"coordinator" | "member">> {
  if (db.dialect !== "postgres") return [];
  if (!worshipMembershipsTableSeen) {
    const schema = await db.get<Row>(
      "SELECT to_regclass('public.worship_department_memberships') AS relation_name",
    );
    if (!schema?.relation_name) return [];
    worshipMembershipsTableSeen = true;
  }
  const rows = await db.all<Row>(
    `SELECT membership_role
       FROM worship_department_memberships
      WHERE user_id = ?
        AND started_at <= CURRENT_TIMESTAMP
        AND ended_at IS NULL`,
    [userId],
  );
  return rows.flatMap((row) =>
    row.membership_role === "coordinator" || row.membership_role === "member"
      ? [row.membership_role]
      : [],
  );
}

export async function activeModuleGrants(
  db: PartnerSql,
  userId: string,
): Promise<string[]> {
  // Module catalog administration and denial history are PostgreSQL-only.
  // Legacy SQLite actors keep the seeded shipped-module compatibility policy
  // and never compare their text timestamps against PostgreSQL intervals.
  if (db.dialect !== "postgres") return [];
  if (!moduleGrantsTableSeen) {
    const schema = await db.get<Row>(
      "SELECT to_regclass('public.partner_module_grants') AS relation_name",
    );
    if (!schema?.relation_name) return [];
    moduleGrantsTableSeen = true;
  }
  const rows = await db.all<Row>(
    `SELECT module
       FROM partner_module_grants
      WHERE user_id = ?
        AND started_at <= CURRENT_TIMESTAMP
        AND ended_at IS NULL`,
    [userId],
  );
  return rows.flatMap((row) => typeof row.module === "string" ? [row.module] : []);
}

export function mapModuleCatalogRow(row: Row): ModuleCatalogEntry {
  const key = String(row.module_key ?? row.key);
  const displayName = String(row.display_name ?? row.name ?? "");
  const status = row.status === "active" || row.status === "coming_soon" || row.status === "archived"
    ? row.status
    : "coming_soon";
  const accessPolicy = row.access_policy === "public" ? "public" : "private";
  return {
    key,
    moduleKey: key,
    name: displayName,
    displayName,
    description: String(row.description ?? ""),
    route: row.route === null || row.route === undefined ? null : String(row.route),
    internalRoute: row.route === null || row.route === undefined ? null : String(row.route),
    iconKey: row.icon_key === null || row.icon_key === undefined ? null : String(row.icon_key),
    status,
    accessPolicy,
    sortOrder: Number(row.sort_order ?? 0),
    createdAt: row.created_at ? String(row.created_at) : undefined,
    updatedAt: row.updated_at ? String(row.updated_at) : undefined,
    archivedAt: row.archived_at ? String(row.archived_at) : null,
    preArchiveStatus: row.pre_archive_status === "active" || row.pre_archive_status === "coming_soon"
      ? row.pre_archive_status
      : null,
  };
}

export async function activeModuleCatalog(db: PartnerSql): Promise<ModuleCatalogEntry[] | null> {
  if (db.dialect !== "postgres") return null;
  if (!moduleCatalogTableSeen) {
    const schema = await db.get<Row>(
      "SELECT to_regclass('public.partner_module_catalog') AS relation_name",
    );
    if (!schema?.relation_name) return null;
    moduleCatalogTableSeen = true;
  }
  const rows = await db.all<Row>(
    `SELECT module_key, display_name, description, route, icon_key, status,
            access_policy, sort_order, created_at, updated_at, archived_at, pre_archive_status
       FROM partner_module_catalog
      ORDER BY sort_order, module_key`,
  );
  return rows.map(mapModuleCatalogRow);
}

export async function moduleDenialsAvailable(db: PartnerSql): Promise<boolean> {
  if (db.dialect !== "postgres") return false;
  if (!moduleDenialsTableSeen) {
    const schema = await db.get<Row>(
      "SELECT to_regclass('public.partner_module_denials') AS relation_name",
    );
    if (!schema?.relation_name) return false;
    moduleDenialsTableSeen = true;
  }
  return true;
}

export async function createRestrictedEnrollment(
  db: PartnerSql,
  userId: string,
  purpose: "invitation" | "bootstrap",
  invitationId: string | null,
): Promise<{ token: string; expiresAt: string }> {
  const token = newOpaqueToken();
  const createdAt = now();
  const expiresAt = new Date(
    Date.now() + AUTH_POLICY.restrictedEnrollmentSessionTtlMs,
  ).toISOString();
  await db.run(
    `INSERT INTO partner_restricted_enrollment_sessions
      (id, token_hash, user_id, purpose, invitation_id, created_at, expires_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [
      newId("enr"),
      createHash("sha256").update(token, "utf8").digest(),
      userId,
      purpose,
      invitationId,
      createdAt,
      expiresAt,
    ],
  );
  return { token, expiresAt };
}

export async function audit(
  db: PartnerSql,
  actorUserId: string | null,
  ageGroupId: string | null,
  action: string,
  resourceType: string,
  resourceId: string | null,
  before: unknown = null,
  after: unknown = null
) {
  await db.run(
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
      before === null ? null : JSON.stringify(before),
      after === null ? null : JSON.stringify(after),
      now(),
    ]
  );
}


export async function lockUserAuthority(tx: PartnerSql, userId: string): Promise<void> {
  if (tx.dialect === "postgres") {
    await tx.run(
      "SELECT pg_advisory_xact_lock(hashtext(?))",
      [`partner-user-authority:${userId}`],
    );
  }
}

export async function lockUsersAuthority(tx: PartnerSql, userIds: readonly string[]): Promise<void> {
  for (const userId of [...new Set(userIds)].sort()) {
    await lockUserAuthority(tx, userId);
  }
}

export async function lockPlanningWeek(tx: PartnerSql, planningWeekId: string): Promise<void> {
  if (tx.dialect === "postgres") {
    await tx.run(
      "SELECT pg_advisory_xact_lock(hashtext(?))",
      [`partner-planning-week:${planningWeekId}`],
    );
  }
}

export async function lockLeadershipScope(
  tx: PartnerSql,
  role: "group_leader" | "unit_leader",
  groupId: string,
  unitId: string | null,
): Promise<void> {
  if (tx.dialect === "postgres") {
    await tx.run(
      "SELECT pg_advisory_xact_lock(hashtext(?))",
      [`partner-leadership-scope:${role}:${role === "group_leader" ? groupId : unitId}`],
    );
  }
}

function canSeeAgeGroup(actor: PartnerActor, ageGroupId: string): boolean {
  return scopeAllows(actor.capabilities.viewPublished, ageGroupId);
}

export function requireAgeGroup(actor: PartnerActor, ageGroupId: string): void {
  if (!canSeeAgeGroup(actor, ageGroupId)) throw new PartnerError("not_found", "Resource not found.", 404);
}

export function canSchedule(actor: PartnerActor, ageGroupId: string): boolean {
  return canScheduleAgeGroup(actor.capabilities, ageGroupId);
}

export function requireSchedule(actor: PartnerActor, ageGroupId: string): void {
  if (!canSchedule(actor, ageGroupId)) throw new PartnerError("not_found", "Resource not found.", 404);
}

export function requireAdmin(actor: PartnerActor): void {
  if (!actor.isAppAdmin) throw new PartnerError("not_found", "Resource not found.", 404);
}

export async function getGroup(db: PartnerSql, groupId: string, includeArchived = false): Promise<Row> {
  const row = await db.get<Row>(
    `SELECT * FROM partner_groups WHERE id = ? AND deleted_at IS NULL${includeArchived ? "" : " AND archived_at IS NULL"}`,
    [groupId]
  );
  if (!row) throw new PartnerError("not_found", "Resource not found.", 404);
  return row;
}

export async function getUnit(db: PartnerSql, unitId: string, includeArchived = false): Promise<Row> {
  const row = await db.get<Row>(
    `SELECT * FROM partner_units WHERE id = ? AND deleted_at IS NULL${includeArchived ? "" : " AND archived_at IS NULL"}`,
    [unitId]
  );
  if (!row) throw new PartnerError("not_found", "Resource not found.", 404);
  return row;
}

export async function compactNameWithinAgeGroup(
  db: PartnerSql,
  userId: string,
  ageGroupId: string,
  fallback: unknown,
): Promise<string> {
  const profiles = await db.all<Row>(
    `SELECT DISTINCT profile.id, profile.display_name
       FROM partner_memberships membership
       JOIN partner_profiles profile ON profile.id = membership.user_id
      WHERE membership.age_group_id = ?
        AND membership.active = 1 AND profile.active = 1`,
    [ageGroupId],
  );
  const compact = compactMemberNames(profiles.map((profile) => ({
    id: String(profile.id),
    displayName: String(profile.display_name),
  }))).get(userId);
  if (compact) return compact;
  return String(fallback ?? "Leader").trim().split(/\s+/)[0] || "Leader";
}

export async function lockOrganizationScopes(
  db: PartnerSql,
  scopes: Array<{ ageGroupId: string; groupId?: string | null; unitId?: string | null }>,
): Promise<void> {
  if (db.dialect !== "postgres") return;
  const keys = organizationAdvisoryKeys(scopes);
  for (const key of keys) {
    await db.run(
      "SELECT pg_advisory_xact_lock(hashtext(?))",
      [key],
    );
  }
}

export function organizationAdvisoryKeys(
  scopes: Array<{ ageGroupId: string; groupId?: string | null; unitId?: string | null }>,
): string[] {
  const keys = new Set<string>();
  for (const scope of scopes) {
    keys.add(`age-group:${scope.ageGroupId}`);
    if (scope.groupId) keys.add(`group:${scope.groupId}`);
    if (scope.unitId) keys.add(`unit:${scope.unitId}`);
  }
  return [...keys].sort().map((key) => `partner-organization:${key}`);
}

export async function syncLegacyMembershipRole(
  db: PartnerSql,
  membershipId: string,
  userId: string,
): Promise<void> {
  const active = await db.all<Row>(
    `SELECT role
       FROM partner_leader_appointments
      WHERE user_id = ? AND ended_at IS NULL`,
    [userId],
  );
  const role = active.some((appointment) => appointment.role === "group_leader")
    ? "group_leader"
    : active.some((appointment) => appointment.role === "unit_leader")
      ? "unit_leader"
      : "member";
  await db.run(
    "UPDATE partner_memberships SET role = ? WHERE id = ? AND active = 1 AND role <> 'app_admin'",
    [role, membershipId],
  );
}

export function mondayOf(date: string): string {
  const parsed = new Date(`${date}T12:00:00Z`);
  const day = parsed.getUTCDay();
  const offset = day === 0 ? -6 : 1 - day;
  parsed.setUTCDate(parsed.getUTCDate() + offset);
  return parsed.toISOString().slice(0, 10);
}

export async function queueReminderJob(
  db: PartnerSql,
  input: {
    userId: string;
    jobType: "publication" | "confirmation" | "assignment_change";
    assignmentMemberId: string;
    confirmationStage?: "publication" | "day_of";
    confirmationVersion?: number;
    scheduledFor: string;
    idempotencyKey: string;
  },
): Promise<boolean> {
  if (db.dialect !== "postgres") return false;
  const preference = await db.get<Row>(
    `SELECT preference.id
       FROM partner_contact_preferences preference
       JOIN partner_phone_identities identity ON identity.id = preference.phone_identity_id
      WHERE identity.user_id = ? AND identity.replaced_at IS NULL
        AND preference.reminder_consent_granted_at IS NOT NULL
        AND preference.reminder_consent_withdrawn_at IS NULL`,
    [input.userId],
  );
  if (!preference) return false;
  const result = await db.run(
    `INSERT INTO partner_reminder_jobs
      (id, user_id, job_type, assignment_member_id, confirmation_stage,
       confirmation_version, contact_preference_id, scheduled_for, idempotency_key)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(idempotency_key) DO NOTHING`,
    [
      newId("rem"),
      input.userId,
      input.jobType,
      input.assignmentMemberId,
      input.confirmationStage ?? null,
      input.confirmationVersion ?? null,
      preference.id,
      input.scheduledFor,
      input.idempotencyKey,
    ],
  );
  return result.changes === 1;
}
