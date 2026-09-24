import { newId } from "../crypto";
import { getPartnerDb } from "../db";
import { cleanMemberTitle, normalizeLoginName } from "../titles";
import { PartnerError, type PartnerActor } from "../types";
import {
  acquireCanonicalAuthorityLocks,
  revalidateCurrentSession,
  transitionProfileAtomically,
  withPassedTransactionContext,
} from "../account-authority";
import {
  type Row,
  now,
  truthy,
  cleanName,
  requiredId,
  audit,
  lockUserAuthority,
  getGroup,
  getUnit,
  lockOrganizationScopes,
  organizationAdvisoryKeys,
} from "./shared";
import { discoverAllClaimedTransitionAuthority } from "./invitations";

async function membershipForManagement(actor: PartnerActor, membershipId: string): Promise<Row> {
  const db = getPartnerDb();
  const row = db.dialect === "postgres"
    ? await db.get<Row>(
      `SELECT m.*, p.display_name, p.member_title,
              EXISTS (
                SELECT 1 FROM partner_global_role_appointments global_role
                 WHERE global_role.user_id = m.user_id AND global_role.ended_at IS NULL
              ) AS has_global_role,
              EXISTS (
                SELECT 1 FROM partner_scoped_role_appointments scoped_role
                 WHERE scoped_role.user_id = m.user_id AND scoped_role.ended_at IS NULL
              ) AS has_scoped_role
         FROM partner_memberships m
         JOIN partner_profiles p ON p.id = m.user_id
        WHERE m.id = ?`,
      [membershipId],
    )
    : await db.get<Row>(
      `SELECT m.*, p.display_name, p.member_title, 0 AS has_global_role, 0 AS has_scoped_role
         FROM partner_memberships m
         JOIN partner_profiles p ON p.id = m.user_id
        WHERE m.id = ?`,
      [membershipId],
    );
  if (!row) throw new PartnerError("not_found", "Resource not found.", 404);
  const hasGlobalRole = truthy(row.has_global_role);
  const allowed = actor.isAppAdmin ||
    (!hasGlobalRole &&
      actor.managedGroupIds.includes(String(row.group_id)) &&
      (row.role === "member" || row.role === "unit_leader")) ||
    (!hasGlobalRole &&
      row.role === "member" &&
      row.unit_id &&
      actor.managedUnitIds.includes(String(row.unit_id)));
  if (!allowed || row.role === "app_admin") throw new PartnerError("not_found", "Resource not found.", 404);
  return row;
}

