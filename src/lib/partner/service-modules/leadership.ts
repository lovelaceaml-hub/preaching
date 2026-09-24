import { newId } from "../crypto";
import { getPartnerDb, type SqlRunResult } from "../db";
import { cleanMemberTitle } from "../titles";
import { normalizeInvitationContacts } from "../invitation-delivery";
import { PartnerError, type PartnerActor, type PartnerRole } from "../types";
import {
  acquireCanonicalAuthorityLocks,
  assertLastAdminQuorum,
  revalidateCurrentSession,
  withPassedTransactionContext,
} from "../account-authority";
import {
  type Row,
  now,
  requiredId,
  audit,
  lockUserAuthority,
  lockLeadershipScope,
  requireAdmin,
  getGroup,
  getUnit,
  lockOrganizationScopes,
  organizationAdvisoryKeys,
  syncLegacyMembershipRole,
} from "./shared";
import { DEFAULT_INVITE_HOURS, createInvitationRecord } from "./invitations";

function mapLastAdminError(error: unknown): PartnerError | null {
  if (error instanceof PartnerError && (error.code === "last_admin" || error.code === "last_admin_protected")) {
    return new PartnerError("last_admin", "Keep another active Administrator before changing this account.", 409);
  }
  if (error instanceof Error && /another (?:authenticating|active) administrator/i.test(error.message)) {
    return new PartnerError("last_admin", "Keep another active Administrator before changing this account.", 409);
  }
  return null;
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
  return db.transaction((tx) => createInvitationRecord(
    tx,
    actor,
    {
      role: appointment.role as PartnerRole,
      ageGroupId: String(appointment.age_group_id),
      groupId: String(appointment.group_id),
      unitId: appointment.unit_id ? String(appointment.unit_id) : null,
    },
    typeof input.recipientLabel === "string" ? input.recipientLabel : null,
    cleanMemberTitle(input.recipientTitle),
    Number(input.expiresInHours ?? DEFAULT_INVITE_HOURS),
    {
      primary: appointmentId,
      group: null,
      unit: null,
    },
    {
      appAdmin: false,
      groupLeader: appointment.role === "group_leader",
      unitLeader: appointment.role === "unit_leader",
    },
    normalizeInvitationContacts({ email: input.email, phone: input.phone }),
  ));
}

export async function listGlobalRoles(actor: PartnerActor) {
  requireAdmin(actor);
  const rows = await getPartnerDb().all<Row>(
    `SELECT appointment.id, appointment.user_id, appointment.role,
            appointment.supervising_overseer_appointment_id,
            appointment.started_at, profile.display_name,
            supervisor_profile.display_name AS supervisor_name
       FROM partner_global_role_appointments appointment
       JOIN partner_profiles profile ON profile.id = appointment.user_id
       LEFT JOIN partner_global_role_appointments supervisor
         ON supervisor.id = appointment.supervising_overseer_appointment_id
       LEFT JOIN partner_profiles supervisor_profile
         ON supervisor_profile.id = supervisor.user_id
      WHERE appointment.ended_at IS NULL
      ORDER BY appointment.role, profile.display_name`,
  );
  return {
    appointments: rows.map((row) => ({
      id: row.id,
      userId: row.user_id,
      displayName: row.display_name,
      role: row.role,
      supervisorAppointmentId: row.supervising_overseer_appointment_id ?? null,
      supervisorName: row.supervisor_name ?? null,
      startedAt: row.started_at,
    })),
  };
}

