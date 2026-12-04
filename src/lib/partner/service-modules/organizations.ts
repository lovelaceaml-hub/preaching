import { newId } from "../crypto";
import { getPartnerDb, type PartnerSql } from "../db";
import { cleanMemberTitle } from "../titles";
import { compactMemberNames } from "../display-names";
import { PartnerError, type PartnerActor } from "../types";
import {
  type Row,
  now,
  truthy,
  cleanName,
  requiredId,
  audit,
  requireAgeGroup,
  canSchedule,
  requireAdmin,
  getGroup,
  lockOrganizationScopes,
  readInOrder,
} from "./shared";

async function organizationWrite(
  operation: () => Promise<{ changes: number }>,
  type: "age_group" | "group" | "unit",
  name: string,
) {
  try {
    return await operation();
  } catch (error) {
    const message = error instanceof Error ? error.message.toLowerCase() : "";
    if (message.includes("unique") || message.includes("duplicate")) {
      const label = type === "age_group" ? "Age group" : type === "group" ? "Group" : "Unit";
      throw new PartnerError(
        "duplicate_name",
        `${label} ${name} already exists.`,
        409,
      );
    }
    throw error;
  }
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
    `SELECT id, name, sort_order, archived_at FROM partner_age_groups ${where} AND deleted_at IS NULL${archiveClause} ORDER BY sort_order, name`,
    ageGroupId ? [ageGroupId] : ids
  );
  const result: Row[] = [];
  const leaderIdentityRows: Row[] = [];
  for (const ageGroup of ageGroups) {
    const canSeePrivateStructure = actor.isAppAdmin || canSchedule(actor, String(ageGroup.id));
    const groups = await db.all<Row>(
      `SELECT id, name, sort_order, archived_at FROM partner_groups
       WHERE age_group_id = ? AND deleted_at IS NULL${archiveClause} ORDER BY sort_order, name`,
      [ageGroup.id]
    );
    const groupDtos: Row[] = [];
    for (const group of groups) {
      const units = canSeePrivateStructure
        ? await db.all<Row>(
          `SELECT id, name, sort_order, archived_at FROM partner_units
           WHERE group_id = ? AND deleted_at IS NULL${archiveClause} ORDER BY sort_order, name`,
          [group.id],
        )
        : [];
      const leader = canSeePrivateStructure
        ? await db.get<Row>(
          `SELECT a.id AS appointment_id, p.id, p.display_name, p.member_title
             FROM partner_leader_appointments a
           JOIN partner_profiles p ON p.id = a.user_id
           WHERE a.group_id = ? AND a.role = 'group_leader' AND a.ended_at IS NULL`,
          [group.id],
        )
        : undefined;
      if (leader) leaderIdentityRows.push(leader);
      const unitDtos: Row[] = [];
      for (const unit of units) {
        const unitLeader = await db.get<Row>(
          `SELECT a.id AS appointment_id, p.id, p.display_name, p.member_title
             FROM partner_leader_appointments a
             JOIN partner_profiles p ON p.id = a.user_id
            WHERE a.unit_id = ? AND a.role = 'unit_leader' AND a.ended_at IS NULL`,
          [unit.id],
        );
        if (unitLeader) leaderIdentityRows.push(unitLeader);
        unitDtos.push({
          id: unit.id,
          name: unit.name,
          sortOrder: unit.sort_order,
          archived: Boolean(unit.archived_at),
          leader: unitLeader
            ? {
              id: unitLeader.id,
              displayName: unitLeader.display_name,
              title: cleanMemberTitle(unitLeader.member_title, false),
              appointmentId: unitLeader.appointment_id,
            }
            : null,
        });
      }
      groupDtos.push({
        id: group.id,
        name: group.name,
        sortOrder: group.sort_order,
        archived: Boolean(group.archived_at),
        ...(canSeePrivateStructure
          ? {
            leader: leader ? {
              id: leader.id,
              displayName: leader.display_name,
              title: cleanMemberTitle(leader.member_title, false),
              appointmentId: leader.appointment_id,
            } : null,
            units: unitDtos,
          }
          : {}),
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
  const uniqueLeaderIdentities = [...new Map(
    leaderIdentityRows.map((leader) => [String(leader.id), leader]),
  ).values()];
  const compactLeaderNames = compactMemberNames(uniqueLeaderIdentities.map((leader) => ({
    id: String(leader.id),
    displayName: String(leader.display_name),
  })));
  for (const ageGroupDto of result) {
    for (const groupDto of (ageGroupDto.groups as Row[]) ?? []) {
      const groupLeader = groupDto.leader as Row | null | undefined;
      if (groupLeader) {
        groupLeader.displayName =
          compactLeaderNames.get(String(groupLeader.id)) ?? groupLeader.displayName;
      }
      for (const unitDto of (groupDto.units as Row[]) ?? []) {
        const unitLeader = unitDto.leader as Row | null | undefined;
        if (unitLeader) {
          unitLeader.displayName =
            compactLeaderNames.get(String(unitLeader.id)) ?? unitLeader.displayName;
        }
      }
    }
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
    await organizationWrite(() => db.run(
      `INSERT INTO partner_age_groups(id, name, sort_order, created_at, updated_at) VALUES (?, ?, ?, ?, ?)`,
      [id, name, sortOrder, createdAt, createdAt]
    ), "age_group", name);
    await audit(db, actor.user.id, id, "organization.create", "age_group", id, null, { name, sortOrder });
    return { id, type, name, sortOrder };
  }
  if (type === "group") {
    requireAdmin(actor);
    const ageGroupId = requiredId(input.ageGroupId, "age group");
    return db.transaction(async (tx) => {
      await lockOrganizationScopes(tx, [{ ageGroupId }]);
      const parent = await tx.get<Row>("SELECT id FROM partner_age_groups WHERE id = ? AND archived_at IS NULL", [ageGroupId]);
      if (!parent) throw new PartnerError("not_found", "Resource not found.", 404);
      const id = newId("grp");
      await organizationWrite(() => tx.run(
        `INSERT INTO partner_groups(id, age_group_id, name, sort_order, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
        [id, ageGroupId, name, sortOrder, createdAt, createdAt]
      ), "group", name);
      await audit(tx, actor.user.id, ageGroupId, "organization.create", "group", id, null, { name, sortOrder });
      return { id, type, ageGroupId, name, sortOrder };
    });
  }
  if (type === "unit") {
    const groupId = requiredId(input.groupId, "group");
    const group = await getGroup(db, groupId);
    if (!actor.isAppAdmin && !actor.managedGroupIds.includes(groupId)) {
      throw new PartnerError("not_found", "Resource not found.", 404);
    }
    return db.transaction(async (tx) => {
      const ageGroupId = String(group.age_group_id);
      await lockOrganizationScopes(tx, [{ ageGroupId, groupId }]);
      await getGroup(tx, groupId);
      const id = newId("unt");
      await organizationWrite(() => tx.run(
        `INSERT INTO partner_units(id, age_group_id, group_id, name, sort_order, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [id, ageGroupId, groupId, name, sortOrder, createdAt, createdAt]
      ), "unit", name);
      await audit(tx, actor.user.id, ageGroupId, "organization.create", "unit", id, null, {
        name,
        sortOrder,
        groupId,
      });
      return { id, type, ageGroupId, groupId, name, sortOrder };
    });
  }
  throw new PartnerError("invalid_request", "Unknown organization type.");
}

export async function createOrganizationBulk(actor: PartnerActor, input: Row) {
  const type = String(input.type ?? "");
  const db = getPartnerDb();
  const createdAt = now();

  if (type === "group") {
    requireAdmin(actor);
    const ageGroupId = requiredId(input.ageGroupId, "age group");
    const groups = Array.isArray(input.groups) ? input.groups : [];
    if (groups.length < 1 || groups.length > 25) {
      throw new PartnerError("invalid_count", "Create between 1 and 25 groups at a time.");
    }
    const normalized = groups.map((raw) => {
      if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
        throw new PartnerError("invalid_request", "Each group needs a name.");
      }
      const record = raw as Row;
      const units = Array.isArray(record.units) ? record.units : [];
      if (units.length > 52) {
        throw new PartnerError("invalid_count", "Create no more than 52 units in one group.");
      }
      return {
        name: cleanName(record.name),
        units: units.map((unit) => cleanName(unit)),
      };
    });
    return db.transaction(async (tx) => {
      await lockOrganizationScopes(tx, [{ ageGroupId }]);
      const parent = await tx.get<Row>(
        "SELECT id FROM partner_age_groups WHERE id = ? AND archived_at IS NULL AND deleted_at IS NULL",
        [ageGroupId],
      );
      if (!parent) throw new PartnerError("not_found", "Resource not found.", 404);
      const existing = await tx.get<Row>(
        "SELECT COALESCE(MAX(sort_order), -1) AS max_sort FROM partner_groups WHERE age_group_id = ?",
        [ageGroupId],
      );
      const start = Number(existing?.max_sort ?? -1) + 1;
      const createdGroups = [];
      for (const [groupIndex, group] of normalized.entries()) {
        const groupId = newId("grp");
        try {
          await tx.run(
            `INSERT INTO partner_groups
              (id, age_group_id, name, sort_order, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?)`,
            [groupId, ageGroupId, group.name, start + groupIndex, createdAt, createdAt],
          );
        } catch (error) {
          const message = error instanceof Error ? error.message.toLowerCase() : "";
          if (message.includes("unique") || message.includes("duplicate")) {
            throw new PartnerError("duplicate_name", `Group ${group.name} already exists.`, 409);
          }
          throw error;
        }
        const createdUnits = [];
        for (const [unitIndex, unitName] of group.units.entries()) {
          const unitId = newId("unt");
          await tx.run(
            `INSERT INTO partner_units
              (id, age_group_id, group_id, name, sort_order, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?)`,
            [unitId, ageGroupId, groupId, unitName, unitIndex, createdAt, createdAt],
          );
          createdUnits.push({ id: unitId, name: unitName });
        }
        createdGroups.push({ id: groupId, name: group.name, units: createdUnits });
      }
      await audit(tx, actor.user.id, ageGroupId, "organization.create_bulk", "group", null, null, {
        groups: createdGroups.map((group) => ({
          id: group.id,
          unitIds: group.units.map((unit) => unit.id),
        })),
      });
      return { type, ageGroupId, groups: createdGroups };
    });
  }

  if (type === "unit") {
    const groupId = requiredId(input.groupId, "group");
    const names = Array.isArray(input.names) ? input.names.map(cleanName) : [];
    if (names.length < 1 || names.length > 52) {
      throw new PartnerError("invalid_count", "Create between 1 and 52 units at a time.");
    }
    const group = await getGroup(db, groupId);
    if (!actor.isAppAdmin && !actor.managedGroupIds.includes(groupId)) {
      throw new PartnerError("not_found", "Resource not found.", 404);
    }
    return db.transaction(async (tx) => {
      const ageGroupId = String(group.age_group_id);
      await lockOrganizationScopes(tx, [{ ageGroupId, groupId }]);
      await getGroup(tx, groupId);
      const existing = await tx.get<Row>(
        "SELECT COALESCE(MAX(sort_order), -1) AS max_sort FROM partner_units WHERE group_id = ?",
        [groupId],
      );
      const start = Number(existing?.max_sort ?? -1) + 1;
      const units = [];
      for (const [index, name] of names.entries()) {
        const id = newId("unt");
        try {
          await tx.run(
            `INSERT INTO partner_units
              (id, age_group_id, group_id, name, sort_order, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?)`,
            [id, ageGroupId, groupId, name, start + index, createdAt, createdAt],
          );
        } catch (error) {
          const message = error instanceof Error ? error.message.toLowerCase() : "";
          if (message.includes("unique") || message.includes("duplicate")) {
            throw new PartnerError("duplicate_name", `Unit ${name} already exists.`, 409);
          }
          throw error;
        }
        units.push({ id, name });
      }
      await audit(tx, actor.user.id, ageGroupId, "organization.create_bulk", "unit", null, null, {
        groupId,
        unitIds: units.map((unit) => unit.id),
      });
      return { type, ageGroupId, groupId, units };
    });
  }
  throw new PartnerError("invalid_request", "Bulk creation supports groups or units.");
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
  await organizationWrite(
    () => db.run(
      `UPDATE ${table} SET name = ?, sort_order = ?, updated_at = ? WHERE id = ?`,
      [name, sortOrder, now(), id],
    ),
    type as "age_group" | "group" | "unit",
    name,
  );
  const ageGroupId = type === "age_group" ? id : String(existing.age_group_id);
  await audit(db, actor.user.id, ageGroupId, "organization.update", String(type), id, {
    name: existing.name,
    sortOrder: existing.sort_order,
  }, { name, sortOrder });
  return { id, type, name, sortOrder };
}

type OrganizationKind = "age_group" | "group" | "unit";
type ArchiveBlockerKind = "people" | "leaders" | "invitations";

function organizationTable(type: OrganizationKind): string {
  return type === "age_group"
    ? "partner_age_groups"
    : type === "group"
      ? "partner_groups"
      : "partner_units";
}

async function organizationDeleteImpact(
  db: PartnerSql,
  actor: PartnerActor,
  input: Row,
) {
  const type = String(input.type ?? "") as OrganizationKind;
  if (!["age_group", "group", "unit"].includes(type)) {
    throw new PartnerError("invalid_request", "Choose an age group, group, or unit.");
  }
  const id = requiredId(input.id, "organization id");
  const table = organizationTable(type);
  const row = await db.get<Row>(
    `SELECT * FROM ${table} WHERE id = ? AND deleted_at IS NULL`,
    [id],
  );
  if (!row) throw new PartnerError("not_found", "Resource not found.", 404);
  const groupId = type === "unit" ? String(row.group_id) : type === "group" ? id : null;
  if (!actor.isAppAdmin && (type !== "unit" || !groupId || !actor.managedGroupIds.includes(groupId))) {
    throw new PartnerError("not_found", "Resource not found.", 404);
  }
  const scopeColumn = type === "age_group"
    ? "age_group_id"
    : type === "group"
      ? "group_id"
      : "unit_id";
  const auditReference = `%${id}%`;
  const [people, leaders, invitations, assignments, audits, descendants] = await readInOrder(
    () => db.get<Row>(`SELECT COUNT(*) AS count FROM partner_memberships WHERE ${scopeColumn} = ?`, [id]),
    () => db.get<Row>(`SELECT COUNT(*) AS count FROM partner_leader_appointments WHERE ${scopeColumn} = ?`, [id]),
    () => db.get<Row>(`SELECT COUNT(*) AS count FROM partner_invitations WHERE ${scopeColumn} = ?`, [id]),
    () => db.get<Row>(
      `SELECT COUNT(DISTINCT assignment.id) AS count
         FROM partner_assignments assignment
         JOIN partner_assignment_members member ON member.assignment_id = assignment.id
        WHERE member.${type === "unit" ? "unit_id_snapshot" : "group_id_snapshot"} = ?`,
      [type === "age_group" ? "__age_group_uses_assignment_column_below__" : id],
    ).catch(() => ({ count: 0 })),
    () => db.get<Row>(
      `SELECT COUNT(*) AS count
         FROM partner_audit_events
        WHERE (
          resource_id = ? OR age_group_id = ?
          OR CAST(before_json AS TEXT) LIKE ?
          OR CAST(after_json AS TEXT) LIKE ?
        )
          AND action NOT IN ('organization.create', 'organization.create_bulk')`,
      [
        id,
        type === "age_group" ? id : "__not_age_group__",
        auditReference,
        auditReference,
      ],
    ),
    () => type === "age_group"
      ? db.get<Row>(
        `SELECT
           (SELECT COUNT(*) FROM partner_groups WHERE age_group_id = ? AND deleted_at IS NULL) +
           (SELECT COUNT(*) FROM partner_units WHERE age_group_id = ? AND deleted_at IS NULL) AS count`,
        [id, id],
      )
      : type === "group"
        ? db.get<Row>("SELECT COUNT(*) AS count FROM partner_units WHERE group_id = ? AND deleted_at IS NULL", [id])
        : Promise.resolve({ count: 0 }),
  );
  const impact = {
    people: Number(people?.count ?? 0),
    leaders: Number(leaders?.count ?? 0),
    invitations: Number(invitations?.count ?? 0),
    assignments: type === "age_group"
      ? Number((await db.get<Row>("SELECT COUNT(*) AS count FROM partner_assignments WHERE age_group_id = ?", [id]))?.count ?? 0)
      : Number(assignments?.count ?? 0),
    audits: Number(audits?.count ?? 0),
    descendants: Number(descendants?.count ?? 0),
  };
  const historyFree = impact.people === 0 &&
    impact.leaders === 0 &&
    impact.invitations === 0 &&
    impact.assignments === 0 &&
    impact.audits === 0 &&
    impact.descendants === 0;
  return {
    id,
    type,
    name: String(row.name),
    impact,
    requiresTypedName: actor.isAppAdmin,
    canDelete: actor.isAppAdmin || historyFree,
    warning: actor.isAppAdmin
      ? "Permanent deletion removes active descendants and accounts. Schedule and audit history becomes anonymous."
      : historyFree
        ? "This unused record has no history and can be permanently deleted."
        : "Only unused, history-free records can be deleted by a group leader.",
  };
}

export async function previewOrganizationDelete(actor: PartnerActor, input: Row) {
  return organizationDeleteImpact(getPartnerDb(), actor, input);
}

export async function deleteOrganization(actor: PartnerActor, input: Row): Promise<never> {
  void actor;
  void input;
  throw new PartnerError(
    "permanent_deletion_retired",
    "Permanent deletion is retired. Use the Administrator account workflow for a non-destructive review.",
    410,
  );
}

async function memberDeleteImpact(db: PartnerSql, actor: PartnerActor, input: Row) {
  const membershipId = requiredId(input.membershipId, "membership");
  const member = await db.get<Row>(
    `SELECT membership.*, profile.display_name, profile.deleted_at
       FROM partner_memberships membership
       JOIN partner_profiles profile ON profile.id = membership.user_id
      WHERE membership.id = ? AND profile.deleted_at IS NULL`,
    [membershipId],
  );
  if (!member) throw new PartnerError("not_found", "Resource not found.", 404);
  const ordinaryInGroup = actor.managedGroupIds.includes(String(member.group_id)) &&
    member.role !== "group_leader";
  const ordinaryInUnit = actor.managedUnitIds.includes(String(member.unit_id)) &&
    member.role === "member";
  if (!actor.isAppAdmin && !ordinaryInGroup && !ordinaryInUnit) {
    throw new PartnerError("not_found", "Resource not found.", 404);
  }
  const membershipHistory = await db.all<Row>(
    "SELECT id FROM partner_memberships WHERE user_id = ?",
    [member.user_id],
  );
  const auditResourceIds = [
    String(member.user_id),
    ...membershipHistory.map((membership) => String(membership.id)),
  ];
  const auditJsonConditions = auditResourceIds.flatMap(() => [
    "CAST(before_json AS TEXT) LIKE ?",
    "CAST(after_json AS TEXT) LIKE ?",
  ]);
  const auditJsonParams = auditResourceIds.flatMap((resourceId) => [
    `%${resourceId}%`,
    `%${resourceId}%`,
  ]);
  const [assignments, audits, globalRoles, scopedRoles] = await readInOrder(
    () => db.get<Row>("SELECT COUNT(*) AS count FROM partner_assignment_members WHERE user_id = ?", [member.user_id]),
    () => db.get<Row>(
      `SELECT COUNT(*) AS count
         FROM partner_audit_events
        WHERE (
          actor_user_id = ?
          OR resource_id IN (${auditResourceIds.map(() => "?").join(",")})
          OR ${auditJsonConditions.join(" OR ")}
        )
          AND action NOT IN (
            'invitation.claim', 'invitation.activate', 'pin.set', 'password.enroll'
          )`,
      [member.user_id, ...auditResourceIds, ...auditJsonParams],
    ),
    () => db.dialect === "postgres"
      ? db.get<Row>("SELECT COUNT(*) AS count FROM partner_global_role_appointments WHERE user_id = ? AND ended_at IS NULL", [member.user_id])
      : Promise.resolve({ count: member.role === "app_admin" ? 1 : 0 }),
    () => db.dialect === "postgres"
      ? db.get<Row>("SELECT COUNT(*) AS count FROM partner_scoped_role_appointments WHERE user_id = ? AND ended_at IS NULL", [member.user_id])
      : db.get<Row>("SELECT COUNT(*) AS count FROM partner_leader_appointments WHERE user_id = ? AND ended_at IS NULL", [member.user_id]),
  );
  const impact = {
    assignments: Number(assignments?.count ?? 0),
    audits: Number(audits?.count ?? 0),
    globalRoles: Number(globalRoles?.count ?? 0),
    scopedRoles: Number(scopedRoles?.count ?? 0),
  };
  const historyFree = impact.assignments === 0 && impact.audits === 0 &&
    impact.globalRoles === 0 && impact.scopedRoles === 0;
  let lastAdmin = false;
  if (db.dialect === "postgres" && impact.globalRoles > 0) {
    const admin = await db.get<Row>(
      "SELECT id FROM partner_global_role_appointments WHERE user_id = ? AND role = 'app_admin' AND ended_at IS NULL",
      [member.user_id],
    );
    if (admin) {
      const count = await db.get<Row>(
        "SELECT COUNT(*) AS count FROM partner_global_role_appointments WHERE role = 'app_admin' AND ended_at IS NULL",
      );
      lastAdmin = Number(count?.count ?? 0) <= 1;
    }
  }
  return {
    membershipId,
    userId: String(member.user_id),
    name: String(member.display_name),
    impact,
    requiresTypedName: actor.isAppAdmin,
    canDelete: !lastAdmin && (actor.isAppAdmin || historyFree),
    warning: lastAdmin
      ? "Appoint another administrator before deleting the last administrator."
      : actor.isAppAdmin
        ? "This permanently removes credentials, contact settings, placements, and active roles. History becomes anonymous."
        : historyFree
          ? "This account has no schedule or audit history and can be permanently deleted."
          : "Only history-free ordinary members can be deleted within your scope.",
  };
}

export async function previewMemberDelete(actor: PartnerActor, input: Row) {
  return memberDeleteImpact(getPartnerDb(), actor, input);
}

export async function deleteMember(actor: PartnerActor, input: Row): Promise<never> {
  void actor;
  void input;
  throw new PartnerError(
    "permanent_deletion_retired",
    "Permanent deletion is retired. Use the Administrator account workflow for a non-destructive review.",
    410,
  );
}

async function organizationArchivePreview(
  db: PartnerSql,
  actor: PartnerActor,
  input: { type?: unknown; id?: unknown },
) {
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
  const scopeColumn = type === "age_group"
    ? "age_group_id"
    : type === "group"
      ? "group_id"
      : "unit_id";
  const blockerQueries: Array<{
    kind: ArchiveBlockerKind;
    query: string;
    message: string;
    action: "review_people" | "edit_leader" | "review_invitations";
  }> = [
    {
      kind: "people",
      query: `SELECT COUNT(*) AS count FROM partner_memberships WHERE ${scopeColumn} = ? AND active = 1`,
      message: "Move or deactivate the active people placed here.",
      action: "review_people",
    },
    {
      kind: "leaders",
      query: `SELECT COUNT(*) AS count FROM partner_leader_appointments WHERE ${scopeColumn} = ? AND ended_at IS NULL`,
      message: "End or replace active leadership assignments first.",
      action: "edit_leader",
    },
    {
      kind: "invitations",
      query: `SELECT COUNT(*) AS count FROM partner_invitations
        WHERE ${scopeColumn} = ? AND accepted_at IS NULL AND revoked_at IS NULL
          AND (accepted_by_user_id IS NOT NULL OR expires_at > ?)`,
      message: "Revoke or complete pending invitations first.",
      action: "review_invitations",
    },
  ];
  const blockers = [];
  for (const blocker of blockerQueries) {
    const params = blocker.kind === "invitations" ? [id, now()] : [id];
    const result = await db.get<Row>(blocker.query, params);
    const count = Number(result?.count ?? 0);
    if (count > 0) {
      blockers.push({
        kind: blocker.kind,
        count,
        message: blocker.message,
        action: blocker.action,
      });
    }
  }
  const emptyDescendants: Array<{ type: "group" | "unit"; id: string; name: string }> = [];
  if (type === "age_group") {
    const groups = await db.all<Row>(
      "SELECT id, name FROM partner_groups WHERE age_group_id = ? AND archived_at IS NULL",
      [id],
    );
    for (const group of groups) {
      const units = await db.all<Row>(
        "SELECT id, name FROM partner_units WHERE group_id = ? AND archived_at IS NULL",
        [group.id],
      );
      for (const unit of units) {
        emptyDescendants.push({ type: "unit", id: String(unit.id), name: String(unit.name) });
      }
      emptyDescendants.push({ type: "group", id: String(group.id), name: String(group.name) });
    }
  } else if (type === "group") {
    const units = await db.all<Row>(
      "SELECT id, name FROM partner_units WHERE group_id = ? AND archived_at IS NULL",
      [id],
    );
    emptyDescendants.push(...units.map((unit) => ({
      type: "unit" as const,
      id: String(unit.id),
      name: String(unit.name),
    })));
  }
  return {
    id,
    type: type as OrganizationKind,
    name: String(row.name),
    ageGroupId,
    canArchive: blockers.length === 0,
    emptyDescendants,
    blockers,
  };
}

export async function previewOrganizationArchive(
  actor: PartnerActor,
  input: { type?: unknown; id?: unknown },
) {
  return organizationArchivePreview(getPartnerDb(), actor, input);
}

export async function setOrganizationArchived(
  actor: PartnerActor,
  input: { type?: unknown; id?: unknown },
  archived: boolean,
) {
  const db = getPartnerDb();
  if (archived) {
    return db.transaction(async (tx) => {
      const id = requiredId(input.id, "organization id");
      const type = input.type;
      const targetTable = type === "age_group"
        ? "partner_age_groups"
        : type === "group"
          ? "partner_groups"
          : type === "unit"
            ? "partner_units"
            : null;
      if (!targetTable) throw new PartnerError("invalid_request", "Unknown organization type.");
      const target = await tx.get<Row>(`SELECT * FROM ${targetTable} WHERE id = ?`, [id]);
      if (!target) throw new PartnerError("not_found", "Resource not found.", 404);
      await lockOrganizationScopes(tx, [{
        ageGroupId: type === "age_group" ? id : String(target.age_group_id),
        groupId: type === "group" ? id : type === "unit" ? String(target.group_id) : null,
        unitId: type === "unit" ? id : null,
      }]);
      const preview = await organizationArchivePreview(tx, actor, input);
      if (!preview.canArchive) {
        throw new PartnerError(
          "archive_blocked",
          "Review the people, leaders, or invitations shown before archiving.",
          409,
        );
      }
      const archivedAt = now();
      if (preview.type === "age_group") {
        await tx.run(
          "UPDATE partner_units SET archived_at = ?, updated_at = ? WHERE age_group_id = ? AND archived_at IS NULL",
          [archivedAt, archivedAt, preview.id],
        );
        await tx.run(
          "UPDATE partner_groups SET archived_at = ?, updated_at = ? WHERE age_group_id = ? AND archived_at IS NULL",
          [archivedAt, archivedAt, preview.id],
        );
      } else if (preview.type === "group") {
        await tx.run(
          "UPDATE partner_units SET archived_at = ?, updated_at = ? WHERE group_id = ? AND archived_at IS NULL",
          [archivedAt, archivedAt, preview.id],
        );
      }
      const table = preview.type === "age_group"
        ? "partner_age_groups"
        : preview.type === "group"
          ? "partner_groups"
          : "partner_units";
      const changed = await tx.run(
        `UPDATE ${table} SET archived_at = ?, updated_at = ? WHERE id = ? AND archived_at IS NULL`,
        [archivedAt, archivedAt, preview.id],
      );
      if (changed.changes !== 1) {
        throw new PartnerError("stale_organization", "This record changed. Refresh and try again.", 409);
      }
      await audit(
        tx,
        actor.user.id,
        preview.ageGroupId,
        "organization.archive",
        preview.type,
        preview.id,
        null,
        { emptyDescendants: preview.emptyDescendants },
      );
      return {
        ...preview,
        archived: true,
      };
    });
  }
  return db.transaction(async (tx) => {
    const id = requiredId(input.id, "organization id");
    const type = input.type;
    const table = type === "age_group"
      ? "partner_age_groups"
      : type === "group"
        ? "partner_groups"
        : type === "unit"
          ? "partner_units"
          : null;
    if (!table) throw new PartnerError("invalid_request", "Unknown organization type.");
    const row = await tx.get<Row>(`SELECT * FROM ${table} WHERE id = ?`, [id]);
    if (!row) throw new PartnerError("not_found", "Resource not found.", 404);
    if (type !== "unit") requireAdmin(actor);
    if (type === "unit" && !actor.isAppAdmin && !actor.managedGroupIds.includes(String(row.group_id))) {
      throw new PartnerError("not_found", "Resource not found.", 404);
    }
    await lockOrganizationScopes(tx, [{
      ageGroupId: type === "age_group" ? id : String(row.age_group_id),
      groupId: type === "group" ? id : type === "unit" ? String(row.group_id) : null,
      unitId: type === "unit" ? id : null,
    }]);
    const lockedRow = await tx.get<Row>(`SELECT * FROM ${table} WHERE id = ?`, [id]);
    if (!lockedRow) throw new PartnerError("not_found", "Resource not found.", 404);
    if (type === "group") {
      const parent = await tx.get<Row>("SELECT id FROM partner_age_groups WHERE id = ? AND archived_at IS NULL", [lockedRow.age_group_id]);
      if (!parent) throw new PartnerError("restore_blocked", "Restore the parent age group first.", 409);
    }
    if (type === "unit") {
      const parent = await tx.get<Row>("SELECT id FROM partner_groups WHERE id = ? AND archived_at IS NULL", [lockedRow.group_id]);
      if (!parent) throw new PartnerError("restore_blocked", "Restore the parent group first.", 409);
    }
    const restoredAt = now();
    const changed = await tx.run(
      `UPDATE ${table} SET archived_at = NULL, updated_at = ? WHERE id = ? AND archived_at IS NOT NULL`,
      [restoredAt, id],
    );
    if (changed.changes !== 1) {
      throw new PartnerError("stale_organization", "This record changed. Refresh and try again.", 409);
    }
    const ageGroupId = type === "age_group" ? id : String(lockedRow.age_group_id);
    await audit(tx, actor.user.id, ageGroupId, "organization.restore", String(type), id);
    return { id, type, archived: false };
  });
}

export async function getMembers(
  actor: PartnerActor,
  filters: {
    ageGroupId: string;
    groupId?: string;
    unitId?: string;
    includeInactive?: boolean;
    fullIdentity?: boolean;
  }
) {
  requireAgeGroup(actor, filters.ageGroupId);
  const db = getPartnerDb();
  const leaderPlanning = canSchedule(actor, filters.ageGroupId);
  const canManagePeople = leaderPlanning || actor.managedUnitIds.length > 0;
  const managesRequestedIdentityScope = actor.isAppAdmin ||
    Boolean(filters.groupId && actor.managedGroupIds.includes(filters.groupId)) ||
    Boolean(filters.unitId && actor.managedUnitIds.includes(filters.unitId));
  if (filters.fullIdentity && !managesRequestedIdentityScope) {
    throw new PartnerError("not_found", "Resource not found.", 404);
  }
  const params: unknown[] = [filters.ageGroupId];
  let where = "m.age_group_id = ? AND m.active = 1 AND p.active = 1";
  if (filters.includeInactive && canManagePeople) {
    if (actor.isAppAdmin) {
      where = "m.age_group_id = ?";
    } else {
      const manageableScopes: string[] = [];
      if (actor.managedGroupIds.length > 0) {
        manageableScopes.push(
          `(m.group_id IN (${actor.managedGroupIds.map(() => "?").join(",")})
            AND m.role IN ('member', 'unit_leader'))`,
        );
        params.push(...actor.managedGroupIds);
      }
      if (actor.managedUnitIds.length > 0) {
        manageableScopes.push(
          `(m.unit_id IN (${actor.managedUnitIds.map(() => "?").join(",")})
            AND m.role = 'member')`,
        );
        params.push(...actor.managedUnitIds);
      }
      if (manageableScopes.length > 0) {
        where = `m.age_group_id = ?
          AND ((m.active = 1 AND p.active = 1)
            OR (m.active = 0 AND (${manageableScopes.join(" OR ")})))`;
      }
    }
  }
  if (filters.groupId) {
    where += " AND m.group_id = ?";
    params.push(filters.groupId);
  }
  if (filters.unitId && canManagePeople) {
    where += " AND m.unit_id = ?";
    params.push(filters.unitId);
  }
  const rows = await db.all<Row>(
    `SELECT m.id AS membership_id, m.user_id, m.role, m.age_group_id, m.group_id, m.unit_id, m.active,
            p.display_name, p.member_title, p.language, g.name AS group_name, u.name AS unit_name
       FROM partner_memberships m
       JOIN partner_profiles p ON p.id = m.user_id
       JOIN partner_groups g ON g.id = m.group_id
       LEFT JOIN partner_units u ON u.id = m.unit_id
      WHERE ${where}
      ORDER BY g.sort_order, u.sort_order,
        CASE p.member_title
          WHEN 'pastor' THEN 0
          WHEN 'elder' THEN 1
          WHEN 'missionary' THEN 2
          WHEN 'deacon' THEN 3
          WHEN 'brother' THEN 4
          WHEN 'sister' THEN 4
          ELSE 99
        END,
        p.display_name`,
    params
  );
  const compactNames = compactMemberNames(rows.map((row) => ({
    id: String(row.user_id),
    displayName: String(row.display_name),
  })));
  const mayManageRow = (row: Row) => actor.isAppAdmin ||
    (
      actor.managedGroupIds.includes(String(row.group_id)) &&
      (row.role === "member" || row.role === "unit_leader")
    ) ||
    (
      row.role === "member" &&
      row.unit_id &&
      actor.managedUnitIds.includes(String(row.unit_id))
    );
  const manageableUserIds = [...new Set(
    rows.filter(mayManageRow).map((row) => String(row.user_id)),
  )];
  const globalRoleRows = db.dialect === "postgres" && manageableUserIds.length > 0
    ? await db.all<Row>(
      `SELECT user_id, role FROM partner_global_role_appointments
        WHERE user_id IN (${manageableUserIds.map(() => "?").join(",")}) AND ended_at IS NULL`,
      manageableUserIds,
    )
    : [];
  const scopedRoleRows = db.dialect === "postgres" && manageableUserIds.length > 0
    ? await db.all<Row>(
      `SELECT user_id, role, age_group_id, group_id, unit_id
         FROM partner_scoped_role_appointments
        WHERE user_id IN (${manageableUserIds.map(() => "?").join(",")}) AND ended_at IS NULL`,
      manageableUserIds,
    )
    : [];
  const maySeeFullIdentity = Boolean(filters.fullIdentity && managesRequestedIdentityScope);
  return {
    members: rows.map((row) => ({
      id: row.user_id,
      displayName: maySeeFullIdentity
        ? row.display_name
        : compactNames.get(String(row.user_id)) ?? row.display_name,
      title: cleanMemberTitle(row.member_title, false),
      status: truthy(row.active) ? "active" : "inactive",
      group: { id: row.group_id, name: row.group_name },
      ...(mayManageRow(row)
        ? {
          membershipId: row.membership_id,
          role: row.role,
          placement: {
            ageGroupId: row.age_group_id,
            groupId: row.group_id,
            unitId: row.unit_id ?? null,
          },
          globalRoles: globalRoleRows
            .filter((role) => role.user_id === row.user_id)
            .map((role) => role.role),
          scopedRoles: scopedRoleRows
            .filter((role) => role.user_id === row.user_id)
            .map((role) => ({
              role: role.role,
              ageGroupId: role.age_group_id,
              groupId: role.group_id,
              unitId: role.unit_id ?? null,
            })),
          unit: row.unit_id ? { id: row.unit_id, name: row.unit_name } : null,
          language: row.language,
        }
        : {}),
    })),
  };
}