export async function updateMemberProfile(
  actor: PartnerActor,
  membershipIdValue: unknown,
  input: Row,
) {
  const membershipId = requiredId(membershipIdValue, "membership");
  const current = await membershipForManagement(actor, membershipId);
  const displayName = cleanName(input.displayName);
  const memberTitle = cleanMemberTitle(input.title);
  const db = getPartnerDb();
  await db.transaction(async (tx) => {
    const updatedAt = now();
    const changed = await tx.run(
      `UPDATE partner_profiles
          SET display_name = ?, member_title = ?, login_name_normalized = ?, updated_at = ?
        WHERE id = ?`,
      [
        displayName,
        memberTitle,
        normalizeLoginName(displayName),
        updatedAt,
        current.user_id,
      ],
    );
    if (changed.changes !== 1) {
      throw new PartnerError("stale_member", "This member changed. Refresh and try again.", 409);
    }
    await audit(
      tx,
      actor.user.id,
      String(current.age_group_id),
      "member.update",
      "profile",
      String(current.user_id),
      {
        displayName: current.display_name,
        title: cleanMemberTitle(current.member_title, false),
      },
      { displayName, title: memberTitle },
    );
  });
  return {
    id: current.user_id,
    membershipId,
    displayName,
    title: memberTitle,
  };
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
  const sameUnitManager =
    current.role === "member" &&
    current.unit_id &&
    actor.managedUnitIds.includes(String(current.unit_id)) &&
    !crossGroup &&
    unitId === current.unit_id;
  if (
    !actor.isAppAdmin &&
    (crossGroup || (!actor.managedGroupIds.includes(groupId) && !sameUnitManager))
  ) {
    throw new PartnerError("not_found", "Resource not found.", 404);
  }
  const future = await db.all<Row>(
    `SELECT DISTINCT a.id, a.date FROM partner_assignments a
     JOIN partner_assignment_members am ON am.assignment_id = a.id
     WHERE am.user_id = ? AND am.active = 1 AND a.status <> 'cancelled' AND a.date >= ?`,
    [current.user_id, now().slice(0, 10)]
  );
  const appointments = await db.all<Row>(
    "SELECT id, role, group_id, unit_id FROM partner_leader_appointments WHERE membership_id = ? AND ended_at IS NULL",
    [membershipId]
  );
  const leadershipFitsDestination = appointments.every((appointment) =>
    appointment.role === "group_leader"
      ? String(appointment.group_id) === groupId
      : String(appointment.unit_id) === String(unitId),
  );
  const impact = { futureAssignments: future.length, activeLeadership: appointments.length > 0, crossGroup, rolePreserving: leadershipFitsDestination };
  if (input.preview === true) return { preview: true, impact };
  if (appointments.length > 0 && (!actor.isAppAdmin || !leadershipFitsDestination)) {
    throw new PartnerError("move_blocked", "Choose a placement that remains inside the leader’s current scope, or change the leadership appointment first.", 409);
  }
  if (current.age_group_id !== ageGroupId && future.length > 0) {
    throw new PartnerError("move_blocked", "Resolve future assignments before moving to another age group.", 409);
  }
  await db.transaction(async (tx) => {
    await lockOrganizationScopes(tx, [
      {
        ageGroupId: String(current.age_group_id),
        groupId: String(current.group_id),
        unitId: current.unit_id ? String(current.unit_id) : null,
      },
      { ageGroupId, groupId, unitId },
    ]);
    await lockUserAuthority(tx, String(current.user_id));
    const destinationGroup = await getGroup(tx, groupId);
    if (String(destinationGroup.age_group_id) !== ageGroupId) {
      throw new PartnerError("invalid_placement", "Group is outside the age group.");
    }
    if (unitId) {
      const destinationUnit = await getUnit(tx, unitId);
      if (String(destinationUnit.group_id) !== groupId) {
        throw new PartnerError("invalid_placement", "Unit is outside the group.");
      }
    }
    const lockedCurrent = await tx.get<Row>(
      tx.dialect === "postgres"
        ? "SELECT * FROM partner_memberships WHERE id = ? AND active = 1 FOR UPDATE"
        : "SELECT * FROM partner_memberships WHERE id = ? AND active = 1",
      [membershipId],
    );
    if (!lockedCurrent) throw new PartnerError("not_found", "Resource not found.", 404);
    if (lockedCurrent.age_group_id !== ageGroupId) {
      const lockedFuture = await tx.get<Row>(
        `SELECT a.id FROM partner_assignments a
          JOIN partner_assignment_members am ON am.assignment_id = a.id
         WHERE am.user_id = ? AND am.active = 1
           AND a.status <> 'cancelled' AND a.date >= ?
         LIMIT 1`,
        [lockedCurrent.user_id, now().slice(0, 10)],
      );
      if (lockedFuture) {
        throw new PartnerError("move_blocked", "Resolve future assignments before moving to another age group.", 409);
      }
    }
    if (tx.dialect === "postgres") {
      const activeScopedRoles = await tx.all<Row>(
        `SELECT id, role, group_id, unit_id FROM partner_scoped_role_appointments
          WHERE user_id = ? AND ended_at IS NULL
          FOR UPDATE`,
        [lockedCurrent.user_id],
      );
      const scopedRolesFit = activeScopedRoles.every((role) =>
        role.role === "group_leader"
          ? String(role.group_id) === groupId
          : String(role.unit_id) === String(unitId),
      );
      if (activeScopedRoles.length > 0 && (!actor.isAppAdmin || !scopedRolesFit)) {
        throw new PartnerError("move_blocked", "Choose a placement inside the current leadership scope, or change the leadership appointment first.", 409);
      }
    }
    const activeLegacyAppointment = await tx.get<Row>(
      tx.dialect === "postgres"
        ? `SELECT id FROM partner_leader_appointments
            WHERE membership_id = ? AND ended_at IS NULL FOR UPDATE`
        : `SELECT id FROM partner_leader_appointments
            WHERE membership_id = ? AND ended_at IS NULL`,
      [membershipId],
    );
    if (activeLegacyAppointment && (!actor.isAppAdmin || !leadershipFitsDestination)) {
      throw new PartnerError("move_blocked", "Replace or end this leader appointment first.", 409);
    }
    const moved = await tx.run(
      "UPDATE partner_memberships SET age_group_id = ?, group_id = ?, unit_id = ? WHERE id = ? AND active = 1",
      [ageGroupId, groupId, unitId, membershipId],
    );
    if (moved.changes !== 1) {
      throw new PartnerError("stale_membership", "This membership changed. Refresh before moving it.", 409);
    }
    if (tx.dialect === "postgres") {
      const newPlacementId = newId("plc");
      await tx.run(
        `UPDATE partner_roster_placements
            SET ended_at = ?, ended_by_user_id = ?, ending_reason = 'Placement changed',
                updated_at = ?
          WHERE user_id = ? AND ended_at IS NULL`,
        [now(), actor.user.id, now(), lockedCurrent.user_id],
      );
      await tx.run(
        `INSERT INTO partner_roster_placements
          (id, user_id, age_group_id, group_id, unit_id, started_at, created_by_user_id)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [newPlacementId, lockedCurrent.user_id, ageGroupId, groupId, unitId, now(), actor.user.id],
      );
      await tx.run(
        `UPDATE partner_scoped_role_appointments
            SET roster_placement_id = ?
          WHERE user_id = ? AND ended_at IS NULL`,
        [newPlacementId, lockedCurrent.user_id],
      );
    }
    if (lockedCurrent.age_group_id === ageGroupId) {
      await tx.run(
        `UPDATE partner_assignment_members
         SET group_id_snapshot = ?, unit_id_snapshot = ?
         WHERE user_id = ? AND active = 1 AND assignment_id IN
           (SELECT id FROM partner_assignments WHERE date >= ? AND status <> 'cancelled')`,
        [groupId, unitId, lockedCurrent.user_id, now().slice(0, 10)],
      );
    }
    await audit(tx, actor.user.id, ageGroupId, "membership.move", "membership", membershipId, {
      ageGroupId: lockedCurrent.age_group_id,
      groupId: lockedCurrent.group_id,
      unitId: lockedCurrent.unit_id,
    }, { ageGroupId, groupId, unitId, impact });
  });
  return { id: membershipId, ageGroupId, groupId, unitId, impact };
}

export async function setMembershipActive(
  actor: PartnerActor,
  membershipIdValue: unknown,
  active: boolean,
  reason?: unknown,
  placementInput: Row = {},
) {
  const membershipId = requiredId(membershipIdValue, "membership");
  const current = await membershipForManagement(actor, membershipId);
  const ageGroupId = active && placementInput.ageGroupId
    ? requiredId(placementInput.ageGroupId, "age group")
    : String(current.age_group_id);
  const groupId = active && placementInput.groupId
    ? requiredId(placementInput.groupId, "group")
    : String(current.group_id);
  const unitId = active && placementInput.unitId
    ? requiredId(placementInput.unitId, "unit")
    : active && "unitId" in placementInput
      ? null
      : current.unit_id
        ? String(current.unit_id)
        : null;
  const crossGroup = String(current.age_group_id) !== ageGroupId || String(current.group_id) !== groupId;
  const sameUnitManager =
    current.role === "member" &&
    current.unit_id &&
    actor.managedUnitIds.includes(String(current.unit_id)) &&
    !crossGroup &&
    unitId === String(current.unit_id);
  if (
    active &&
    !actor.isAppAdmin &&
    (crossGroup || (!actor.managedGroupIds.includes(groupId) && !sameUnitManager))
  ) {
    throw new PartnerError("not_found", "Resource not found.", 404);
  }
  const db = getPartnerDb();
  const changedAt = now();
  await withPassedTransactionContext(db, async (tx) => {
    const organizationKeys = organizationAdvisoryKeys([
      {
        ageGroupId: String(current.age_group_id),
        groupId: String(current.group_id),
        unitId: current.unit_id ? String(current.unit_id) : null,
      },
      { ageGroupId, groupId, unitId },
    ]);
    const invitationAuthority = await discoverAllClaimedTransitionAuthority(
      tx,
      String(current.user_id),
    );
    const canonicalUserIds = [actor.user.id, ...invitationAuthority.userIds];
    const canonicalDomainKeys = [
      ...organizationKeys,
      ...invitationAuthority.domainAdvisoryKeys,
    ];
    if (tx.dialect === "postgres") {
      await acquireCanonicalAuthorityLocks(tx, {
        userIds: canonicalUserIds,
        leadershipScopeKeys: invitationAuthority.leadershipScopeKeys,
        needsAppAdminQuorum: true,
        domainAdvisoryKeys: canonicalDomainKeys,
        partnerInvitationIds: invitationAuthority.partnerInvitationIds,
        worshipInvitationIds: invitationAuthority.worshipInvitationIds,
        includeLifecycleEvent: true,
        transitionWitness: {
          targetUserId: String(current.user_id),
          actorUserId: actor.user.id,
          userIds: canonicalUserIds,
          domainAdvisoryKeys: invitationAuthority.domainAdvisoryKeys,
          leadershipScopeKeys: invitationAuthority.leadershipScopeKeys,
          partnerInvitationIds: invitationAuthority.partnerInvitationIds,
          worshipInvitationIds: invitationAuthority.worshipInvitationIds,
        },
      });
      await revalidateCurrentSession(tx, {
        sessionId: actor.sessionId,
        actorUserId: actor.user.id,
        requireAppAdmin: true,
      });
    }
    if (tx.dialect !== "postgres") {
      await lockOrganizationScopes(tx, [
        {
          ageGroupId: String(current.age_group_id),
          groupId: String(current.group_id),
          unitId: current.unit_id ? String(current.unit_id) : null,
        },
        { ageGroupId, groupId, unitId },
      ]);
    }
    if (active) {
      const destinationGroup = await tx.get<Row>(
        `SELECT groups.id
           FROM partner_groups groups
           JOIN partner_age_groups age_group ON age_group.id = groups.age_group_id
          WHERE groups.id = ? AND groups.age_group_id = ?
            AND groups.archived_at IS NULL AND age_group.archived_at IS NULL`,
        [groupId, ageGroupId],
      );
      if (!destinationGroup) {
        throw new PartnerError(
          "restore_blocked",
          "Restore the destination age group and group before restoring this person.",
          409,
        );
      }
      if (unitId) {
        const destinationUnit = await tx.get<Row>(
          `SELECT id FROM partner_units
            WHERE id = ? AND group_id = ? AND age_group_id = ? AND archived_at IS NULL`,
          [unitId, groupId, ageGroupId],
        );
        if (!destinationUnit) {
          throw new PartnerError(
            "restore_blocked",
            "Restore the destination unit before restoring this person.",
            409,
          );
        }
      }
    }
    if (tx.dialect !== "postgres") await lockUserAuthority(tx, String(current.user_id));
    const lockedMembership = await tx.get<Row>(
      tx.dialect === "postgres"
        ? "SELECT * FROM partner_memberships WHERE id = ? FOR UPDATE"
        : "SELECT * FROM partner_memberships WHERE id = ?",
      [membershipId],
    );
    if (!lockedMembership) throw new PartnerError("not_found", "Resource not found.", 404);
    if (active && Boolean(lockedMembership.active)) {
      throw new PartnerError(
        "stale_membership",
        "This account is already active. Refresh before updating it.",
        409,
      );
    }
    if (!active && tx.dialect === "postgres") {
      const globalRoles = await tx.all<Row>(
        `SELECT id, role FROM partner_global_role_appointments
          WHERE user_id = ? AND ended_at IS NULL FOR UPDATE`,
        [current.user_id],
      );
      const scopedRoles = await tx.all<Row>(
        `SELECT id, role FROM partner_scoped_role_appointments
          WHERE user_id = ? AND ended_at IS NULL FOR UPDATE`,
        [current.user_id],
      );
      if (globalRoles.length || scopedRoles.length) {
        throw new PartnerError(
          "protected_role",
          "End this person’s active leadership or global appointment before deactivating the account.",
          409,
        );
      }
    }
    const profileBeforeMembership = tx.dialect === "postgres"
      ? await tx.get<Row>(
        `SELECT lifecycle_state, lifecycle_version, account_revision, auth_generation
           FROM partner_profiles WHERE id = ? FOR UPDATE`,
        [current.user_id],
      )
      : undefined;
    const membershipUpdate = active
      ? await tx.run(
        `UPDATE partner_memberships
            SET active = 1, ended_at = NULL, age_group_id = ?, group_id = ?, unit_id = ?
          WHERE id = ? AND active = 0`,
        [ageGroupId, groupId, unitId, membershipId],
      )
      : await tx.run(
        "UPDATE partner_memberships SET active = 0, ended_at = ? WHERE id = ?",
        [changedAt, membershipId],
      );
    if (membershipUpdate.changes !== 1) {
      throw new PartnerError("stale_membership", "This membership changed. Refresh before updating it.", 409);
    }
    const profileUpdate = tx.dialect === "postgres"
      ? await (async () => {
        if (!profileBeforeMembership) {
          throw new PartnerError("not_found", "Resource not found.", 404);
        }
        const transitioned = await transitionProfileAtomically(tx, {
          userId: String(current.user_id),
          fromState: String(profileBeforeMembership.lifecycle_state),
          toState: active ? "operational" : "suspended",
          expectedLifecycleVersion: Number(profileBeforeMembership.lifecycle_version),
          expectedAccountRevision: Number(profileBeforeMembership.account_revision),
          expectedAuthGeneration: Number(profileBeforeMembership.auth_generation),
          active,
          actorUserId: actor.user.id,
          sessionId: actor.sessionId,
          eventType: active ? "reactivated" : "suspended",
          reasonCode: active ? "lifecycle_transition" : "account_suspended",
          reason: typeof reason === "string" && reason.trim().length >= 2
            ? reason.trim().slice(0, 500)
            : active ? "Membership restored" : "Membership deactivated",
          canonicalAuthority: {
            userIds: canonicalUserIds,
            leadershipScopeKeys: invitationAuthority.leadershipScopeKeys,
            domainAdvisoryKeys: canonicalDomainKeys,
            partnerInvitationIds: invitationAuthority.partnerInvitationIds,
            worshipInvitationIds: invitationAuthority.worshipInvitationIds,
            needsAppAdminQuorum: true,
            includeLifecycleEvent: true,
            transitionWitness: {
              targetUserId: String(current.user_id),
              actorUserId: actor.user.id,
              userIds: canonicalUserIds,
              domainAdvisoryKeys: invitationAuthority.domainAdvisoryKeys,
              leadershipScopeKeys: invitationAuthority.leadershipScopeKeys,
              partnerInvitationIds: invitationAuthority.partnerInvitationIds,
              worshipInvitationIds: invitationAuthority.worshipInvitationIds,
            },
          },
        });
        return { changes: 1, ...transitioned };
      })()
      : await tx.run("UPDATE partner_profiles SET active = ?, updated_at = ? WHERE id = ?", [
        active ? 1 : 0,
        changedAt,
        current.user_id,
      ]);
    if (profileUpdate.changes !== 1) {
      throw new PartnerError("not_found", "Resource not found.", 404);
    }
    if (!active) {
      if (tx.dialect !== "postgres") {
        await tx.run("UPDATE partner_sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL", [
          changedAt,
          current.user_id,
        ]);
      }
      await tx.run(
        `UPDATE partner_leader_appointments SET ended_at = ?, ended_by = ?
         WHERE membership_id = ? AND ended_at IS NULL`,
        [changedAt, actor.user.id, membershipId]
      );
      if (tx.dialect === "postgres") {
        await tx.run(
          `UPDATE partner_roster_placements
              SET ended_at = ?, ended_by_user_id = ?, ending_reason = ?, updated_at = ?
            WHERE user_id = ? AND ended_at IS NULL`,
          [
            changedAt,
            actor.user.id,
            typeof reason === "string" ? reason.slice(0, 300) : "Membership deactivated",
            changedAt,
            current.user_id,
          ],
        );
      }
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
    } else if (tx.dialect === "postgres") {
      const placement = await tx.get<Row>(
        "SELECT id FROM partner_roster_placements WHERE user_id = ? AND ended_at IS NULL",
        [current.user_id],
      );
      if (!placement) {
        await tx.run(
          `INSERT INTO partner_roster_placements
            (id, user_id, age_group_id, group_id, unit_id, started_at, created_by_user_id)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
          [
            newId("plc"),
            current.user_id,
            ageGroupId,
            groupId,
            unitId,
            changedAt,
            actor.user.id,
          ],
        );
      }
    }
    await audit(tx, actor.user.id, active ? ageGroupId : String(lockedMembership.age_group_id), active ? "membership.restore" : "membership.deactivate", "membership", membershipId, null, {
      reason: typeof reason === "string" ? reason.slice(0, 300) : null,
      ...(active ? { ageGroupId, groupId, unitId } : {}),
    });
  });
  return { id: membershipId, active };
}
