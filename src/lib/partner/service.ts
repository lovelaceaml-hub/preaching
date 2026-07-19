import { addDays, isPreachingDay, isValidDate } from "@/lib/dates";
import { SLOT_KEYS } from "@/lib/constants";
import { hashSecret, newId, newOpaqueToken, recipientHash } from "./crypto";
import { getPartnerDb, type PartnerSql } from "./db";
import {
  AVAILABILITY_STATUSES,
  CONFIRMATION_STATUSES,
  PARTNER_ROLES,
  PartnerError,
  type AssignmentInput,
  type AvailabilityStatus,
  type ConfirmationStatus,
  type InvitationPlacement,
  type PartnerActor,
  type PartnerMembership,
  type PartnerProfile,
  type PartnerRole,
} from "./types";

type Row = Record<string, unknown>;

const SESSION_DAYS = 14;
const DEFAULT_INVITE_HOURS = 72;

function now(): string {
  return new Date().toISOString();
}

function truthy(value: unknown): boolean {
  return Number(value) === 1 || value === true;
}

function cleanName(value: unknown): string {
  const name = typeof value === "string" ? value.trim().replace(/\s+/g, " ") : "";
  if (name.length < 2 || name.length > 80) throw new PartnerError("invalid_name", "Name must be 2–80 characters.");
  return name;
}

function requiredId(value: unknown, label: string): string {
  if (typeof value !== "string" || !/^[a-z]+_[a-f0-9]{32}$/.test(value)) {
    throw new PartnerError("invalid_request", `Invalid ${label}.`);
  }
  return value;
}

function mapProfile(row: Row): PartnerProfile {
  return {
    id: String(row.id),
    displayName: String(row.display_name),
    language: row.language === "es" ? "es" : "en",
    active: truthy(row.active),
  };
}