export async function appointGlobalRole(actor: PartnerActor, input: Row) {
  requireAdmin(actor);
  const userId = requiredId(input.userId, "person");
  const role = String(input.role ?? "");
  const reason = typeof input.reason === "string" ? input.reason.trim().slice(0, 500) : "";
  const supervisorAppointmentId = input.supervisorAppointmentId
    ? requiredId(input.supervisorAppointmentId, "overseer appointment")
    : null;
  if (
    !["app_admin", "overseer", "assistant_overseer"].includes(role) ||
    reason.length < 2 ||
    (role === "assistant_overseer" && !supervisorAppointmentId) ||
    (role !== "assistant_overseer" && supervisorAppointmentId)
  ) {
    throw new PartnerError("invalid_request", "Choose a global role and record the appointment reason.");
  }
  const db = getPartnerDb();
  if (db.dialect !== "postgres") {
    throw new PartnerError("postgres_required", "Global appointments require the pilot database.", 503);
  }
  const discoveredProfile = await db.get<Row>(
    `SELECT id, display_name, active, lifecycle_state, lifecycle_version,
            account_revision, auth_generation, deleted_at, auth_locked_at,
            transfer_in_progress
       FROM partner_profiles WHERE id = ?`,
    [userId],
  );
  if (!discoveredProfile) throw new PartnerError("not_found", "Resource not found.", 404);
  const discoveredSupervisor = supervisorAppointmentId
    ? await db.get<Row>(
      `SELECT id, user_id, role, supervising_overseer_appointment_id,
              started_at, ended_at
         FROM partner_global_role_appointments WHERE id = ?`,
      [supervisorAppointmentId],
    )
    : undefined;
  const affectedUserIds = [actor.user.id, userId, String(discoveredSupervisor?.user_id ?? "")];
  return withPassedTransactionContext(db, async (tx) => {
    await acquireCanonicalAuthorityLocks(tx, {
      userIds: affectedUserIds,
      needsAppAdminQuorum: true,
    });
    const actorAuthority = await revalidateCurrentSession(tx, {
      sessionId: actor.sessionId,
      actorUserId: actor.user.id,
      requireAppAdmin: true,
    });
    const profile = await tx.get<Row>(
      `SELECT id, display_name, active, lifecycle_state, lifecycle_version,
              account_revision, auth_generation, deleted_at, auth_locked_at,
              transfer_in_progress
         FROM partner_profiles WHERE id = ? FOR UPDATE`,
      [userId],
    );
    if (!profile || String(profile.display_name) !== String(discoveredProfile.display_name)
      || Number(profile.active) !== 1 || String(profile.lifecycle_state) !== "operational"
      || profile.deleted_at !== null || profile.auth_locked_at !== null
      || Boolean(profile.transfer_in_progress)
      || Number(profile.lifecycle_version) !== Number(discoveredProfile.lifecycle_version)
      || Number(profile.account_revision) !== Number(discoveredProfile.account_revision)
      || Number(profile.auth_generation) !== Number(discoveredProfile.auth_generation)) {
      throw new PartnerError("stale_profile", "This account changed. Refresh before appointing a role.", 409);
    }
    if (supervisorAppointmentId) {
      const supervisor = await tx.get<Row>(
        `SELECT id, user_id, role, supervising_overseer_appointment_id,
                started_at, ended_at
           FROM partner_global_role_appointments WHERE id = ? FOR UPDATE`,
        [supervisorAppointmentId],
      );
      if (!supervisor || !discoveredSupervisor
        || String(supervisor.user_id) !== String(discoveredSupervisor.user_id)
        || String(supervisor.role) !== String(discoveredSupervisor.role)
        || String(supervisor.started_at) !== String(discoveredSupervisor.started_at)
        || supervisor.ended_at !== discoveredSupervisor.ended_at
        || supervisor.role !== "overseer" || supervisor.ended_at !== null) {
        throw new PartnerError("invalid_supervisor", "Choose an active overseer.");
      }
    }
    if (!actorAuthority.isAppAdmin) {
      throw new PartnerError("admin_required", "Administrator access is required.", 403);
    }
    const id = newId("gra");
    const startedAt = now();
    try {
      await tx.run(
        `INSERT INTO partner_global_role_appointments
          (id, user_id, role, supervising_overseer_appointment_id, started_at,
           appointed_by_user_id, appointment_reason)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [id, userId, role, supervisorAppointmentId, startedAt, actor.user.id, reason],
      );
    } catch {
      throw new PartnerError("appointment_conflict", "This person already has that active role.", 409);
    }
    await audit(tx, actor.user.id, null, "global_role.appoint", "global_role", id, null, {
      userId,
      role,
      supervisorAppointmentId,
      reason,
    });
    return { id, userId, displayName: profile.display_name, role, supervisorAppointmentId, startedAt };
  });
}

export async function endGlobalRole(
  actor: PartnerActor,
  appointmentIdValue: unknown,
  input: Row,
) {
  requireAdmin(actor);
  const appointmentId = requiredId(appointmentIdValue, "global appointment");
  const reason = typeof input.reason === "string" ? input.reason.trim().slice(0, 500) : "";
  if (reason.length < 2) throw new PartnerError("reason_required", "Record why the appointment is ending.");
  const db = getPartnerDb();
  if (db.dialect !== "postgres") {
    throw new PartnerError("postgres_required", "Global appointments require the pilot database.", 503);
  }
  const discovered = await db.get<Row>(
    `SELECT id, user_id, role, supervising_overseer_appointment_id,
            started_at, ended_at
       FROM partner_global_role_appointments WHERE id = ?`,
    [appointmentId],
  );
  if (!discovered || discovered.ended_at !== null) {
    throw new PartnerError("not_found", "Resource not found.", 404);
  }
  return withPassedTransactionContext(db, async (tx) => {
    await acquireCanonicalAuthorityLocks(tx, {
      userIds: [actor.user.id, String(discovered.user_id)],
      needsAppAdminQuorum: true,
    });
    const actorAuthority = await revalidateCurrentSession(tx, {
      sessionId: actor.sessionId,
      actorUserId: actor.user.id,
      requireAppAdmin: true,
    });
    if (!actorAuthority.isAppAdmin) {
      throw new PartnerError("admin_required", "Administrator access is required.", 403);
    }
    const appointment = await tx.get<Row>(
      `SELECT id, user_id, role, supervising_overseer_appointment_id,
              started_at, ended_at
         FROM partner_global_role_appointments WHERE id = ?
           AND ended_at IS NULL FOR UPDATE`,
      [appointmentId],
    );
    if (!appointment || String(appointment.user_id) !== String(discovered.user_id)
      || String(appointment.role) !== String(discovered.role)
      || String(appointment.supervising_overseer_appointment_id ?? "")
        !== String(discovered.supervising_overseer_appointment_id ?? "")
      || String(appointment.started_at) !== String(discovered.started_at)
      || appointment.ended_at !== discovered.ended_at) {
      throw new PartnerError("stale_appointment", "This appointment already changed.", 409);
    }
    if (appointment.role === "app_admin") {
      try {
        await assertLastAdminQuorum(tx, { removingUserId: String(appointment.user_id) });
      } catch (error) {
        const mapped = mapLastAdminError(error);
        if (mapped) throw mapped;
        throw error;
      }
    }
    const endedAt = now();
    let ended: SqlRunResult;
    try {
      ended = await tx.run(
        `UPDATE partner_global_role_appointments
            SET ended_at = ?, ended_by_user_id = ?, ending_reason = ?
          WHERE id = ? AND ended_at IS NULL`,
        [endedAt, actor.user.id, reason, appointmentId],
      );
    } catch (error) {
      const mapped = mapLastAdminError(error);
      if (mapped) throw mapped;
      throw error;
    }
    if (ended.changes !== 1) throw new PartnerError("stale_appointment", "This appointment already changed.", 409);
    await audit(tx, actor.user.id, null, "global_role.end", "global_role", appointmentId, null, {
      reason,
    });
    return { id: appointmentId, endedAt };
  });
}

export async function appointGroupLeader(actor: PartnerActor, input: Row) {
  requireAdmin(actor);
  const groupId = requiredId(input.groupId, "group");
  const userId = requiredId(input.memberId, "member");
  const replaceCurrent = input.replaceCurrent === true;
  const db = getPartnerDb();
  const group = await getGroup(db, groupId);

  return db.transaction(async (tx) => {
    await lockOrganizationScopes(tx, [{
      ageGroupId: String(group.age_group_id),
      groupId,
    }]);
    const lockedGroup = await getGroup(tx, groupId);
    await lockUserAuthority(tx, userId);
    await lockLeadershipScope(tx, "group_leader", groupId, null);
    const lockedMembership = await tx.get<Row>(
      `SELECT * FROM partner_memberships
        WHERE user_id = ? AND group_id = ? AND age_group_id = ? AND active = 1
        FOR UPDATE`,
      [userId, groupId, lockedGroup.age_group_id],
    );
    if (!lockedMembership || lockedMembership.role === "app_admin") {
      throw new PartnerError("not_found", "Resource not found.", 404);
    }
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
      if (tx.dialect === "postgres") {
        await tx.run(
          `UPDATE partner_scoped_role_appointments
              SET ended_at = ?, ended_by_user_id = ?, ending_reason = 'Direct leader replacement'
            WHERE user_id = ? AND role = 'group_leader' AND group_id = ? AND ended_at IS NULL`,
          [startedAt, actor.user.id, current.user_id, groupId],
        );
      }
      await syncLegacyMembershipRole(tx, String(current.membership_id), String(current.user_id));
    }
    const appointmentId = newId("apt");
    await tx.run(
      `INSERT INTO partner_leader_appointments
        (id, membership_id, user_id, role, age_group_id, group_id, unit_id, started_at)
       VALUES (?, ?, ?, 'group_leader', ?, ?, NULL, ?)`,
      [appointmentId, lockedMembership.id, userId, lockedGroup.age_group_id, groupId, startedAt]
    );
    await syncLegacyMembershipRole(tx, String(lockedMembership.id), userId);
    if (tx.dialect === "postgres") {
      const placement = await tx.get<Row>(
        "SELECT id FROM partner_roster_placements WHERE user_id = ? AND ended_at IS NULL",
        [userId],
      );
      if (!placement) throw new PartnerError("invalid_placement", "The member does not have an active roster placement.", 409);
      await tx.run(
        `INSERT INTO partner_scoped_role_appointments
          (id, user_id, roster_placement_id, role, age_group_id, group_id, unit_id,
           started_at, appointed_by_user_id, appointment_reason)
         VALUES (?, ?, ?, 'group_leader', ?, ?, NULL, ?, ?, 'Direct group leader appointment')`,
        [
          newId("sra"),
          userId,
          placement.id,
          lockedGroup.age_group_id,
          groupId,
          startedAt,
          actor.user.id,
        ],
      );
    }
    if (current) await tx.run("UPDATE partner_leader_appointments SET replaced_by_id = ? WHERE id = ?", [appointmentId, current.id]);
    await audit(tx, actor.user.id, String(lockedGroup.age_group_id), current ? "leader.replace_direct" : "leader.appoint", "leader_appointment", appointmentId, current ? { appointmentId: current.id, userId: current.user_id } : null, { userId, groupId });
    return { id: appointmentId, userId, groupId, replacedAppointmentId: current?.id ?? null };
  });
}

export async function appointUnitLeader(actor: PartnerActor, input: Row) {
  const unitId = requiredId(input.unitId, "unit");
  const userId = requiredId(input.memberId, "member");
  const replaceCurrent = input.replaceCurrent === true;
  const db = getPartnerDb();
  const unit = await getUnit(db, unitId);
  const groupId = String(unit.group_id);
  if (!actor.isAppAdmin && !actor.managedGroupIds.includes(groupId)) {
    throw new PartnerError("not_found", "Resource not found.", 404);
  }
  return db.transaction(async (tx) => {
    await lockOrganizationScopes(tx, [{
      ageGroupId: String(unit.age_group_id),
      groupId,
      unitId,
    }]);
    const lockedUnit = await getUnit(tx, unitId);
    const lockedGroup = await getGroup(tx, groupId);
    if (
      String(lockedUnit.group_id) !== groupId ||
      String(lockedUnit.age_group_id) !== String(lockedGroup.age_group_id)
    ) {
      throw new PartnerError("invalid_placement", "Unit is outside the group.");
    }
    await lockUserAuthority(tx, userId);
    await lockLeadershipScope(tx, "unit_leader", groupId, unitId);
    const lockedMembership = await tx.get<Row>(
      `SELECT * FROM partner_memberships
        WHERE user_id = ? AND group_id = ? AND unit_id = ? AND age_group_id = ? AND active = 1
        FOR UPDATE`,
      [userId, groupId, unitId, lockedUnit.age_group_id],
    );
    if (!lockedMembership || lockedMembership.role === "app_admin") {
      throw new PartnerError("not_found", "Resource not found.", 404);
    }
    const current = await tx.get<Row>(
      `SELECT * FROM partner_leader_appointments
        WHERE unit_id = ? AND role = 'unit_leader' AND ended_at IS NULL`,
      [unitId],
    );
    if (current?.user_id === userId) {
      return { id: current.id, userId, groupId, unitId, unchanged: true };
    }
    if (current && !replaceCurrent) {
      throw new PartnerError("leader_exists", "Confirm that you want to replace the current unit leader.", 409);
    }
    const startedAt = now();
    if (current) {
      await tx.run(
        "UPDATE partner_leader_appointments SET ended_at = ?, ended_by = ? WHERE id = ? AND ended_at IS NULL",
        [startedAt, actor.user.id, current.id],
      );
      if (tx.dialect === "postgres") {
        await tx.run(
          `UPDATE partner_scoped_role_appointments
              SET ended_at = ?, ended_by_user_id = ?, ending_reason = 'Direct leader replacement'
            WHERE user_id = ? AND role = 'unit_leader' AND unit_id = ? AND ended_at IS NULL`,
          [startedAt, actor.user.id, current.user_id, unitId],
        );
      }
      await syncLegacyMembershipRole(tx, String(current.membership_id), String(current.user_id));
    }
    const appointmentId = newId("apt");
    await tx.run(
      `INSERT INTO partner_leader_appointments
        (id, membership_id, user_id, role, age_group_id, group_id, unit_id, started_at)
       VALUES (?, ?, ?, 'unit_leader', ?, ?, ?, ?)`,
      [appointmentId, lockedMembership.id, userId, lockedUnit.age_group_id, groupId, unitId, startedAt],
    );
    await syncLegacyMembershipRole(tx, String(lockedMembership.id), userId);
    if (tx.dialect === "postgres") {
      const placement = await tx.get<Row>(
        "SELECT id FROM partner_roster_placements WHERE user_id = ? AND ended_at IS NULL",
        [userId],
      );
      if (!placement) {
        throw new PartnerError("invalid_placement", "The member does not have an active roster placement.", 409);
      }
      await tx.run(
        `INSERT INTO partner_scoped_role_appointments
          (id, user_id, roster_placement_id, role, age_group_id, group_id, unit_id,
           started_at, appointed_by_user_id, appointment_reason)
         VALUES (?, ?, ?, 'unit_leader', ?, ?, ?, ?, ?, 'Direct unit leader appointment')`,
        [
          newId("sra"),
          userId,
          placement.id,
          lockedUnit.age_group_id,
          groupId,
          unitId,
          startedAt,
          actor.user.id,
        ],
      );
    }
    if (current) {
      await tx.run(
        "UPDATE partner_leader_appointments SET replaced_by_id = ? WHERE id = ?",
        [appointmentId, current.id],
      );
    }
    await audit(
      tx,
      actor.user.id,
      String(lockedUnit.age_group_id),
      current ? "leader.replace_direct" : "leader.appoint",
      "leader_appointment",
      appointmentId,
      current ? { appointmentId: current.id, userId: current.user_id } : null,
      { userId, groupId, unitId },
    );
    return {
      id: appointmentId,
      userId,
      groupId,
      unitId,
      replacedAppointmentId: current?.id ?? null,
    };
  });
}

export async function endLeaderAppointment(actor: PartnerActor, appointmentIdValue: unknown) {
  const appointmentId = requiredId(appointmentIdValue, "appointment");
  const db = getPartnerDb();
  if (db.dialect !== "postgres") {
    throw new PartnerError("postgres_required", "Leader appointments require the pilot database.", 503);
  }
  const discovered = await db.get<Row>(
    `SELECT id, membership_id, user_id, role, age_group_id, group_id, unit_id,
            started_at, ended_at
       FROM partner_leader_appointments WHERE id = ?`,
    [appointmentId],
  );
  if (!discovered || discovered.ended_at !== null) throw new PartnerError("not_found", "Resource not found.", 404);
  const endedAt = now();
  const domainAdvisoryKeys = organizationAdvisoryKeys([{
    ageGroupId: String(discovered.age_group_id),
    groupId: String(discovered.group_id),
    unitId: discovered.unit_id ? String(discovered.unit_id) : null,
  }]);
  const leadershipScopeKeys = [
    `partner-leadership-scope:${String(discovered.role)}:${String(discovered.role) === "group_leader"
      ? String(discovered.group_id)
      : String(discovered.unit_id)}`,
  ];
  return withPassedTransactionContext(db, async (tx) => {
    await acquireCanonicalAuthorityLocks(tx, {
      userIds: [actor.user.id, String(discovered.user_id)],
      domainAdvisoryKeys,
      leadershipScopeKeys,
    });
    const actorAuthority = await revalidateCurrentSession(tx, {
      sessionId: actor.sessionId,
      actorUserId: actor.user.id,
    });
    const appointment = await tx.get<Row>(
      `SELECT id, membership_id, user_id, role, age_group_id, group_id, unit_id,
              started_at, ended_at
         FROM partner_leader_appointments
        WHERE id = ? AND ended_at IS NULL FOR UPDATE`,
      [appointmentId],
    );
    if (!appointment
      || String(appointment.membership_id) !== String(discovered.membership_id)
      || String(appointment.user_id) !== String(discovered.user_id)
      || String(appointment.role) !== String(discovered.role)
      || String(appointment.age_group_id) !== String(discovered.age_group_id)
      || String(appointment.group_id) !== String(discovered.group_id)
      || String(appointment.unit_id ?? "") !== String(discovered.unit_id ?? "")
      || String(appointment.started_at) !== String(discovered.started_at)
      || appointment.ended_at !== discovered.ended_at) {
      throw new PartnerError("stale_appointment", "This appointment already changed.", 409);
    }
    if (appointment.role === "group_leader" && !actorAuthority.isAppAdmin) {
      throw new PartnerError("not_found", "Resource not found.", 404);
    }
    if (appointment.role === "unit_leader" && !actorAuthority.isAppAdmin) {
      const managingRole = await tx.get<Row>(
        `SELECT id FROM partner_scoped_role_appointments
          WHERE user_id = ? AND role = 'group_leader' AND group_id = ?
            AND started_at <= CURRENT_TIMESTAMP AND ended_at IS NULL
          ORDER BY id LIMIT 1`,
        [actor.user.id, appointment.group_id],
      );
      if (!managingRole) throw new PartnerError("not_found", "Resource not found.", 404);
    }
    const ended = await tx.run(
      "UPDATE partner_leader_appointments SET ended_at = ?, ended_by = ? WHERE id = ? AND ended_at IS NULL",
      [endedAt, actor.user.id, appointmentId]
    );
    if (ended.changes !== 1) throw new PartnerError("stale_appointment", "This appointment already changed.", 409);
    await tx.run(
      `UPDATE partner_scoped_role_appointments
          SET ended_at = ?, ended_by_user_id = ?, ending_reason = 'Leader appointment ended'
        WHERE user_id = ? AND role = ? AND group_id = ?
          AND unit_id IS NOT DISTINCT FROM ? AND ended_at IS NULL`,
      [
        endedAt,
        actor.user.id,
        appointment.user_id,
        appointment.role,
        appointment.group_id,
        appointment.unit_id ?? null,
      ],
    );
    await syncLegacyMembershipRole(
      tx,
      String(appointment.membership_id),
      String(appointment.user_id),
    );
    await audit(tx, actor.user.id, String(appointment.age_group_id), "leader.end", "leader_appointment", appointmentId);
    return { id: appointmentId, endedAt };
  });
}