function mapMembership(row: Row): PartnerMembership {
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

export function actorDto(actor: PartnerActor) {
  return {
    user: actor.user,
    memberships: actor.memberships.map((membership) => ({
      id: membership.id,
      role: membership.role,
      ageGroupId: membership.ageGroupId,
      groupId: membership.groupId,
      unitId: membership.unitId,
    })),
    scopes: {
      isAppAdmin: actor.isAppAdmin,
      ageGroupIds: actor.ageGroupIds,
      managedGroupIds: actor.managedGroupIds,
      managedUnitIds: actor.managedUnitIds,
    },
  };
}

export async function actorFromSessionToken(token: string | undefined): Promise<PartnerActor | null> {
  if (!token) return null;
  const db = getPartnerDb();
  const current = now();
  const session = await db.get<Row>(
    `SELECT s.id AS session_id, p.*
       FROM partner_sessions s
       JOIN partner_profiles p ON p.id = s.user_id
      WHERE s.token_hash = ? AND s.revoked_at IS NULL AND s.expires_at > ? AND p.active = 1`,
    [hashSecret(token), current]
  );
  if (!session) return null;
  const memberships = (
    await db.all<Row>("SELECT * FROM partner_memberships WHERE user_id = ? AND active = 1", [session.id])
  ).map(mapMembership);
  if (memberships.length === 0) return null;
  await db.run("UPDATE partner_sessions SET last_seen_at = ? WHERE id = ?", [current, session.session_id]);
  const isAppAdmin = memberships.some((membership) => membership.role === "app_admin");
  return {
    sessionId: String(session.session_id),
    user: mapProfile(session),
    memberships,
    isAppAdmin,
    ageGroupIds: [...new Set(memberships.flatMap((m) => (m.ageGroupId ? [m.ageGroupId] : [])))],
    managedGroupIds: [...new Set(memberships.flatMap((m) => (m.role === "group_leader" && m.groupId ? [m.groupId] : [])))],
    managedUnitIds: [...new Set(memberships.flatMap((m) => (m.role === "unit_leader" && m.unitId ? [m.unitId] : [])))],
  };
}

async function actorForUser(db: PartnerSql, userId: string): Promise<PartnerActor | null> {
  const profile = await db.get<Row>("SELECT * FROM partner_profiles WHERE id = ? AND active = 1", [userId]);
  if (!profile) return null;
  const memberships = (
    await db.all<Row>("SELECT * FROM partner_memberships WHERE user_id = ? AND active = 1", [userId])
  ).map(mapMembership);
  if (memberships.length === 0) return null;
  return {
    sessionId: "",
    user: mapProfile(profile),
    memberships,
    isAppAdmin: memberships.some((membership) => membership.role === "app_admin"),
    ageGroupIds: [...new Set(memberships.flatMap((m) => (m.ageGroupId ? [m.ageGroupId] : [])))],
    managedGroupIds: [...new Set(memberships.flatMap((m) => (m.role === "group_leader" && m.groupId ? [m.groupId] : [])))],
    managedUnitIds: [...new Set(memberships.flatMap((m) => (m.role === "unit_leader" && m.unitId ? [m.unitId] : [])))],
  };
}

export async function createSession(db: PartnerSql, userId: string): Promise<{ token: string; expiresAt: string }> {
  const token = newOpaqueToken();
  const createdAt = now();
  const expiresAt = addDays(createdAt.slice(0, 10), SESSION_DAYS) + createdAt.slice(10);
  await db.run(
    `INSERT INTO partner_sessions(id, token_hash, user_id, expires_at, created_at, last_seen_at)
     VALUES (?, ?, ?, ?, ?, ?)`,
    [newId("ses"), hashSecret(token), userId, expiresAt, createdAt, createdAt]
  );
  return { token, expiresAt };
}

async function audit(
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

export async function bootstrapAdmin(displayNameValue: unknown): Promise<{
  actor: PartnerActor;
  session: { token: string; expiresAt: string };
}> {
  const displayName = cleanName(displayNameValue);
  const db = getPartnerDb();
  const result = await db.transaction(async (tx) => {
    let admin = await tx.get<Row>(
      `SELECT p.* FROM partner_profiles p
       JOIN partner_memberships m ON m.user_id = p.id
       WHERE m.role = 'app_admin' AND m.active = 1 AND p.active = 1
       ORDER BY m.started_at LIMIT 1`
    );
    if (!admin) {
      const createdAt = now();
      const userId = newId("usr");
      await tx.run(
        `INSERT INTO partner_profiles(id, display_name, language, active, created_at, updated_at)
         VALUES (?, ?, 'en', 1, ?, ?)`,
        [userId, displayName, createdAt, createdAt]
      );
      await tx.run(
        `INSERT INTO partner_memberships
          (id, user_id, role, active, started_at, created_by)
         VALUES (?, ?, 'app_admin', 1, ?, ?)`,
        [newId("mem"), userId, createdAt, userId]
      );
      await audit(tx, userId, null, "admin.bootstrap", "profile", userId, null, { displayName });
      admin = await tx.get<Row>("SELECT * FROM partner_profiles WHERE id = ?", [userId]);
    }
    if (!admin) throw new PartnerError("bootstrap_failed", "Could not create the administrator.", 500);
    const session = await createSession(tx, String(admin.id));
    return { userId: String(admin.id), session };
  });
  const actor = await actorFromSessionToken(result.session.token);
  if (!actor) throw new PartnerError("bootstrap_failed", "Could not start the administrator session.", 500);
  return { actor, session: result.session };
}

export async function revokeSession(sessionId: string): Promise<void> {
  await getPartnerDb().run("UPDATE partner_sessions SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL", [now(), sessionId]);
}

function canSeeAgeGroup(actor: PartnerActor, ageGroupId: string): boolean {
  return actor.isAppAdmin || actor.ageGroupIds.includes(ageGroupId);
}

function requireAgeGroup(actor: PartnerActor, ageGroupId: string): void {
  if (!canSeeAgeGroup(actor, ageGroupId)) throw new PartnerError("not_found", "Resource not found.", 404);
}

function canSchedule(actor: PartnerActor, ageGroupId: string): boolean {
  return actor.isAppAdmin || actor.memberships.some((m) => m.role === "group_leader" && m.ageGroupId === ageGroupId);
}

function requireSchedule(actor: PartnerActor, ageGroupId: string): void {
  if (!canSchedule(actor, ageGroupId)) throw new PartnerError("not_found", "Resource not found.", 404);
}

function requireAdmin(actor: PartnerActor): void {
  if (!actor.isAppAdmin) throw new PartnerError("not_found", "Resource not found.", 404);
}

async function getGroup(db: PartnerSql, groupId: string, includeArchived = false): Promise<Row> {
  const row = await db.get<Row>(
    `SELECT * FROM partner_groups WHERE id = ?${includeArchived ? "" : " AND archived_at IS NULL"}`,
    [groupId]
  );
  if (!row) throw new PartnerError("not_found", "Resource not found.", 404);
  return row;
}

async function getUnit(db: PartnerSql, unitId: string, includeArchived = false): Promise<Row> {
  const row = await db.get<Row>(
    `SELECT * FROM partner_units WHERE id = ?${includeArchived ? "" : " AND archived_at IS NULL"}`,
    [unitId]
  );
  if (!row) throw new PartnerError("not_found", "Resource not found.", 404);
  return row;
}

export async function getOrganization(actor: PartnerActor, ageGroupId?: string, includeArchived = false) {
  const db = getPartnerDb();
  const ids = ageGroupId ? [ageGroupId] : actor.isAppAdmin ? [] : actor.ageGroupIds;
  if (ageGroupId) requireAgeGroup(actor, ageGroupId);
  if (!actor.isAppAdmin && ids.length === 0) return { ageGroups: [] };
  const archiveClause = includeArchived && (actor.isAppAdmin || actor.managedGroupIds.length > 0) ? "" : " AND archived_at IS NULL";
  const where = ageGroupId
    ? "WHERE id = ?"
    : actor.isAppAdmin
      ? "WHERE 1 = 1"
      : `WHERE id IN (${ids.map(() => "?").join(",")})`;
  const ageGroups = await db.all<Row>(
    `SELECT id, name, sort_order, archived_at FROM partner_age_groups ${where}${archiveClause} ORDER BY sort_order, name`,
    ageGroupId ? [ageGroupId] : ids
  );
  const result = [];
  for (const ageGroup of ageGroups) {
    const groups = await db.all<Row>(
      `SELECT id, name, sort_order, archived_at FROM partner_groups
       WHERE age_group_id = ?${archiveClause} ORDER BY sort_order, name`,
      [ageGroup.id]
    );
    const groupDtos = [];
    for (const group of groups) {
      const units = await db.all<Row>(
        `SELECT id, name, sort_order, archived_at FROM partner_units
         WHERE group_id = ?${archiveClause} ORDER BY sort_order, name`,
        [group.id]
      );
      const leader = await db.get<Row>(
        `SELECT p.id, p.display_name FROM partner_leader_appointments a
         JOIN partner_profiles p ON p.id = a.user_id
         WHERE a.group_id = ? AND a.role = 'group_leader' AND a.ended_at IS NULL`,
        [group.id]
      );
      groupDtos.push({
        id: group.id,
        name: group.name,
        sortOrder: group.sort_order,
        archived: Boolean(group.archived_at),
        leader: leader ? { id: leader.id, displayName: leader.display_name } : null,
        units: units.map((unit) => ({
          id: unit.id,
          name: unit.name,
          sortOrder: unit.sort_order,
          archived: Boolean(unit.archived_at),
        })),
      });
    }
    result.push({
      id: ageGroup.id,
      name: ageGroup.name,
      sortOrder: ageGroup.sort_order,
      archived: Boolean(ageGroup.archived_at),
      groups: groupDtos,
    });
  }
  return { ageGroups: result };
}

export async function createOrganization(
  actor: PartnerActor,
  input: { type?: unknown; name?: unknown; ageGroupId?: unknown; groupId?: unknown; sortOrder?: unknown }
) {
  const db = getPartnerDb();
  const type = input.type;
  const name = cleanName(input.name);
  const sortOrder = Number.isInteger(input.sortOrder) ? Number(input.sortOrder) : 0;
  const createdAt = now();
  if (type === "age_group") {
    requireAdmin(actor);
    const id = newId("age");
    await db.run(
      `INSERT INTO partner_age_groups(id, name, sort_order, created_at, updated_at) VALUES (?, ?, ?, ?, ?)`,
      [id, name, sortOrder, createdAt, createdAt]
    );
    await audit(db, actor.user.id, id, "organization.create", "age_group", id, null, { name, sortOrder });
    return { id, type, name, sortOrder };
  }
  if (type === "group") {
    requireAdmin(actor);
    const ageGroupId = requiredId(input.ageGroupId, "age group");
    const parent = await db.get<Row>("SELECT id FROM partner_age_groups WHERE id = ? AND archived_at IS NULL", [ageGroupId]);
    if (!parent) throw new PartnerError("not_found", "Resource not found.", 404);
    const id = newId("grp");
    await db.run(
      `INSERT INTO partner_groups(id, age_group_id, name, sort_order, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [id, ageGroupId, name, sortOrder, createdAt, createdAt]
    );
    await audit(db, actor.user.id, ageGroupId, "organization.create", "group", id, null, { name, sortOrder });
    return { id, type, ageGroupId, name, sortOrder };
  }
  if (type === "unit") {
    const groupId = requiredId(input.groupId, "group");
    const group = await getGroup(db, groupId);
    if (!actor.isAppAdmin && !actor.managedGroupIds.includes(groupId)) {
      throw new PartnerError("not_found", "Resource not found.", 404);
    }
    const id = newId("unt");
    await db.run(
      `INSERT INTO partner_units(id, age_group_id, group_id, name, sort_order, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [id, group.age_group_id, groupId, name, sortOrder, createdAt, createdAt]
    );
    await audit(db, actor.user.id, String(group.age_group_id), "organization.create", "unit", id, null, {
      name,
      sortOrder,
      groupId,
    });
    return { id, type, ageGroupId: group.age_group_id, groupId, name, sortOrder };
  }
  throw new PartnerError("invalid_request", "Unknown organization type.");
}

export async function updateOrganization(
  actor: PartnerActor,
  input: { type?: unknown; id?: unknown; name?: unknown; sortOrder?: unknown }
) {
  const db = getPartnerDb();
  const id = requiredId(input.id, "organization id");
  const type = input.type;
  const table = type === "age_group" ? "partner_age_groups" : type === "group" ? "partner_groups" : type === "unit" ? "partner_units" : null;
  if (!table) throw new PartnerError("invalid_request", "Unknown organization type.");
  const existing = await db.get<Row>(`SELECT * FROM ${table} WHERE id = ?`, [id]);
  if (!existing) throw new PartnerError("not_found", "Resource not found.", 404);
  if (type !== "unit") requireAdmin(actor);
  if (type === "unit" && !actor.isAppAdmin && !actor.managedGroupIds.includes(String(existing.group_id))) {
    throw new PartnerError("not_found", "Resource not found.", 404);
  }
  const name = input.name === undefined ? String(existing.name) : cleanName(input.name);
  const sortOrder = input.sortOrder === undefined ? Number(existing.sort_order) : Number(input.sortOrder);
  if (!Number.isInteger(sortOrder)) throw new PartnerError("invalid_request", "Sort order must be a whole number.");
  await db.run(`UPDATE ${table} SET name = ?, sort_order = ?, updated_at = ? WHERE id = ?`, [name, sortOrder, now(), id]);
  const ageGroupId = type === "age_group" ? id : String(existing.age_group_id);
  await audit(db, actor.user.id, ageGroupId, "organization.update", String(type), id, {
    name: existing.name,
    sortOrder: existing.sort_order,
  }, { name, sortOrder });
  return { id, type, name, sortOrder };
}

export async function setOrganizationArchived(
  actor: PartnerActor,
  input: { type?: unknown; id?: unknown },
  archived: boolean
) {
  const db = getPartnerDb();
  const id = requiredId(input.id, "organization id");
  const type = input.type;
  const table = type === "age_group" ? "partner_age_groups" : type === "group" ? "partner_groups" : type === "unit" ? "partner_units" : null;
  if (!table) throw new PartnerError("invalid_request", "Unknown organization type.");
  const row = await db.get<Row>(`SELECT * FROM ${table} WHERE id = ?`, [id]);
  if (!row) throw new PartnerError("not_found", "Resource not found.", 404);
  if (type !== "unit") requireAdmin(actor);
  if (type === "unit" && !actor.isAppAdmin && !actor.managedGroupIds.includes(String(row.group_id))) {
    throw new PartnerError("not_found", "Resource not found.", 404);
  }
  const ageGroupId = type === "age_group" ? id : String(row.age_group_id);
  if (archived) {
    const conditions: Array<[string, unknown[]]> =
      type === "age_group"
        ? [
            ["SELECT id FROM partner_groups WHERE age_group_id = ? AND archived_at IS NULL LIMIT 1", [id]],
            ["SELECT id FROM partner_memberships WHERE age_group_id = ? AND active = 1 LIMIT 1", [id]],
          ]
        : type === "group"
          ? [
              ["SELECT id FROM partner_units WHERE group_id = ? AND archived_at IS NULL LIMIT 1", [id]],
              ["SELECT id FROM partner_memberships WHERE group_id = ? AND active = 1 LIMIT 1", [id]],
              ["SELECT id FROM partner_leader_appointments WHERE group_id = ? AND ended_at IS NULL LIMIT 1", [id]],
            ]
          : [
              ["SELECT id FROM partner_memberships WHERE unit_id = ? AND active = 1 LIMIT 1", [id]],
              ["SELECT id FROM partner_leader_appointments WHERE unit_id = ? AND ended_at IS NULL LIMIT 1", [id]],
            ];
    for (const [query, params] of conditions) {
      if (await db.get<Row>(query, params)) {
        throw new PartnerError("archive_blocked", "Move active members and leaders before archiving.", 409);
      }
    }
  } else {
    if (type === "group") {
      const parent = await db.get<Row>("SELECT id FROM partner_age_groups WHERE id = ? AND archived_at IS NULL", [row.age_group_id]);
      if (!parent) throw new PartnerError("restore_blocked", "Restore the parent age group first.", 409);
    }
    if (type === "unit") {
      const parent = await db.get<Row>("SELECT id FROM partner_groups WHERE id = ? AND archived_at IS NULL", [row.group_id]);
      if (!parent) throw new PartnerError("restore_blocked", "Restore the parent group first.", 409);
    }
  }
  const value = archived ? now() : null;
  await db.run(`UPDATE ${table} SET archived_at = ?, updated_at = ? WHERE id = ?`, [value, now(), id]);
  await audit(db, actor.user.id, ageGroupId, archived ? "organization.archive" : "organization.restore", String(type), id);
  return { id, type, archived };
}

export async function getMembers(
  actor: PartnerActor,
  filters: { ageGroupId: string; groupId?: string; unitId?: string }
) {
  requireAgeGroup(actor, filters.ageGroupId);
  const db = getPartnerDb();
  const params: unknown[] = [filters.ageGroupId];
  let where = "m.age_group_id = ? AND m.active = 1 AND p.active = 1";
  if (filters.groupId) {
    where += " AND m.group_id = ?";
    params.push(filters.groupId);
  }
  if (filters.unitId) {
    where += " AND m.unit_id = ?";
    params.push(filters.unitId);
  }
  const rows = await db.all<Row>(
    `SELECT m.id AS membership_id, m.user_id, m.role, m.age_group_id, m.group_id, m.unit_id,
            p.display_name, p.language, g.name AS group_name, u.name AS unit_name
       FROM partner_memberships m
       JOIN partner_profiles p ON p.id = m.user_id
       JOIN partner_groups g ON g.id = m.group_id
       LEFT JOIN partner_units u ON u.id = m.unit_id
      WHERE ${where}
      ORDER BY g.sort_order, u.sort_order, p.display_name`,
    params
  );
  const leaderPlanning = canSchedule(actor, filters.ageGroupId);
  return {
    members: rows.map((row) => ({
      id: row.user_id,
      membershipId: row.membership_id,
      displayName: row.display_name,
      role: row.role,
      group: { id: row.group_id, name: row.group_name },
      unit: row.unit_id ? { id: row.unit_id, name: row.unit_name } : null,
      ...(leaderPlanning ? { language: row.language } : {}),
    })),
  };
}

function invitationPlacementFromInput(input: Row): InvitationPlacement {
  const role = input.role;
  if (!PARTNER_ROLES.includes(role as PartnerRole) || role === "app_admin") {
    throw new PartnerError("invalid_role", "Invitations may create group leaders, unit leaders, or members.");
  }
  return {
    role: role as PartnerRole,
    ageGroupId: requiredId(input.ageGroupId, "age group"),
    groupId: requiredId(input.groupId, "group"),
    unitId: input.unitId ? requiredId(input.unitId, "unit") : null,
  };
}

async function validateInviteAuthority(
  db: PartnerSql,
  actor: PartnerActor,
  placement: InvitationPlacement,
  replacementAppointmentId: string | null
) {
  const group = await getGroup(db, placement.groupId!);
  if (group.age_group_id !== placement.ageGroupId) throw new PartnerError("invalid_placement", "Group is outside the age group.");
  if (placement.unitId) {
    const unit = await getUnit(db, placement.unitId);
    if (unit.group_id !== placement.groupId) throw new PartnerError("invalid_placement", "Unit is outside the group.");
  }
  if (placement.role === "unit_leader" && !placement.unitId) {
    throw new PartnerError("invalid_placement", "A unit leader invitation needs a unit.");
  }
  if (actor.isAppAdmin) return;
  if (placement.role === "group_leader") throw new PartnerError("not_found", "Resource not found.", 404);
  if (actor.managedGroupIds.includes(placement.groupId!)) return;
  if (
    placement.role === "member" &&
    placement.unitId &&
    actor.managedUnitIds.includes(placement.unitId)
  ) return;
  if (replacementAppointmentId) throw new PartnerError("not_found", "Resource not found.", 404);
  throw new PartnerError("not_found", "Resource not found.", 404);
}

async function createInvitationRecord(
  db: PartnerSql,
  actor: PartnerActor,
  placement: InvitationPlacement,
  intendedRecipient: string | null,
  expiresInHours: number,
  replacementAppointmentId: string | null
) {
  await validateInviteAuthority(db, actor, placement, replacementAppointmentId);
  if (expiresInHours < 1 || expiresInHours > 168) {
    throw new PartnerError("invalid_expiry", "Invitation expiry must be between 1 hour and 7 days.");
  }
  if (placement.role !== "member" && !replacementAppointmentId) {
    const scopeColumn = placement.role === "group_leader" ? "group_id" : "unit_id";
    const scopeId = placement.role === "group_leader" ? placement.groupId : placement.unitId;
    const active = await db.get<Row>(
      `SELECT id FROM partner_leader_appointments WHERE ${scopeColumn} = ? AND role = ? AND ended_at IS NULL`,
      [scopeId, placement.role]
    );
    if (active) throw new PartnerError("leader_exists", "Use leader replacement for an occupied leadership role.", 409);
  }
  const token = newOpaqueToken();
  const id = newId("inv");
  const createdAt = now();
  const expiresAt = new Date(Date.now() + expiresInHours * 60 * 60 * 1000).toISOString();
  await db.run(
    `INSERT INTO partner_invitations
      (id, token_hash, intended_recipient_hash, inviter_user_id, role, age_group_id, group_id, unit_id,
       replacement_appointment_id, expires_at, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      id,
      hashSecret(token),
      intendedRecipient ? recipientHash(intendedRecipient) : null,
      actor.user.id,
      placement.role,
      placement.ageGroupId,
      placement.groupId,
      placement.unitId,
      replacementAppointmentId,
      expiresAt,
      createdAt,
    ]
  );
  await audit(db, actor.user.id, placement.ageGroupId, "invitation.create", "invitation", id, null, {
    role: placement.role,
    groupId: placement.groupId,
    unitId: placement.unitId,
    expiresAt,
    replacementAppointmentId,
  });
  return {
    invitation: {
      id,
      role: placement.role,
      ageGroupId: placement.ageGroupId,
      groupId: placement.groupId,
      unitId: placement.unitId,
      expiresAt,
      status: "pending",
    },
    token,
    acceptPath: `/partner/join/${token}`,
  };
}

export async function createInvitation(actor: PartnerActor, input: Row) {
  const placement = invitationPlacementFromInput(input);
  const intendedRecipient = typeof input.intendedRecipient === "string" && input.intendedRecipient.trim()
    ? input.intendedRecipient
    : null;
  const replacement = input.replacementForAppointmentId
    ? requiredId(input.replacementForAppointmentId, "replacement appointment")
    : null;
  if (replacement && !actor.isAppAdmin) {
    const appointment = await getPartnerDb().get<Row>(
      "SELECT * FROM partner_leader_appointments WHERE id = ? AND ended_at IS NULL",
      [replacement]
    );
    if (!appointment || appointment.role === "group_leader" || !actor.managedGroupIds.includes(String(appointment.group_id))) {
      throw new PartnerError("not_found", "Resource not found.", 404);
    }
  }
  return createInvitationRecord(
    getPartnerDb(),
    actor,
    placement,
    intendedRecipient,
    Number(input.expiresInHours ?? DEFAULT_INVITE_HOURS),
    replacement
  );
}

export async function listInvitations(actor: PartnerActor, ageGroupId?: string) {
  const db = getPartnerDb();
  if (ageGroupId) requireAgeGroup(actor, ageGroupId);
  const conditions: string[] = [];
  const params: unknown[] = [];
  if (ageGroupId) {
    conditions.push("i.age_group_id = ?");
    params.push(ageGroupId);
  }
  if (!actor.isAppAdmin) {
    const scopeParts: string[] = ["i.inviter_user_id = ?"];
    params.push(actor.user.id);
    if (actor.managedGroupIds.length > 0) {
      scopeParts.push(`i.group_id IN (${actor.managedGroupIds.map(() => "?").join(",")})`);
      params.push(...actor.managedGroupIds);
    }
    if (actor.managedUnitIds.length > 0) {
      scopeParts.push(`i.unit_id IN (${actor.managedUnitIds.map(() => "?").join(",")})`);
      params.push(...actor.managedUnitIds);
    }
    conditions.push(`(${scopeParts.join(" OR ")})`);
  }
  const rows = await db.all<Row>(
    `SELECT i.id, i.role, i.age_group_id, i.group_id, i.unit_id, i.expires_at, i.created_at,
            i.accepted_at, i.revoked_at, i.intended_recipient_hash,
            ag.name AS age_group_name, g.name AS group_name, u.name AS unit_name,
            p.display_name AS inviter_name
       FROM partner_invitations i
       JOIN partner_age_groups ag ON ag.id = i.age_group_id
       JOIN partner_groups g ON g.id = i.group_id
       LEFT JOIN partner_units u ON u.id = i.unit_id
       JOIN partner_profiles p ON p.id = i.inviter_user_id
      ${conditions.length ? `WHERE ${conditions.join(" AND ")}` : ""}
      ORDER BY i.created_at DESC LIMIT 200`,
    params
  );
  const current = now();
  return {
    invitations: rows.map((row) => ({
      id: row.id,
      role: row.role,
      placement: {
        ageGroup: { id: row.age_group_id, name: row.age_group_name },
        group: { id: row.group_id, name: row.group_name },
        unit: row.unit_id ? { id: row.unit_id, name: row.unit_name } : null,
      },
      inviterDisplayName: row.inviter_name,
      recipientVerificationRequired: Boolean(row.intended_recipient_hash),
      expiresAt: row.expires_at,
      createdAt: row.created_at,
      status: row.accepted_at
        ? "accepted"
        : row.revoked_at
          ? "revoked"
          : String(row.expires_at) <= current
            ? "expired"
            : "pending",
    })),
  };
}

async function invitationPreviewRow(db: PartnerSql, tokenHash: string): Promise<Row | undefined> {
  return db.get<Row>(
    `SELECT i.*, ag.name AS age_group_name, g.name AS group_name, u.name AS unit_name,
            p.display_name AS inviter_name
       FROM partner_invitations i
       JOIN partner_age_groups ag ON ag.id = i.age_group_id AND ag.archived_at IS NULL
       JOIN partner_groups g ON g.id = i.group_id AND g.archived_at IS NULL
       LEFT JOIN partner_units u ON u.id = i.unit_id AND u.archived_at IS NULL
       JOIN partner_profiles p ON p.id = i.inviter_user_id AND p.active = 1
      WHERE i.token_hash = ? AND i.accepted_at IS NULL AND i.revoked_at IS NULL AND i.expires_at > ?`,
    [tokenHash, now()]
  );
}

async function requireInvitationStillAuthorized(db: PartnerSql, invite: Row): Promise<void> {
  const inviter = await actorForUser(db, String(invite.inviter_user_id));
  if (!inviter) throw new PartnerError("not_found", "Invitation not found.", 404);
  await validateInviteAuthority(
    db,
    inviter,
    {
      role: invite.role as PartnerRole,
      ageGroupId: String(invite.age_group_id),
      groupId: String(invite.group_id),
      unitId: invite.unit_id ? String(invite.unit_id) : null,
    },
    invite.replacement_appointment_id ? String(invite.replacement_appointment_id) : null
  );
}

export async function previewInvitation(token: string) {
  if (token.length < 32 || token.length > 100) throw new PartnerError("not_found", "Invitation not found.", 404);
  const row = await invitationPreviewRow(getPartnerDb(), hashSecret(token));
  if (!row || (row.unit_id && !row.unit_name)) throw new PartnerError("not_found", "Invitation not found.", 404);
  await requireInvitationStillAuthorized(getPartnerDb(), row);
  return {
    invitation: {
      role: row.role,
      ageGroupName: row.age_group_name,
      groupName: row.group_name,
      unitName: row.unit_name ?? null,
      inviterName: row.inviter_name,
      inviterDisplayName: row.inviter_name,
      placement: {
        ageGroup: { id: row.age_group_id, name: row.age_group_name },
        group: { id: row.group_id, name: row.group_name },
        unit: row.unit_id ? { id: row.unit_id, name: row.unit_name } : null,
      },
      expiresAt: row.expires_at,
      recipientVerificationRequired: Boolean(row.intended_recipient_hash),
    },
  };
}

export async function acceptInvitation(token: string, input: Row) {
  const displayName = cleanName(input.displayName);
  const db = getPartnerDb();
  return db.transaction(async (tx) => {
    const invite = await invitationPreviewRow(tx, hashSecret(token));
    if (!invite || (invite.unit_id && !invite.unit_name)) throw new PartnerError("not_found", "Invitation not found.", 404);
    await requireInvitationStillAuthorized(tx, invite);
    if (invite.intended_recipient_hash) {
      if (typeof input.intendedRecipient !== "string" || recipientHash(input.intendedRecipient) !== invite.intended_recipient_hash) {
        throw new PartnerError("not_found", "Invitation not found.", 404);
      }
    }
    const acceptedAt = now();
    const identityHash = typeof input.intendedRecipient === "string" ? recipientHash(input.intendedRecipient) : null;
    const identity = identityHash ? await tx.get<Row>("SELECT user_id FROM partner_identities WHERE recipient_hash = ?", [identityHash]) : undefined;
    const userId = identity ? String(identity.user_id) : newId("usr");
    const existingMembership = identity ? await tx.get<Row>("SELECT * FROM partner_memberships WHERE user_id = ? AND active = 1", [userId]) : undefined;
    const membershipId = existingMembership ? String(existingMembership.id) : newId("mem");
    if (existingMembership && (existingMembership.age_group_id !== invite.age_group_id || existingMembership.group_id !== invite.group_id)) {
      throw new PartnerError("placement_conflict", "This person already belongs to another group. An app admin must move them first.", 409);
    }
    const activeAppointment = existingMembership ? await tx.get<Row>("SELECT * FROM partner_leader_appointments WHERE membership_id = ? AND ended_at IS NULL", [membershipId]) : undefined;
    if (existingMembership?.role === "member" && invite.role === "member" && existingMembership.unit_id !== invite.unit_id) {
      throw new PartnerError("placement_conflict", "This person is already placed in another unit. Use the member move workflow.", 409);
    }
    if (activeAppointment && activeAppointment.id !== invite.replacement_appointment_id) {
      throw new PartnerError("leadership_conflict", "This person already has an active leadership assignment. Use the leader replacement workflow.", 409);
    }
    if (existingMembership && existingMembership.role !== "member" && invite.role === "member") {
      throw new PartnerError("leadership_conflict", "A leader cannot be changed by a member invitation.", 409);
    }
    if (!identity) {
      await tx.run(`INSERT INTO partner_profiles(id, display_name, language, active, created_at, updated_at) VALUES (?, ?, 'en', 1, ?, ?)`, [userId, displayName, acceptedAt, acceptedAt]);
      if (identityHash) await tx.run("INSERT INTO partner_identities(recipient_hash, user_id, created_at) VALUES (?, ?, ?)", [identityHash, userId, acceptedAt]);
    }
    if (existingMembership) {
      await tx.run("UPDATE partner_memberships SET role = ?, unit_id = ? WHERE id = ? AND active = 1", [invite.role, invite.unit_id ?? existingMembership.unit_id, membershipId]);
    } else {
      await tx.run(
        `INSERT INTO partner_memberships
          (id, user_id, role, age_group_id, group_id, unit_id, active, started_at, created_by)
         VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?)`,
        [membershipId, userId, invite.role, invite.age_group_id, invite.group_id, invite.unit_id, acceptedAt, invite.inviter_user_id]
      );
    }
    let appointmentId: string | null = null;
    if (invite.role === "group_leader" || invite.role === "unit_leader") {
      if (invite.replacement_appointment_id) {
        const old = await tx.get<Row>(
          `SELECT * FROM partner_leader_appointments
           WHERE id = ? AND ended_at IS NULL AND role = ? AND age_group_id = ? AND group_id = ?`,
          [invite.replacement_appointment_id, invite.role, invite.age_group_id, invite.group_id]
        );
        if (!old || (invite.role === "unit_leader" && old.unit_id !== invite.unit_id)) {
          throw new PartnerError("not_found", "Invitation not found.", 404);
        }
        await tx.run(
          `UPDATE partner_leader_appointments SET ended_at = ?, ended_by = ? WHERE id = ?`,
          [acceptedAt, invite.inviter_user_id, old.id]
        );
        await tx.run(
          `UPDATE partner_memberships SET role = 'member', ended_at = NULL WHERE id = ?`,
          [old.membership_id]
        );
      }
      appointmentId = newId("apt");
      await tx.run(
        `INSERT INTO partner_leader_appointments
          (id, membership_id, user_id, role, age_group_id, group_id, unit_id, started_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          appointmentId,
          membershipId,
          userId,
          invite.role,
          invite.age_group_id,
          invite.group_id,
          invite.unit_id,
          acceptedAt,
        ]
      );
      if (invite.replacement_appointment_id) {
        await tx.run("UPDATE partner_leader_appointments SET replaced_by_id = ? WHERE id = ?", [
          appointmentId,
          invite.replacement_appointment_id,
        ]);
      }
    }
    const used = await tx.run(
      `UPDATE partner_invitations SET accepted_at = ?, accepted_by_user_id = ?
       WHERE id = ? AND accepted_at IS NULL AND revoked_at IS NULL`,
      [acceptedAt, userId, invite.id]
    );
    if (used.changes !== 1) throw new PartnerError("not_found", "Invitation not found.", 404);
    await audit(tx, userId, String(invite.age_group_id), "invitation.accept", "invitation", String(invite.id), null, {
      membershipId,
      appointmentId,
    });
    const session = await createSession(tx, userId);
    return {
      session,
      membership: {
        id: membershipId,
        role: invite.role,
        ageGroupId: invite.age_group_id,
        groupId: invite.group_id,
        unitId: invite.unit_id,
      },
      placement: {
        ageGroup: { id: invite.age_group_id, name: invite.age_group_name },
        group: { id: invite.group_id, name: invite.group_name },
        unit: invite.unit_id ? { id: invite.unit_id, name: invite.unit_name } : null,
      },
    };
  });
}

async function invitationForManagement(actor: PartnerActor, invitationId: string): Promise<Row> {
  const row = await getPartnerDb().get<Row>("SELECT * FROM partner_invitations WHERE id = ?", [invitationId]);
  if (!row) throw new PartnerError("not_found", "Resource not found.", 404);
  const allowed = actor.isAppAdmin ||
    (row.role === "unit_leader" && actor.managedGroupIds.includes(String(row.group_id))) ||
    (row.role === "member" && (
      row.inviter_user_id === actor.user.id ||
      actor.managedGroupIds.includes(String(row.group_id)) ||
      (row.unit_id && actor.managedUnitIds.includes(String(row.unit_id)))
    ));
  if (!allowed) throw new PartnerError("not_found", "Resource not found.", 404);
  return row;
}

export async function revokeInvitation(actor: PartnerActor, invitationIdValue: unknown) {
  const invitationId = requiredId(invitationIdValue, "invitation");
  const row = await invitationForManagement(actor, invitationId);
  if (row.accepted_at || row.revoked_at) throw new PartnerError("invite_not_pending", "Invitation is no longer pending.", 409);
  await getPartnerDb().run(
    "UPDATE partner_invitations SET revoked_at = ?, revoked_by_user_id = ? WHERE id = ? AND revoked_at IS NULL",
    [now(), actor.user.id, invitationId]
  );
  await audit(getPartnerDb(), actor.user.id, String(row.age_group_id), "invitation.revoke", "invitation", invitationId);
  return { id: invitationId, status: "revoked" };
}

export async function resendInvitation(actor: PartnerActor, invitationIdValue: unknown) {
  const invitationId = requiredId(invitationIdValue, "invitation");
  const row = await invitationForManagement(actor, invitationId);
  if (row.accepted_at || row.revoked_at) throw new PartnerError("invite_not_pending", "Invitation is no longer pending.", 409);
  return getPartnerDb().transaction(async (tx) => {
    await tx.run(
      "UPDATE partner_invitations SET revoked_at = ?, revoked_by_user_id = ? WHERE id = ? AND revoked_at IS NULL",
      [now(), actor.user.id, invitationId]
    );
    const result = await createInvitationRecord(
      tx,
      actor,
      {
        role: row.role as PartnerRole,
        ageGroupId: String(row.age_group_id),
        groupId: String(row.group_id),
        unitId: row.unit_id ? String(row.unit_id) : null,
      },
      null,
      DEFAULT_INVITE_HOURS,
      row.replacement_appointment_id ? String(row.replacement_appointment_id) : null
    );
    if (row.intended_recipient_hash) {
      await tx.run("UPDATE partner_invitations SET intended_recipient_hash = ? WHERE id = ?", [
        row.intended_recipient_hash,
        result.invitation.id,
      ]);
    }
    await audit(tx, actor.user.id, String(row.age_group_id), "invitation.resend", "invitation", invitationId, null, {
      replacementInvitationId: result.invitation.id,
    });
    return result;
  });
}

export async function replaceLeader(actor: PartnerActor, input: Row) {
  const appointmentId = requiredId(input.appointmentId, "appointment");
  const db = getPartnerDb();
  const appointment = await db.get<Row>(
    "SELECT * FROM partner_leader_appointments WHERE id = ? AND ended_at IS NULL",
    [appointmentId]
  );
  if (!appointment) throw new PartnerError("not_found", "Resource not found.", 404);
  if (appointment.role === "group_leader") requireAdmin(actor);
  if (
    appointment.role === "unit_leader" &&
    !actor.isAppAdmin &&
    !actor.managedGroupIds.includes(String(appointment.group_id))
  ) throw new PartnerError("not_found", "Resource not found.", 404);
  return createInvitationRecord(
    db,
    actor,
    {
      role: appointment.role as PartnerRole,
      ageGroupId: String(appointment.age_group_id),
      groupId: String(appointment.group_id),
      unitId: appointment.unit_id ? String(appointment.unit_id) : null,
    },
    typeof input.intendedRecipient === "string" ? input.intendedRecipient : null,
    Number(input.expiresInHours ?? DEFAULT_INVITE_HOURS),
    appointmentId
  );
}

export async function appointGroupLeader(actor: PartnerActor, input: Row) {
  requireAdmin(actor);
  const groupId = requiredId(input.groupId, "group");
  const userId = requiredId(input.memberId, "member");
  const replaceCurrent = input.replaceCurrent === true;
  const db = getPartnerDb();
  const group = await getGroup(db, groupId);
  const membership = await db.get<Row>(
    `SELECT * FROM partner_memberships
      WHERE user_id = ? AND group_id = ? AND age_group_id = ? AND active = 1`,
    [userId, groupId, group.age_group_id]
  );
  if (!membership || membership.role === "app_admin") throw new PartnerError("not_found", "Resource not found.", 404);

  return db.transaction(async (tx) => {
    const current = await tx.get<Row>(
      `SELECT * FROM partner_leader_appointments
        WHERE group_id = ? AND role = 'group_leader' AND ended_at IS NULL`,
      [groupId]
    );
    if (current?.user_id === userId) return { id: current.id, userId, groupId, unchanged: true };
    if (current && !replaceCurrent) throw new PartnerError("leader_exists", "Confirm that you want to replace the current group leader.", 409);

    const startedAt = now();
    if (current) {
      await tx.run("UPDATE partner_leader_appointments SET ended_at = ?, ended_by = ? WHERE id = ? AND ended_at IS NULL", [startedAt, actor.user.id, current.id]);
      await tx.run("UPDATE partner_memberships SET role = 'member' WHERE id = ? AND active = 1", [current.membership_id]);
    }
    await tx.run("UPDATE partner_memberships SET role = 'group_leader' WHERE id = ? AND active = 1", [membership.id]);
    const appointmentId = newId("apt");
    await tx.run(
      `INSERT INTO partner_leader_appointments
        (id, membership_id, user_id, role, age_group_id, group_id, unit_id, started_at)
       VALUES (?, ?, ?, 'group_leader', ?, ?, NULL, ?)`,
      [appointmentId, membership.id, userId, group.age_group_id, groupId, startedAt]
    );
    if (current) await tx.run("UPDATE partner_leader_appointments SET replaced_by_id = ? WHERE id = ?", [appointmentId, current.id]);
    await audit(tx, actor.user.id, String(group.age_group_id), current ? "leader.replace_direct" : "leader.appoint", "leader_appointment", appointmentId, current ? { appointmentId: current.id, userId: current.user_id } : null, { userId, groupId });
    return { id: appointmentId, userId, groupId, replacedAppointmentId: current?.id ?? null };
  });
}

export async function endLeaderAppointment(actor: PartnerActor, appointmentIdValue: unknown) {
  const appointmentId = requiredId(appointmentIdValue, "appointment");
  const db = getPartnerDb();
  const appointment = await db.get<Row>(
    "SELECT * FROM partner_leader_appointments WHERE id = ? AND ended_at IS NULL",
    [appointmentId]
  );
  if (!appointment) throw new PartnerError("not_found", "Resource not found.", 404);
  if (appointment.role === "group_leader") requireAdmin(actor);
  if (
    appointment.role === "unit_leader" &&
    !actor.isAppAdmin &&
    !actor.managedGroupIds.includes(String(appointment.group_id))
  ) throw new PartnerError("not_found", "Resource not found.", 404);
  const endedAt = now();
  await db.transaction(async (tx) => {
    await tx.run(
      "UPDATE partner_leader_appointments SET ended_at = ?, ended_by = ? WHERE id = ? AND ended_at IS NULL",
      [endedAt, actor.user.id, appointmentId]
    );
    await tx.run("UPDATE partner_memberships SET role = 'member' WHERE id = ? AND active = 1", [appointment.membership_id]);
    await audit(tx, actor.user.id, String(appointment.age_group_id), "leader.end", "leader_appointment", appointmentId);
  });
  return { id: appointmentId, endedAt };
}

async function membershipForManagement(actor: PartnerActor, membershipId: string): Promise<Row> {
  const row = await getPartnerDb().get<Row>(
    `SELECT m.*, p.display_name FROM partner_memberships m JOIN partner_profiles p ON p.id = m.user_id WHERE m.id = ?`,
    [membershipId]
  );
  if (!row) throw new PartnerError("not_found", "Resource not found.", 404);
  const allowed = actor.isAppAdmin ||
    (actor.managedGroupIds.includes(String(row.group_id)) && (row.role === "member" || row.role === "unit_leader")) ||
    (row.role === "member" && row.unit_id && actor.managedUnitIds.includes(String(row.unit_id)));
  if (!allowed || row.role === "app_admin") throw new PartnerError("not_found", "Resource not found.", 404);
  return row;
}

export async function moveMembership(actor: PartnerActor, membershipIdValue: unknown, input: Row) {
  const membershipId = requiredId(membershipIdValue, "membership");
  const current = await membershipForManagement(actor, membershipId);
  const ageGroupId = requiredId(input.ageGroupId, "age group");
  const groupId = requiredId(input.groupId, "group");
  const unitId = input.unitId ? requiredId(input.unitId, "unit") : null;
  const db = getPartnerDb();
  const group = await getGroup(db, groupId);
  if (group.age_group_id !== ageGroupId) throw new PartnerError("invalid_placement", "Group is outside the age group.");
  if (unitId) {
    const unit = await getUnit(db, unitId);
    if (unit.group_id !== groupId) throw new PartnerError("invalid_placement", "Unit is outside the group.");
  }
  const crossGroup = current.group_id !== groupId || current.age_group_id !== ageGroupId;
  if (!actor.isAppAdmin && (crossGroup || !actor.managedGroupIds.includes(groupId))) {
    throw new PartnerError("not_found", "Resource not found.", 404);
  }
  const future = await db.all<Row>(
    `SELECT DISTINCT a.id, a.date FROM partner_assignments a
     JOIN partner_assignment_members am ON am.assignment_id = a.id
     WHERE am.user_id = ? AND am.active = 1 AND a.status <> 'cancelled' AND a.date >= ?`,
    [current.user_id, now().slice(0, 10)]
  );
  const appointment = await db.get<Row>(
    "SELECT id FROM partner_leader_appointments WHERE membership_id = ? AND ended_at IS NULL",
    [membershipId]
  );
  const impact = { futureAssignments: future.length, activeLeadership: Boolean(appointment), crossGroup };
  if (input.preview === true) return { preview: true, impact };
  if (appointment) throw new PartnerError("move_blocked", "Replace or end this leader appointment first.", 409);
  if (current.age_group_id !== ageGroupId && future.length > 0) {
    throw new PartnerError("move_blocked", "Resolve future assignments before moving to another age group.", 409);
  }
  await db.transaction(async (tx) => {
    await tx.run(
      "UPDATE partner_memberships SET age_group_id = ?, group_id = ?, unit_id = ? WHERE id = ? AND active = 1",
      [ageGroupId, groupId, unitId, membershipId]
    );
    if (current.age_group_id === ageGroupId) {
      await tx.run(
        `UPDATE partner_assignment_members
         SET group_id_snapshot = ?, unit_id_snapshot = ?
         WHERE user_id = ? AND active = 1 AND assignment_id IN
           (SELECT id FROM partner_assignments WHERE date >= ? AND status <> 'cancelled')`,
        [groupId, unitId, current.user_id, now().slice(0, 10)]
      );
    }
    await audit(tx, actor.user.id, ageGroupId, "membership.move", "membership", membershipId, {
      ageGroupId: current.age_group_id,
      groupId: current.group_id,
      unitId: current.unit_id,
    }, { ageGroupId, groupId, unitId, impact });
  });
  return { id: membershipId, ageGroupId, groupId, unitId, impact };
}

export async function setMembershipActive(actor: PartnerActor, membershipIdValue: unknown, active: boolean, reason?: unknown) {
  const membershipId = requiredId(membershipIdValue, "membership");
  const current = await membershipForManagement(actor, membershipId);
  const db = getPartnerDb();
  const changedAt = now();
  await db.transaction(async (tx) => {
    await tx.run(
      "UPDATE partner_memberships SET active = ?, ended_at = ? WHERE id = ?",
      [active ? 1 : 0, active ? null : changedAt, membershipId]
    );
    await tx.run("UPDATE partner_profiles SET active = ?, updated_at = ? WHERE id = ?", [
      active ? 1 : 0,
      changedAt,
      current.user_id,
    ]);
    if (!active) {
      await tx.run("UPDATE partner_sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL", [
        changedAt,
        current.user_id,
      ]);
      await tx.run(
        `UPDATE partner_leader_appointments SET ended_at = ?, ended_by = ?
         WHERE membership_id = ? AND ended_at IS NULL`,
        [changedAt, actor.user.id, membershipId]
      );
      const assignments = await tx.all<Row>(
        `SELECT DISTINCT a.id FROM partner_assignments a
         JOIN partner_assignment_members am ON am.assignment_id = a.id
         WHERE am.user_id = ? AND am.active = 1 AND a.status <> 'cancelled' AND a.date >= ?`,
        [current.user_id, changedAt.slice(0, 10)]
      );
      await tx.run(
        `UPDATE partner_assignment_members SET active = 0, ended_at = ?
         WHERE user_id = ? AND active = 1 AND assignment_id IN
           (SELECT id FROM partner_assignments WHERE date >= ? AND status <> 'cancelled')`,
        [changedAt, current.user_id, changedAt.slice(0, 10)]
      );
      for (const assignment of assignments) {
        await tx.run(
          "UPDATE partner_assignments SET status = 'changed', version = version + 1, updated_at = ? WHERE id = ?",
          [changedAt, assignment.id]
        );
      }
    }
    await audit(tx, actor.user.id, String(current.age_group_id), active ? "membership.restore" : "membership.deactivate", "membership", membershipId, null, {
      reason: typeof reason === "string" ? reason.slice(0, 300) : null,
    });
  });
  return { id: membershipId, active };
}

function assertDateAndSlot(date: unknown, slot: unknown): { date: string; slot: string } {
  if (typeof date !== "string" || !isValidDate(date) || !isPreachingDay(date)) {
    throw new PartnerError("invalid_date", "Date must be a Monday–Thursday preaching date.");
  }
  if (typeof slot !== "string" || !SLOT_KEYS.includes(slot)) {
    throw new PartnerError("invalid_slot", "Time must be a valid 30-minute Prime Time slot.");
  }
  return { date, slot };
}

export async function setAvailability(actor: PartnerActor, input: Row) {
  const { date, slot } = assertDateAndSlot(input.date, input.slot);
  if (!AVAILABILITY_STATUSES.includes(input.status as AvailabilityStatus)) {
    throw new PartnerError("invalid_status", "Unknown availability status.");
  }
  let membership = actor.memberships.find((m) => m.userId === actor.user.id && m.role !== "app_admin");
  let targetUserId = actor.user.id;
  if (input.memberId && input.memberId !== actor.user.id) {
    targetUserId = requiredId(input.memberId, "member");
    const target = await getPartnerDb().get<Row>(
      "SELECT * FROM partner_memberships WHERE user_id = ? AND active = 1",
      [targetUserId]
    );
    if (!target) throw new PartnerError("not_found", "Resource not found.", 404);
    const allowed =
      actor.isAppAdmin ||
      (canSchedule(actor, String(target.age_group_id)) && Boolean(input.recordedReason)) ||
      (target.unit_id && actor.managedUnitIds.includes(String(target.unit_id)) && Boolean(input.recordedReason));
    if (!allowed) throw new PartnerError("not_found", "Resource not found.", 404);
    membership = mapMembership(target);
  }
  if (!membership?.ageGroupId) throw new PartnerError("not_allowed", "No member scope is available.", 403);
  const note = typeof input.note === "string" ? input.note.trim().slice(0, 500) || null : null;
  const recordedReason = typeof input.recordedReason === "string" ? input.recordedReason.trim().slice(0, 300) || null : null;
  const db = getPartnerDb();
  const id = newId("avl");
  const updatedAt = now();
  await db.run(
    `INSERT INTO partner_availability
      (id, user_id, age_group_id, date, slot, status, private_note, recorded_by_user_id, recorded_reason, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(user_id, date, slot) DO UPDATE SET
       status = excluded.status,
       private_note = excluded.private_note,
       recorded_by_user_id = excluded.recorded_by_user_id,
       recorded_reason = excluded.recorded_reason,
       updated_at = excluded.updated_at`,
    [id, targetUserId, membership.ageGroupId, date, slot, input.status, note, actor.user.id, recordedReason, updatedAt]
  );
  await audit(db, actor.user.id, membership.ageGroupId, "availability.set", "availability", targetUserId, null, {
    date,
    slot,
    status: input.status,
    recordedForAnother: targetUserId !== actor.user.id,
  });
  return { memberId: targetUserId, date, slot, status: input.status, updatedAt };
}

function mondayOf(date: string): string {
  const parsed = new Date(`${date}T12:00:00Z`);
  const day = parsed.getUTCDay();
  const offset = day === 0 ? -6 : 1 - day;
  parsed.setUTCDate(parsed.getUTCDate() + offset);
  return parsed.toISOString().slice(0, 10);
}

export async function createPlanningWeek(actor: PartnerActor, input: Row) {
  const ageGroupId = requiredId(input.ageGroupId, "age group");
  const weekStart = typeof input.weekStart === "string" ? input.weekStart : "";
  requireSchedule(actor, ageGroupId);
  if (!isValidDate(weekStart) || mondayOf(weekStart) !== weekStart) {
    throw new PartnerError("invalid_week", "Planning week must start on a Monday.");
  }
  const db = getPartnerDb();
  let row = await db.get<Row>(
    "SELECT * FROM partner_planning_weeks WHERE age_group_id = ? AND week_start = ?",
    [ageGroupId, weekStart]
  );
  if (!row) {
    const id = newId("wek");
    const createdAt = now();
    await db.run(
      `INSERT INTO partner_planning_weeks
        (id, age_group_id, week_start, state, revision, created_at, updated_at)
       VALUES (?, ?, ?, 'open', 1, ?, ?) ON CONFLICT(age_group_id, week_start) DO NOTHING`,
      [id, ageGroupId, weekStart, createdAt, createdAt]
    );
    row = await db.get<Row>(
      "SELECT * FROM partner_planning_weeks WHERE age_group_id = ? AND week_start = ?",
      [ageGroupId, weekStart]
    );
    if (row?.id === id) await audit(db, actor.user.id, ageGroupId, "planning_week.create", "planning_week", id);
  }
  if (!row) throw new PartnerError("create_failed", "Could not create the planning week.", 500);
  return { planningWeek: planningWeekDto(row) };
}

function planningWeekDto(row: Row) {
  return {
    id: row.id,
    ageGroupId: row.age_group_id,
    weekStart: row.week_start,
    state: row.state,
    revision: row.revision,
    publishedRevision: row.published_revision ?? null,
    publishedAt: row.published_at ?? null,
  };
}

function assertAssignmentTime(date: string, startTime: string, endTime: string, weekStart: string) {
  if (!isValidDate(date) || !isPreachingDay(date) || mondayOf(date) !== weekStart) {
    throw new PartnerError("invalid_date", "Assignment date must be Monday–Thursday in this planning week.");
  }
  const timePattern = /^([01]\d|2[0-3]):[0-5]\d$/;
  if (!timePattern.test(startTime) || !timePattern.test(endTime) || startTime < "16:00" || endTime > "20:00" || startTime >= endTime) {
    throw new PartnerError("invalid_time", "Assignment time must be a valid range between 4:00 PM and 8:00 PM.");
  }
  const minutes = (value: string) => Number(value.slice(0, 2)) * 60 + Number(value.slice(3));
  if (minutes(startTime) % 30 !== 0 || minutes(endTime) % 30 !== 0) {
    throw new PartnerError("invalid_time", "Assignment times must use 30-minute boundaries.");
  }
}

function slotsForRange(startTime: string, endTime: string): string[] {
  const values: string[] = [];
  let cursor = Number(startTime.slice(0, 2)) * 60 + Number(startTime.slice(3));
  const end = Number(endTime.slice(0, 2)) * 60 + Number(endTime.slice(3));
  while (cursor < end) {
    values.push(`${String(Math.floor(cursor / 60)).padStart(2, "0")}:${String(cursor % 60).padStart(2, "0")}`);
    cursor += 30;
  }
  return values;
}

async function validateAssignment(
  db: PartnerSql,
  actor: PartnerActor,
  input: AssignmentInput,
  excludeAssignmentId?: string
) {
  const week = await db.get<Row>("SELECT * FROM partner_planning_weeks WHERE id = ?", [input.planningWeekId]);
  if (!week) throw new PartnerError("not_found", "Resource not found.", 404);
  const ageGroupId = String(week.age_group_id);
  requireSchedule(actor, ageGroupId);
  if (week.state === "closed") throw new PartnerError("week_closed", "This planning week is closed.", 409);
  assertAssignmentTime(input.date, input.startTime, input.endTime, String(week.week_start));
  const memberIds = [...new Set(input.memberIds)];
  if (memberIds.length < 2) throw new PartnerError("needs_partner", "An assignment needs at least two people.");
  if (memberIds.length > 2 && !input.exceptionReason?.trim()) {
    throw new PartnerError("exception_reason_required", "A group of three or more needs a recorded reason.");
  }
  if (input.locationId !== null) {
    const location = await db.get<Row>("SELECT id FROM locations WHERE id = ? AND active = TRUE", [input.locationId]);
    if (!location) throw new PartnerError("invalid_location", "Choose an active preaching location.");
  }
  const memberships: Row[] = [];
  for (const userId of memberIds) {
    const membership = await db.get<Row>(
      `SELECT m.* FROM partner_memberships m JOIN partner_profiles p ON p.id = m.user_id
       WHERE m.user_id = ? AND m.age_group_id = ? AND m.active = 1 AND p.active = 1`,
      [userId, ageGroupId]
    );
    if (!membership) throw new PartnerError("member_out_of_scope", "Every assigned member must be active in the same age group.", 409);
    memberships.push(membership);
  }
  const placeholders = memberIds.map(() => "?").join(",");
  const overlap = await db.get<Row>(
    `SELECT a.id FROM partner_assignments a
     JOIN partner_assignment_members am ON am.assignment_id = a.id AND am.active = 1
     WHERE am.user_id IN (${placeholders}) AND a.date = ? AND a.status <> 'cancelled'
       AND a.start_time < ? AND a.end_time > ?${excludeAssignmentId ? " AND a.id <> ?" : ""}
     LIMIT 1`,
    [...memberIds, input.date, input.endTime, input.startTime, ...(excludeAssignmentId ? [excludeAssignmentId] : [])]
  );
  if (overlap) throw new PartnerError("assignment_conflict", "A selected member is already assigned during this time.", 409);
  const slots = slotsForRange(input.startTime, input.endTime);
  const warnings: Array<{ memberId: string; code: string }> = [];
  for (const userId of memberIds) {
    const rows = await db.all<Row>(
      `SELECT slot, status FROM partner_availability WHERE user_id = ? AND date = ? AND slot IN (${slots.map(() => "?").join(",")})`,
      [userId, input.date, ...slots]
    );
    const statuses = new Map(rows.map((row) => [String(row.slot), String(row.status)]));
    if (slots.some((slot) => statuses.get(slot) === "unavailable")) {
      throw new PartnerError("member_unavailable", "A selected member marked this time unavailable.", 409);
    }
    if (slots.some((slot) => statuses.get(slot) === "unsure")) warnings.push({ memberId: userId, code: "unsure_availability" });
    if (slots.some((slot) => !statuses.has(slot) || statuses.get(slot) === "unknown")) {
      warnings.push({ memberId: userId, code: "unknown_availability" });
    }
  }
  if (new Set(memberships.map((membership) => membership.group_id)).size > 1) {
    warnings.push({ memberId: "", code: "cross_group_pair" });
  }
  return { week, ageGroupId, memberIds, memberships, warnings };
}

export async function createAssignment(actor: PartnerActor, raw: Row) {
  const input: AssignmentInput = {
    planningWeekId: requiredId(raw.planningWeekId, "planning week"),
    date: String(raw.date ?? ""),
    startTime: String(raw.startTime ?? ""),
    endTime: String(raw.endTime ?? ""),
    locationId: raw.locationId === null || raw.locationId === undefined ? null : Number(raw.locationId),
    memberIds: Array.isArray(raw.memberIds) ? raw.memberIds.map(String) : [],
    exceptionReason: typeof raw.exceptionReason === "string" ? raw.exceptionReason.trim().slice(0, 500) : null,
  };
  const db = getPartnerDb();
  return db.transaction(async (tx) => {
    if (tx.dialect === "postgres") await tx.get<Row>("SELECT pg_advisory_xact_lock(hashtext(?))", [input.planningWeekId]);
    const checked = await validateAssignment(tx, actor, input);
    const id = newId("asn");
    const createdAt = now();
    await tx.run(
      `INSERT INTO partner_assignments
        (id, planning_week_id, age_group_id, date, start_time, end_time, location_id, status,
         exception_reason, version, created_by_user_id, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'draft', ?, 1, ?, ?, ?)`,
      [
        id,
        input.planningWeekId,
        checked.ageGroupId,
        input.date,
        input.startTime,
        input.endTime,
        input.locationId,
        input.exceptionReason,
        actor.user.id,
        createdAt,
        createdAt,
      ]
    );
    for (let index = 0; index < checked.memberships.length; index += 1) {
      const membership = checked.memberships[index];
      await tx.run(
        `INSERT INTO partner_assignment_members
          (id, assignment_id, user_id, seat_number, group_id_snapshot, unit_id_snapshot, active, created_at)
         VALUES (?, ?, ?, ?, ?, ?, 1, ?)`,
        [newId("set"), id, membership.user_id, index + 1, membership.group_id, membership.unit_id, createdAt]
      );
    }
    await tx.run(
      "UPDATE partner_planning_weeks SET revision = revision + 1, updated_at = ? WHERE id = ?",
      [createdAt, input.planningWeekId]
    );
    await audit(tx, actor.user.id, checked.ageGroupId, "assignment.create", "assignment", id, null, {
      date: input.date,
      startTime: input.startTime,
      endTime: input.endTime,
      locationId: input.locationId,
      memberIds: checked.memberIds,
    });
    return {
      assignment: { id, status: "draft", version: 1, ...input, memberIds: checked.memberIds },
      planningWeekRevision: Number(checked.week.revision) + 1,
      warnings: checked.warnings,
    };
  });
}

export async function updateAssignment(actor: PartnerActor, assignmentIdValue: unknown, raw: Row) {
  const assignmentId = requiredId(assignmentIdValue, "assignment");
  const version = Number(raw.version);
  if (!Number.isInteger(version) || version < 1) throw new PartnerError("invalid_version", "Current assignment version is required.");
  const db = getPartnerDb();
  return db.transaction(async (tx) => {
    const current = await tx.get<Row>("SELECT * FROM partner_assignments WHERE id = ?", [assignmentId]);
    if (!current) throw new PartnerError("not_found", "Resource not found.", 404);
    requireSchedule(actor, String(current.age_group_id));
    if (Number(current.version) !== version) throw new PartnerError("stale_version", "This assignment changed. Review it and try again.", 409);
    const activeSeats = await tx.all<Row>(
      "SELECT user_id FROM partner_assignment_members WHERE assignment_id = ? AND active = 1 ORDER BY seat_number",
      [assignmentId]
    );
    const input: AssignmentInput = {
      planningWeekId: String(current.planning_week_id),
      date: raw.date === undefined ? String(current.date) : String(raw.date),
      startTime: raw.startTime === undefined ? String(current.start_time) : String(raw.startTime),
      endTime: raw.endTime === undefined ? String(current.end_time) : String(raw.endTime),
      locationId: raw.locationId === undefined ? (current.location_id === null ? null : Number(current.location_id)) : raw.locationId === null ? null : Number(raw.locationId),
      memberIds: Array.isArray(raw.memberIds) ? raw.memberIds.map(String) : activeSeats.map((seat) => String(seat.user_id)),
      exceptionReason: raw.exceptionReason === undefined ? (current.exception_reason ? String(current.exception_reason) : null) : typeof raw.exceptionReason === "string" ? raw.exceptionReason.trim().slice(0, 500) : null,
    };
    if (tx.dialect === "postgres") await tx.get<Row>("SELECT pg_advisory_xact_lock(hashtext(?))", [input.planningWeekId]);
    const checked = await validateAssignment(tx, actor, input, assignmentId);
    const updatedAt = now();
    const changed = await tx.run(
      `UPDATE partner_assignments SET date = ?, start_time = ?, end_time = ?, location_id = ?,
       exception_reason = ?, status = 'changed', version = version + 1, updated_at = ?
       WHERE id = ? AND version = ?`,
      [input.date, input.startTime, input.endTime, input.locationId, input.exceptionReason, updatedAt, assignmentId, version]
    );
    if (changed.changes !== 1) throw new PartnerError("stale_version", "This assignment changed. Review it and try again.", 409);
    await tx.run(
      "UPDATE partner_assignment_members SET active = 0, ended_at = ? WHERE assignment_id = ? AND active = 1",
      [updatedAt, assignmentId]
    );
    for (let index = 0; index < checked.memberships.length; index += 1) {
      const membership = checked.memberships[index];
      await tx.run(
        `INSERT INTO partner_assignment_members
          (id, assignment_id, user_id, seat_number, group_id_snapshot, unit_id_snapshot, active, created_at)
         VALUES (?, ?, ?, ?, ?, ?, 1, ?)`,
        [newId("set"), assignmentId, membership.user_id, index + 1, membership.group_id, membership.unit_id, updatedAt]
      );
    }
    await tx.run("UPDATE partner_planning_weeks SET revision = revision + 1, updated_at = ? WHERE id = ?", [
      updatedAt,
      input.planningWeekId,
    ]);
    await audit(tx, actor.user.id, checked.ageGroupId, "assignment.update", "assignment", assignmentId, {
      version,
      memberIds: activeSeats.map((seat) => seat.user_id),
    }, { version: version + 1, ...input });
    return {
      assignment: { id: assignmentId, status: "changed", version: version + 1, ...input },
      planningWeekRevision: Number(checked.week.revision) + 1,
      warnings: checked.warnings,
    };
  });
}

export async function publishPlanningWeek(actor: PartnerActor, planningWeekIdValue: unknown, raw: Row) {
  const planningWeekId = requiredId(planningWeekIdValue, "planning week");
  const revision = Number(raw.revision);
  if (!Number.isInteger(revision) || revision < 1) throw new PartnerError("invalid_revision", "Current week revision is required.");
  const db = getPartnerDb();
  return db.transaction(async (tx) => {
    if (tx.dialect === "postgres") await tx.get<Row>("SELECT pg_advisory_xact_lock(hashtext(?))", [planningWeekId]);
    const week = await tx.get<Row>("SELECT * FROM partner_planning_weeks WHERE id = ?", [planningWeekId]);
    if (!week) throw new PartnerError("not_found", "Resource not found.", 404);
    requireSchedule(actor, String(week.age_group_id));
    if (Number(week.published_revision) === revision) {
      const existingCount = await tx.get<Row>(
        "SELECT COUNT(*) AS count FROM partner_assignments WHERE planning_week_id = ? AND status = 'published'",
        [planningWeekId]
      );
      return { published: Number(existingCount?.count ?? 0), revision, idempotent: true, notifications: { sent: 0, unavailable: true } };
    }
    if (Number(week.revision) !== revision) throw new PartnerError("stale_revision", "The week changed. Review it before publishing.", 409);
    const assignments = await tx.all<Row>(
      "SELECT * FROM partner_assignments WHERE planning_week_id = ? AND status IN ('draft','changed')",
      [planningWeekId]
    );
    if (assignments.length === 0) throw new PartnerError("nothing_to_publish", "This week has no new or changed assignments to publish.", 409);
    for (const assignment of assignments) {
      const seats = await tx.get<Row>(
        "SELECT COUNT(*) AS count FROM partner_assignment_members WHERE assignment_id = ? AND active = 1",
        [assignment.id]
      );
      if (Number(seats?.count ?? 0) < 2 || assignment.location_id === null) {
        throw new PartnerError("publish_blocked", "Every assignment needs two people and a location before publishing.", 409);
      }
      if (Number(seats?.count ?? 0) > 2 && !assignment.exception_reason) {
        throw new PartnerError("publish_blocked", "Every group of three or more needs a reason.", 409);
      }
    }
    const publishedAt = now();
    const affectedIds = assignments.map((assignment) => String(assignment.id));
    const placeholders = affectedIds.map(() => "?").join(",");
    await tx.run(`UPDATE partner_assignments SET status = 'published', published_at = ?, updated_at = ? WHERE id IN (${placeholders})`, [publishedAt, publishedAt, ...affectedIds]);
    await tx.run(`UPDATE partner_assignment_members SET confirmation_status = 'awaiting', confirmation_version = confirmation_version + 1 WHERE active = 1 AND assignment_id IN (${placeholders})`, affectedIds);
    await tx.run(
      `UPDATE partner_planning_weeks SET state = 'published', published_revision = ?, published_at = ?,
       published_by_user_id = ?, updated_at = ? WHERE id = ? AND revision = ?`,
      [revision, publishedAt, actor.user.id, publishedAt, planningWeekId, revision]
    );
    await audit(tx, actor.user.id, String(week.age_group_id), "planning_week.publish", "planning_week", planningWeekId, null, {
      revision,
      assignments: assignments.length,
    });
    return { published: assignments.length, revision, idempotent: false, notifications: { sent: 0, unavailable: true } };
  });
}

export async function confirmAssignment(actor: PartnerActor, assignmentIdValue: unknown, raw: Row) {
  const assignmentId = requiredId(assignmentIdValue, "assignment");
  if (!CONFIRMATION_STATUSES.includes(raw.status as ConfirmationStatus) || !["confirmed", "plans_changed"].includes(String(raw.status))) {
    throw new PartnerError("invalid_status", "Confirmation must be confirmed or plans changed.");
  }
  const db = getPartnerDb();
  const assignment = await db.get<Row>(
    "SELECT * FROM partner_assignments WHERE id = ? AND status IN ('published','changed')",
    [assignmentId]
  );
  if (!assignment) throw new PartnerError("not_found", "Resource not found.", 404);
  let memberId = actor.user.id;
  let recordedMethod: string | null = null;
  let recordedReason: string | null = null;
  if (raw.memberId && raw.memberId !== actor.user.id) {
    requireSchedule(actor, String(assignment.age_group_id));
    memberId = requiredId(raw.memberId, "member");
    recordedMethod = typeof raw.recordedMethod === "string" ? raw.recordedMethod.trim().slice(0, 80) : "verbal";
    recordedReason = typeof raw.recordedReason === "string" ? raw.recordedReason.trim().slice(0, 300) : "Recorded by leader";
  }
  const seat = await db.get<Row>(
    "SELECT * FROM partner_assignment_members WHERE assignment_id = ? AND user_id = ? AND active = 1",
    [assignmentId, memberId]
  );
  if (!seat) throw new PartnerError("not_found", "Resource not found.", 404);
  const respondedAt = now();
  await db.transaction(async (tx) => {
    await tx.run(
      `UPDATE partner_assignment_members SET confirmation_status = ?, confirmation_note = ?,
       confirmation_version = confirmation_version + 1, responded_at = ?, recorded_by_user_id = ?, recorded_method = ?
       WHERE id = ? AND active = 1`,
      [
        raw.status,
        typeof raw.note === "string" ? raw.note.trim().slice(0, 500) || null : null,
        respondedAt,
        actor.user.id,
        recordedMethod,
        seat.id,
      ]
    );
    if (raw.status === "plans_changed") {
      await tx.run(
        "UPDATE partner_assignments SET status = 'changed', version = version + 1, updated_at = ? WHERE id = ?",
        [respondedAt, assignmentId]
      );
    }
    await audit(tx, actor.user.id, String(assignment.age_group_id), "assignment.confirmation", "assignment", assignmentId, {
      status: seat.confirmation_status,
    }, { status: raw.status, memberId, recordedMethod, recordedReason });
  });
  return { assignmentId, memberId, status: raw.status, respondedAt };
}

export async function getCalendar(actor: PartnerActor, filters: { ageGroupId: string; from: string; to: string }) {
  requireAgeGroup(actor, filters.ageGroupId);
  if (!isValidDate(filters.from) || !isValidDate(filters.to) || filters.from > filters.to) {
    throw new PartnerError("invalid_range", "Provide a valid calendar date range.");
  }
  const leader = canSchedule(actor, filters.ageGroupId);
  const db = getPartnerDb();
  const statuses = leader ? ["draft", "published", "changed"] : ["published", "changed"];
  const assignments = await db.all<Row>(
    `SELECT a.*, l.name AS location_name, l.address AS location_address
     FROM partner_assignments a LEFT JOIN locations l ON l.id = a.location_id
     WHERE a.age_group_id = ? AND a.date >= ? AND a.date <= ?
       AND a.status IN (${statuses.map(() => "?").join(",")})
     ORDER BY a.date, a.start_time, a.id`,
    [filters.ageGroupId, filters.from, filters.to, ...statuses]
  );
  const result = [];
  for (const assignment of assignments) {
    const seats = await db.all<Row>(
      `SELECT am.user_id, am.seat_number, am.group_id_snapshot, am.unit_id_snapshot,
              am.confirmation_status, p.display_name, g.name AS group_name, u.name AS unit_name
       FROM partner_assignment_members am
       JOIN partner_profiles p ON p.id = am.user_id
       JOIN partner_groups g ON g.id = am.group_id_snapshot
       LEFT JOIN partner_units u ON u.id = am.unit_id_snapshot
       WHERE am.assignment_id = ? AND am.active = 1 ORDER BY am.seat_number`,
      [assignment.id]
    );
    const actorIsAssigned = seats.some((seat) => seat.user_id === actor.user.id);
    result.push({
      id: assignment.id,
      planningWeekId: assignment.planning_week_id,
      date: assignment.date,
      startTime: assignment.start_time,
      endTime: assignment.end_time,
      status: assignment.status,
      version: assignment.version,
      location: assignment.location_id
        ? { id: assignment.location_id, name: assignment.location_name, address: assignment.location_address }
        : null,
      members: seats.map((seat) => ({
        id: seat.user_id,
        displayName: seat.display_name,
        group: { id: seat.group_id_snapshot, name: seat.group_name },
        unit: seat.unit_id_snapshot ? { id: seat.unit_id_snapshot, name: seat.unit_name } : null,
        ...(leader || actorIsAssigned ? { confirmationStatus: seat.confirmation_status } : {}),
      })),
      ...(leader ? { exceptionReason: assignment.exception_reason ?? null } : {}),
    });
  }
  const rows = await db.all<Row>(
    `SELECT user_id, date, slot, status, updated_at FROM partner_availability
     WHERE age_group_id = ? AND date >= ? AND date <= ?${leader ? "" : " AND user_id = ?"}
     ORDER BY date, slot, user_id`,
    leader ? [filters.ageGroupId, filters.from, filters.to] : [filters.ageGroupId, filters.from, filters.to, actor.user.id]
  );
  const availability = rows.map((row) => ({ memberId: row.user_id, date: row.date, slot: row.slot, status: row.status, updatedAt: row.updated_at }));
  return { assignments: result, availability };
}

export async function getAudit(actor: PartnerActor, ageGroupId: string | undefined, limitValue: number) {
  const db = getPartnerDb();
  const limit = Math.max(1, Math.min(200, Number.isInteger(limitValue) ? limitValue : 50));
  if (!actor.isAppAdmin) {
    if (!ageGroupId) throw new PartnerError("invalid_request", "Age group is required.");
    requireSchedule(actor, ageGroupId);
  } else if (ageGroupId) {
    requireAgeGroup(actor, ageGroupId);
  }
  const rows = await db.all<Row>(
    `SELECT e.id, e.actor_user_id, e.age_group_id, e.action, e.resource_type, e.resource_id, e.created_at,
            p.display_name AS actor_name
       FROM partner_audit_events e LEFT JOIN partner_profiles p ON p.id = e.actor_user_id
      ${ageGroupId ? "WHERE e.age_group_id = ?" : ""}
      ORDER BY e.created_at DESC LIMIT ?`,
    ageGroupId ? [ageGroupId, limit] : [limit]
  );
  return {
    events: rows.map((row) => ({
      id: row.id,
      actor: row.actor_user_id ? { id: row.actor_user_id, displayName: row.actor_name } : null,
      ageGroupId: row.age_group_id ?? null,
      action: row.action,
      resourceType: row.resource_type,
      resourceId: row.resource_id ?? null,
      createdAt: row.created_at,
    })),
  };
}
