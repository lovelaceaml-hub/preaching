import { newId } from "@/lib/partner/crypto";
import { getPartnerDb, type PartnerSql } from "@/lib/partner/db";
import type { PartnerActor } from "@/lib/partner/types";
import { createWorshipAssignmentDraft, type WorshipAssignmentMode } from "../assignment-engine";
import { decryptWorshipPayload } from "../crypto";
import { WorshipDataError } from "../types";
import { incrementWorshipUsage } from "../administration";
import {
  type Row,
  lockDepartmentScheduling,
  text,
  optionalText,
  id,
  integer,
  truthy,
  dateOnly,
  iso,
  audit,
  requireCoordinator,
  activeDepartment,
  worshipUnavailabilityOverlapsServiceSql,
  confirmedRoster,
} from "./shared";

const ASSIGNMENT_MODES = new Set<WorshipAssignmentMode>([
  "manual",
  "auto_balanced",
  "auto_fixed",
  "auto_cast_lots",
]);

interface AssignmentDraftInput {
  serviceId: string;
  dutyRoleId: string;
  rosterEntryId: string;
  position: number;
  source: string;
  availabilityOverrideConfirmationId: string | null;
  doubleDutyOverrideReason: string | null;
  replacesAssignmentId: string | null;
}

function manualAssignmentInput(value: unknown): AssignmentDraftInput {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new WorshipDataError("invalid_request", "Assignment is invalid.");
  }
  const row = value as Record<string, unknown>;
  const overrideConfirmationId =
    row.unavailabilityOverrideConfirmationId === undefined ||
    row.unavailabilityOverrideConfirmationId === null ||
    row.unavailabilityOverrideConfirmationId === ""
      ? null
      : id(
          row.unavailabilityOverrideConfirmationId,
          "availability override confirmation",
        );
  return {
    serviceId: id(row.serviceId, "service"),
    dutyRoleId: id(row.dutyRoleId, "duty role"),
    rosterEntryId: id(row.rosterEntryId, "roster member"),
    position:
      row.position === undefined
        ? 1
        : integer(row.position, "Position", 1, 20),
    source: "manual",
    availabilityOverrideConfirmationId: overrideConfirmationId,
    doubleDutyOverrideReason: optionalText(
      row.doubleDutyOverrideReason,
      "Double-duty reason",
      500,
    ),
    replacesAssignmentId:
      row.replacesAssignmentId === undefined ||
      row.replacesAssignmentId === null ||
      row.replacesAssignmentId === ""
        ? null
        : id(row.replacesAssignmentId, "assignment being replaced"),
  };
}

async function validateManualAssignmentConstraints(
  db: PartnerSql,
  departmentId: string,
  assignments: AssignmentDraftInput[],
): Promise<void> {
  const slotKeys = new Set<string>();
  for (const assignment of assignments) {
    const slotKey = `${assignment.serviceId}|${assignment.dutyRoleId}|${assignment.position}`;
    if (slotKeys.has(slotKey)) {
      throw new WorshipDataError(
        "duplicate_assignment_slot",
        "A duty slot appears more than once in this draft.",
        409,
      );
    }
    slotKeys.add(slotKey);
  }

  const serviceIds = [...new Set(assignments.map((row) => row.serviceId))];
  const rosterIds = [...new Set(assignments.map((row) => row.rosterEntryId))];
  const rosterIdentityRows = await db.all<Row>(
    `SELECT id, user_id
       FROM worship_roster_entries
      WHERE id = ANY(?::TEXT[])
      FOR UPDATE`,
    [rosterIds],
  );
  const userIds = [
    ...new Set(
      rosterIdentityRows
        .filter((row) => row.user_id)
        .map((row) => String(row.user_id)),
    ),
  ];
  const userIdByRosterId = new Map(
    rosterIdentityRows.map((row) => [
      String(row.id),
      row.user_id ? String(row.user_id) : null,
    ]),
  );
  const unavailableRows = await db.all<Row>(
    `SELECT DISTINCT unavailable.roster_entry_id, service.id AS service_id
           FROM worship_unavailability unavailable
           JOIN worship_services service
             ON service.id = ANY(?::TEXT[])
            AND unavailable.starts_at <
              ((service.service_date::TEXT || ' ' ||
                service.local_start_time::TEXT)::TIMESTAMP
                AT TIME ZONE service.timezone)
              + service.duration_minutes * INTERVAL '1 minute'
            AND unavailable.ends_at >
              ((service.service_date::TEXT || ' ' ||
                service.local_start_time::TEXT)::TIMESTAMP
                AT TIME ZONE service.timezone)
          WHERE unavailable.roster_entry_id = ANY(?::TEXT[])
            AND unavailable.department_id = ?
            AND unavailable.revoked_at IS NULL`,
    [serviceIds, rosterIds, departmentId],
  );
  const confirmationRows = await db.all<Row>(
    `SELECT id, roster_entry_id, service_id, duty_role_id, position
           FROM worship_unavailability_override_confirmations
          WHERE roster_entry_id = ANY(?::TEXT[])
            AND service_id = ANY(?::TEXT[])
            AND revoked_at IS NULL
          FOR UPDATE`,
    [rosterIds, serviceIds],
  );
  const compatibleRows = await db.all<Row>(
    `SELECT pair.first_role_id, pair.second_role_id
           FROM worship_compatible_role_pairs pair
           JOIN worship_duty_roles first_role
             ON first_role.id = pair.first_role_id
          WHERE first_role.department_id = ?`,
    [departmentId],
  );
  const existingRows = await db.all<Row>(
    `SELECT assignment.id, assignment.service_id,
                assignment.duty_role_id, assignment.roster_entry_id,
                assignment.position, assignment.state,
                assignment.double_duty_override_reason,
                roster.user_id
           FROM worship_assignments assignment
           JOIN worship_roster_entries roster
             ON roster.id = assignment.roster_entry_id
          WHERE assignment.service_id = ANY(?::TEXT[])
            AND assignment.state NOT IN ('replaced', 'cancelled')
            AND (
              assignment.roster_entry_id = ANY(?::TEXT[])
              OR (
                cardinality(?::TEXT[]) > 0
                AND roster.user_id = ANY(?::TEXT[])
              )
            )
          ORDER BY assignment.id
          FOR UPDATE`,
    [serviceIds, rosterIds, userIds, userIds],
  );

  const unavailable = new Set(
    unavailableRows.map(
      (row) => `${String(row.roster_entry_id)}|${String(row.service_id)}`,
    ),
  );
  const confirmationByTuple = new Map(
    confirmationRows.map((row) => [
      `${String(row.roster_entry_id)}|${String(row.service_id)}|${String(row.duty_role_id)}|${Number(row.position)}`,
      String(row.id),
    ]),
  );
  const confirmationById = new Map(
    confirmationRows.map((row) => [
      String(row.id),
      `${String(row.roster_entry_id)}|${String(row.service_id)}|${String(row.duty_role_id)}|${Number(row.position)}`,
    ]),
  );
  const compatible = new Set(
    compatibleRows.map((row) => {
      const first = String(row.first_role_id);
      const second = String(row.second_role_id);
      return first < second ? `${first}|${second}` : `${second}|${first}`;
    }),
  );
  let scheduled = existingRows.map((row) => ({
    id: String(row.id),
    serviceId: String(row.service_id),
    dutyRoleId: String(row.duty_role_id),
    rosterEntryId: String(row.roster_entry_id),
    identityKey: row.user_id
      ? `user:${String(row.user_id)}`
      : `roster:${String(row.roster_entry_id)}`,
    position: Number(row.position),
    doubleDutyOverrideReason: row.double_duty_override_reason
      ? String(row.double_duty_override_reason)
      : null,
  }));

  for (const assignment of assignments) {
    const confirmationTuple =
      `${assignment.rosterEntryId}|${assignment.serviceId}|` +
      `${assignment.dutyRoleId}|${assignment.position}`;
    if (unavailable.has(`${assignment.rosterEntryId}|${assignment.serviceId}`)) {
      const explicitConfirmation = assignment.availabilityOverrideConfirmationId;
      const matchingConfirmation = explicitConfirmation
        ? confirmationById.get(explicitConfirmation) === confirmationTuple
          ? explicitConfirmation
          : null
        : confirmationByTuple.get(confirmationTuple) ?? null;
      if (!matchingConfirmation) {
        throw new WorshipDataError(
          "unavailability_confirmation_required",
          "This member is unavailable. They must confirm this exact duty exception before it can be saved.",
          409,
        );
      }
      assignment.availabilityOverrideConfirmationId = matchingConfirmation;
    } else {
      assignment.availabilityOverrideConfirmationId = null;
    }

    scheduled = scheduled.filter(
      (existing) =>
        existing.id !== assignment.replacesAssignmentId &&
        !(
          existing.serviceId === assignment.serviceId &&
          existing.dutyRoleId === assignment.dutyRoleId &&
          existing.position === assignment.position
        ),
    );
    const sameServiceDuties = scheduled.filter(
      (existing) =>
        existing.serviceId === assignment.serviceId &&
        existing.identityKey ===
          (userIdByRosterId.get(assignment.rosterEntryId)
            ? `user:${userIdByRosterId.get(assignment.rosterEntryId)}`
            : `roster:${assignment.rosterEntryId}`),
    );
    for (const existing of sameServiceDuties) {
      const first =
        existing.dutyRoleId < assignment.dutyRoleId
          ? existing.dutyRoleId
          : assignment.dutyRoleId;
      const second =
        existing.dutyRoleId < assignment.dutyRoleId
          ? assignment.dutyRoleId
          : existing.dutyRoleId;
      if (
        first !== second &&
        compatible.has(`${first}|${second}`)
      ) {
        continue;
      }
      if (
        !assignment.doubleDutyOverrideReason &&
        !existing.doubleDutyOverrideReason
      ) {
        throw new WorshipDataError(
          "double_duty_blocked",
          "This member already has a duty in the same service. Choose a compatible role pair or record an override reason.",
          409,
        );
      }
    }
    scheduled.push({
      id: `draft:${confirmationTuple}`,
      serviceId: assignment.serviceId,
      dutyRoleId: assignment.dutyRoleId,
      rosterEntryId: assignment.rosterEntryId,
      identityKey: userIdByRosterId.get(assignment.rosterEntryId)
        ? `user:${userIdByRosterId.get(assignment.rosterEntryId)}`
        : `roster:${assignment.rosterEntryId}`,
      position: assignment.position,
      doubleDutyOverrideReason: assignment.doubleDutyOverrideReason,
    });
  }
}

async function autoAssignmentInputs(
  db: PartnerSql,
  departmentId: string,
  mode: WorshipAssignmentMode,
  serviceIds: string[],
  seed: string | undefined,
  confirmation: { revision: number; confirmedAt: string },
): Promise<{ assignments: AssignmentDraftInput[]; audit: unknown }> {
  const services = await db.all<Row>(
    `SELECT id, service_date, local_start_time
       FROM worship_services
      WHERE id = ANY(?::TEXT[]) AND state <> 'cancelled'
      ORDER BY service_date, local_start_time, id`,
    [serviceIds],
  );
  if (services.length !== serviceIds.length) {
    throw new WorshipDataError(
      "service_not_found",
      "One or more services were not found.",
      404,
    );
  }
  const roles = await db.all<Row>(
    `SELECT id, name, positions_per_service
       FROM worship_duty_roles
      WHERE department_id = ? AND archived_at IS NULL
      ORDER BY sort_order, name, id`,
    [departmentId],
  );
  if (!roles.length) {
    throw new WorshipDataError(
      "no_duty_roles",
      "Add at least one duty role before auto assigning.",
      409,
    );
  }
  const occupiedAssignments = await db.all<Row>(
    `SELECT assignment.service_id, assignment.duty_role_id,
            assignment.roster_entry_id, assignment.position
       FROM worship_assignments assignment
       JOIN worship_duty_roles role ON role.id = assignment.duty_role_id
      WHERE role.department_id = ?
        AND assignment.service_id = ANY(?::TEXT[])
        AND assignment.state NOT IN ('replaced', 'cancelled')`,
    [departmentId, serviceIds],
  );
  const occupiedSlots = new Set(occupiedAssignments.map((assignment) =>
    `${String(assignment.service_id)}|${String(assignment.duty_role_id)}|${Number(assignment.position)}`,
  ));
  const openPositionsByServiceRole = new Map<string, number[]>();
  for (const service of services) {
    for (const role of roles) {
      const key = `${String(service.id)}|${String(role.id)}`;
      openPositionsByServiceRole.set(
        key,
        Array.from({ length: Number(role.positions_per_service) }, (_, index) => index + 1)
          .filter((position) => !occupiedSlots.has(`${key}|${position}`)),
      );
    }
  }
  const members = await db.all<Row>(
    `SELECT roster.id, roster.user_id, roster.display_name, roster.active,
            roster.fixed_order,
            count(assignment.id) FILTER (
              WHERE assignment.state NOT IN ('replaced', 'cancelled')
            ) AS total_assignments,
            max(service.service_date) FILTER (
              WHERE assignment.state NOT IN ('replaced', 'cancelled')
            ) AS last_assigned_date
       FROM worship_roster_entries roster
       LEFT JOIN worship_assignments assignment
         ON assignment.roster_entry_id = roster.id
       LEFT JOIN worship_services service ON service.id = assignment.service_id
      WHERE roster.department_id = ? AND roster.archived_at IS NULL
      GROUP BY roster.id
      ORDER BY roster.fixed_order NULLS LAST, roster.display_name, roster.id`,
    [departmentId],
  );
  if (!members.length) {
    throw new WorshipDataError(
      "empty_roster",
      "Add roster members before auto assigning.",
      409,
    );
  }
  const memberUserIds = members
    .filter((member) => member.user_id)
    .map((member) => String(member.user_id));
  // Read one at a time — see the concurrency note in src/lib/db/connection.ts.
  const unavailability = await db.all<Row>(
    `SELECT unavailable.roster_entry_id, service.id AS service_id,
            service.service_date
       FROM worship_unavailability unavailable
       JOIN worship_services service
         ON ${worshipUnavailabilityOverlapsServiceSql()}
      WHERE unavailable.department_id = ?
        AND unavailable.revoked_at IS NULL
        AND service.id = ANY(?::TEXT[])`,
    [departmentId, serviceIds],
  );
  const crossDepartmentAssignments = memberUserIds.length
    ? await db.all<Row>(
        `SELECT roster.user_id, assignment.service_id,
                service.service_date
           FROM worship_assignments assignment
           JOIN worship_roster_entries roster
             ON roster.id = assignment.roster_entry_id
           JOIN worship_duty_roles role
             ON role.id = assignment.duty_role_id
           JOIN worship_services service
             ON service.id = assignment.service_id
          WHERE assignment.service_id = ANY(?::TEXT[])
            AND assignment.state NOT IN ('replaced', 'cancelled')
            AND role.department_id <> ?
            AND roster.user_id = ANY(?::TEXT[])`,
        [serviceIds, departmentId, memberUserIds],
      )
    : ([] as Row[]);
  const accommodationRows = await db.all<Row>(
    `SELECT accommodation.*
       FROM worship_accommodations accommodation
      WHERE accommodation.archived_at IS NULL
        AND (
          accommodation.roster_entry_id = ANY(?::TEXT[])
          OR (
            cardinality(?::TEXT[]) > 0
            AND accommodation.subject_user_id = ANY(?::TEXT[])
            AND (
              accommodation.department_id IS NULL
              OR accommodation.department_id = ?
            )
          )
        )`,
    [
      members.map((member) => String(member.id)),
      memberUserIds,
      memberUserIds,
      departmentId,
    ],
  );
  const memberIdsByUserId = new Map<string, string[]>();
  for (const member of members) {
    if (!member.user_id) continue;
    const userId = String(member.user_id);
    memberIdsByUserId.set(userId, [
      ...(memberIdsByUserId.get(userId) ?? []),
      String(member.id),
    ]);
  }
  const blockedRolesByMemberId = new Map<string, Set<string>>();
  for (const row of accommodationRows) {
    const payload = decryptWorshipPayload(
      {
        ciphertext: Buffer.from(row.encrypted_payload as Uint8Array),
        iv: Buffer.from(row.encryption_iv as Uint8Array),
        authTag: Buffer.from(row.encryption_auth_tag as Uint8Array),
        keyVersion: Number(row.encryption_key_version),
      },
      `accommodation:${String(row.id)}:v${Number(row.version)}`,
    );
    const targetMemberIds = row.roster_entry_id
      ? [String(row.roster_entry_id)]
      : memberIdsByUserId.get(String(row.subject_user_id)) ?? [];
    for (const memberId of targetMemberIds) {
      const blocked = blockedRolesByMemberId.get(memberId) ?? new Set<string>();
      for (const limitation of payload.limitations ?? []) {
        const match = /^role:([^:]+):blocked$/.exec(limitation);
        if (match) blocked.add(match[1]);
      }
      blockedRolesByMemberId.set(memberId, blocked);
    }
  }
  const compatible = await db.all<Row>(
    `SELECT pair.first_role_id, pair.second_role_id
       FROM worship_compatible_role_pairs pair
       JOIN worship_duty_roles first_role ON first_role.id = pair.first_role_id
      WHERE first_role.department_id = ?`,
    [departmentId],
  );
  const fixedRosterByRole = Object.fromEntries(
    roles.map((role) => [
      String(role.id),
      members.map((member) => String(member.id)),
    ]),
  );
  const engineDraft = createWorshipAssignmentDraft({
    services: services.map((service) => ({
      id: String(service.id),
      date: dateOnly(service.service_date),
      startTime: String(service.local_start_time).slice(0, 8),
      requiredRoles: roles.flatMap((role) =>
        (openPositionsByServiceRole.get(`${String(service.id)}|${String(role.id)}`) ?? [])
          .map(() => ({
            id: String(role.id),
            label: String(role.name),
          })),
      ),
    })),
    members: members.map((member) => ({
      id: String(member.id),
      userId: member.user_id ? String(member.user_id) : null,
      displayName: String(member.display_name),
      active: truthy(member.active),
      totalAssignmentCount: Number(member.total_assignments ?? 0),
      lastAssignedDate: member.last_assigned_date
        ? dateOnly(member.last_assigned_date)
        : null,
      blockedRoleIds: [
        ...(blockedRolesByMemberId.get(String(member.id)) ?? new Set<string>()),
      ],
    })),
    mode,
    existingAssignments: occupiedAssignments.map((assignment) => ({
      serviceId: String(assignment.service_id),
      roleId: String(assignment.duty_role_id),
      memberId: String(assignment.roster_entry_id),
    })),
    fixedRosterByRole,
    seed,
    unavailability: [
      ...unavailability.map((row) => ({
        memberId: String(row.roster_entry_id),
        serviceId: String(row.service_id),
        date: dateOnly(row.service_date),
      })),
      ...crossDepartmentAssignments.flatMap((row) =>
        (memberIdsByUserId.get(String(row.user_id)) ?? []).map((memberId) => ({
          memberId,
          serviceId: String(row.service_id),
          date: dateOnly(row.service_date),
        })),
      ),
    ],
    compatibleRolePairs: compatible.map((row) => ({
      firstRoleId: String(row.first_role_id),
      secondRoleId: String(row.second_role_id),
    })),
    rosterConfirmation: {
      departmentId,
      currentRevision: confirmation.revision,
      confirmedRevision: confirmation.revision,
      confirmedAt: confirmation.confirmedAt,
      isCurrent: true,
    },
    snapshotRevision: `roster:${confirmation.revision}`,
    generatedAt: new Date().toISOString(),
  });
  return {
    assignments: engineDraft.assignments.map((assignment) => {
      const key = `${assignment.serviceId}|${assignment.roleId}`;
      const position = openPositionsByServiceRole.get(key)?.shift();
      if (!position) {
        throw new WorshipDataError(
          "assignment_conflict",
          "An open duty changed while the automatic draft was being prepared.",
          409,
        );
      }
      return {
        serviceId: assignment.serviceId,
        dutyRoleId: assignment.roleId,
        rosterEntryId: assignment.memberId,
        position,
        source: assignment.source,
        availabilityOverrideConfirmationId: null,
        doubleDutyOverrideReason: assignment.doubleDutyReason?.trim() || null,
        replacesAssignmentId: null,
      };
    }),
    audit: engineDraft.audit,
  };
}

export async function saveWorshipAssignmentDraft(
  actor: PartnerActor,
  input: Record<string, unknown>,
  db: PartnerSql = getPartnerDb(),
) {
  const departmentId = id(input.departmentId, "department");
  await requireCoordinator(actor, departmentId, db);
  const confirmation = await confirmedRoster(db, actor.user.id, departmentId);
  const mode = (input.mode ?? "manual") as WorshipAssignmentMode;
  if (!ASSIGNMENT_MODES.has(mode)) {
    throw new WorshipDataError(
      "invalid_request",
      "Choose a supported assignment mode.",
    );
  }
  let assignments: AssignmentDraftInput[];
  let engineAudit: unknown = null;
  if (mode === "manual") {
    if (!Array.isArray(input.assignments) || input.assignments.length > 500) {
      throw new WorshipDataError(
        "invalid_request",
        "Provide no more than 500 assignments.",
      );
    }
    assignments = input.assignments.map(manualAssignmentInput);
  } else {
    if (!Array.isArray(input.serviceIds) || input.serviceIds.length > 160) {
      throw new WorshipDataError(
        "invalid_request",
        "Choose no more than 160 services.",
      );
    }
    const serviceIds = [...new Set(input.serviceIds.map((value) => id(value, "service")))];
    const seed =
      mode === "auto_cast_lots"
        ? text(input.seed, "Cast Lots seed", 1, 200)
        : undefined;
    const generated = await autoAssignmentInputs(
      db,
      departmentId,
      mode,
      serviceIds,
      seed,
      confirmation,
    );
    assignments = generated.assignments;
    engineAudit = generated.audit;
  }
  if (!assignments.length) {
    throw new WorshipDataError(
      "empty_assignment_draft",
      "The draft did not contain any assignments.",
    );
  }
  const serviceIds = [...new Set(assignments.map((row) => row.serviceId))];
  const roleIds = [...new Set(assignments.map((row) => row.dutyRoleId))];
  const rosterIds = [...new Set(assignments.map((row) => row.rosterEntryId))];
  // Read one at a time — see the concurrency note in src/lib/db/connection.ts.
  const roles = await db.all<Row>(
    `SELECT id FROM worship_duty_roles
      WHERE id = ANY(?::TEXT[]) AND department_id = ? AND archived_at IS NULL`,
    [roleIds, departmentId],
  );
  const roster = await db.all<Row>(
    `SELECT id FROM worship_roster_entries
      WHERE id = ANY(?::TEXT[]) AND department_id = ?
        AND active = TRUE AND archived_at IS NULL`,
    [rosterIds, departmentId],
  );
  const services = await db.all<Row>(
    `SELECT id FROM worship_services
      WHERE id = ANY(?::TEXT[]) AND state <> 'cancelled'`,
    [serviceIds],
  );
  if (
    roles.length !== roleIds.length ||
    roster.length !== rosterIds.length ||
    services.length !== serviceIds.length
  ) {
    throw new WorshipDataError(
      "assignment_scope_mismatch",
      "Every assignment must use an active role and roster member in this department.",
      403,
    );
  }
  const sourceRunId = mode === "manual" ? null : newId("wrun");
  return db.transaction(async (tx) => {
    await lockDepartmentScheduling(tx, departmentId);
    await activeDepartment(tx, departmentId, true);
    await confirmedRoster(tx, actor.user.id, departmentId);
    await validateManualAssignmentConstraints(
      tx,
      departmentId,
      assignments,
    );
    const now = new Date().toISOString();
    const savedIds: string[] = [];
    for (const assignment of assignments) {
      let existing: Row | undefined;
      if (assignment.replacesAssignmentId) {
        const original = await tx.get<Row>(
          `SELECT assignment.id, assignment.service_id,
                  assignment.duty_role_id, assignment.position,
                  assignment.state, role.department_id
             FROM worship_assignments assignment
             JOIN worship_duty_roles role ON role.id = assignment.duty_role_id
            WHERE assignment.id = ? FOR UPDATE`,
          [assignment.replacesAssignmentId],
        );
        if (
          !original ||
          String(original.state) !== "change_requested" ||
          String(original.department_id) !== departmentId ||
          String(original.service_id) !== assignment.serviceId ||
          String(original.duty_role_id) !== assignment.dutyRoleId ||
          Number(original.position) !== assignment.position
        ) {
          throw new WorshipDataError(
            "invalid_replacement",
            "The replacement must match the requested service, role, and position.",
            409,
          );
        }
        const pendingRequest = await tx.get<Row>(
          `SELECT id FROM worship_change_requests
            WHERE assignment_id = ? AND state = 'pending'`,
          [assignment.replacesAssignmentId],
        );
        if (!pendingRequest) {
          throw new WorshipDataError(
            "invalid_replacement",
            "The original assignment has no pending change request.",
            409,
          );
        }
        const savedReplacement = await tx.get<Row>(
          `SELECT id, state FROM worship_assignments
            WHERE service_id = ? AND duty_role_id = ? AND position = ?
              AND state = 'draft'
            FOR UPDATE`,
          [
            assignment.serviceId,
            assignment.dutyRoleId,
            assignment.position,
          ],
        );
        existing = savedReplacement;
      } else {
        existing = await tx.get<Row>(
          `SELECT assignment.id, assignment.state, assignment.roster_entry_id
             FROM worship_assignments assignment
             JOIN worship_duty_roles role ON role.id = assignment.duty_role_id
            WHERE assignment.service_id = ?
              AND assignment.duty_role_id = ?
              AND assignment.position = ?
              AND assignment.state NOT IN ('replaced', 'cancelled', 'change_requested')
              AND role.department_id = ?
            FOR UPDATE`,
          [
            assignment.serviceId,
            assignment.dutyRoleId,
            assignment.position,
            departmentId,
          ],
        );
      }
      if (mode !== "manual" && existing) {
        throw new WorshipDataError(
          "assignment_conflict",
          "A selected duty was filled while the automatic draft was being prepared. Review the service checklist and try again.",
          409,
        );
      }
      const publishedAssignmentId =
        existing && String(existing.state) === "published"
          ? String(existing.id)
          : null;
      const assignmentId =
        publishedAssignmentId || !existing
          ? newId("wasn")
          : String(existing.id);
      savedIds.push(assignmentId);
      if (publishedAssignmentId) {
        await tx.run(
          `UPDATE worship_assignments
              SET state = 'change_requested', updated_by_user_id = ?,
                  updated_at = ?
            WHERE id = ?`,
          [actor.user.id, now, publishedAssignmentId],
        );
      }
      if (existing && !publishedAssignmentId) {
        await tx.run(
          `UPDATE worship_assignments
              SET roster_entry_id = ?, state = 'draft', source = ?,
                  source_run_id = ?, publish_batch_id = NULL,
                  availability_override_confirmation_id = ?,
                  double_duty_override_reason = ?, acknowledged_at = NULL,
                  acknowledged_by_user_id = NULL, updated_by_user_id = ?,
                  updated_at = ?
            WHERE id = ?`,
          [
            assignment.rosterEntryId,
            assignment.source,
            sourceRunId,
            assignment.availabilityOverrideConfirmationId,
            assignment.doubleDutyOverrideReason,
            actor.user.id,
            now,
            assignmentId,
          ],
        );
      } else {
        await tx.run(
          `INSERT INTO worship_assignments
            (id, service_id, duty_role_id, roster_entry_id, position, state,
             source, source_run_id, availability_override_confirmed_at,
             availability_override_confirmed_by_user_id,
             availability_override_confirmation_id,
             double_duty_override_reason, created_by_user_id,
             updated_by_user_id, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, 'draft', ?, ?, NULL, NULL, ?, ?, ?, ?, ?, ?)`,
          [
            assignmentId,
            assignment.serviceId,
            assignment.dutyRoleId,
            assignment.rosterEntryId,
            assignment.position,
            assignment.source,
            sourceRunId,
            assignment.availabilityOverrideConfirmationId,
            assignment.doubleDutyOverrideReason,
            actor.user.id,
            actor.user.id,
            now,
            now,
          ],
        );
      }
      if (publishedAssignmentId) {
        await tx.run(
          `UPDATE worship_assignments
              SET replaced_by_assignment_id = ?, updated_by_user_id = ?,
                  updated_at = ?
            WHERE id = ?`,
          [assignmentId, actor.user.id, now, publishedAssignmentId],
        );
      }
      if (assignment.replacesAssignmentId) {
        await tx.run(
          `UPDATE worship_assignments
              SET replaced_by_assignment_id = ?, updated_by_user_id = ?,
                  updated_at = ?
            WHERE id = ? AND state = 'change_requested'`,
          [
            assignmentId,
            actor.user.id,
            now,
            assignment.replacesAssignmentId,
          ],
        );
      }
    }
    await tx.run(
      `UPDATE worship_services
          SET state = CASE WHEN state = 'published' THEN 'changed' ELSE state END,
              version = version + 1, updated_at = ?
        WHERE id = ANY(?::TEXT[])`,
      [now, serviceIds],
    );
    await audit(tx, {
      actorUserId: actor.user.id,
      departmentId,
      action: mode === "manual" ? "assignment_draft_saved" : "auto_assignment_draft_saved",
      resourceType: "assignment_draft",
      resourceId: sourceRunId,
      after: {
        mode,
        assignmentIds: savedIds,
        rosterRevision: confirmation.revision,
        engineAudit,
      },
    });
    return {
      mode,
      sourceRunId,
      assignmentIds: savedIds,
      state: "draft",
      published: false,
      rosterRevision: confirmation.revision,
      reviewRequired: mode !== "manual",
      engineAudit,
    };
  });
}

export async function cancelWorshipAssignment(
  actor: PartnerActor,
  assignmentId: string,
  db: PartnerSql = getPartnerDb(),
) {
  id(assignmentId, "assignment");
  return db.transaction(async (tx) => {
    const assignment = await tx.get<Row>(
      `SELECT assignment.*, role.department_id, role.is_presider
         FROM worship_assignments assignment
         JOIN worship_duty_roles role ON role.id = assignment.duty_role_id
        WHERE assignment.id = ? FOR UPDATE`,
      [assignmentId],
    );
    if (
      !assignment ||
      ["cancelled", "replaced", "change_requested"].includes(
        String(assignment.state),
      )
    ) {
      throw new WorshipDataError(
        "assignment_not_found",
        "The editable assignment was not found.",
        404,
      );
    }
    const departmentId = String(assignment.department_id);
    await requireCoordinator(actor, departmentId, tx);
    await lockDepartmentScheduling(tx, departmentId);
    if (Boolean(assignment.is_presider)) {
      const songPlan = await tx.get<Row>(
        "SELECT id FROM worship_song_plans WHERE presider_assignment_id = ?",
        [assignmentId],
      );
      if (songPlan) {
        throw new WorshipDataError(
          "presider_replacement_required",
          "This Presider owns the song plan. Save the replacement through the change workflow so the plan stays connected.",
          409,
        );
      }
    }
    const now = new Date().toISOString();
    let cancellationId = assignmentId;
    if (String(assignment.state) === "published") {
      cancellationId = newId("wasn");
      await tx.run(
        `INSERT INTO worship_assignments
          (id, service_id, duty_role_id, roster_entry_id, position, state,
           source, source_run_id, publish_batch_id,
           availability_override_confirmation_id,
           availability_override_confirmed_at,
           availability_override_confirmed_by_user_id,
           double_duty_override_reason, created_by_user_id,
           updated_by_user_id, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, 'cancelled', ?, ?, NULL, NULL, NULL, NULL,
                 ?, ?, ?, ?, ?)`,
        [
          cancellationId,
          assignment.service_id,
          assignment.duty_role_id,
          assignment.roster_entry_id,
          assignment.position,
          assignment.source,
          assignment.source_run_id,
          assignment.double_duty_override_reason,
          actor.user.id,
          actor.user.id,
          now,
          now,
        ],
      );
      await tx.run(
        `UPDATE worship_assignments
            SET state = 'change_requested', replaced_by_assignment_id = ?,
                updated_by_user_id = ?, updated_at = ?
          WHERE id = ?`,
        [cancellationId, actor.user.id, now, assignmentId],
      );
    } else {
      await tx.run(
        `UPDATE worship_assignments
            SET state = 'cancelled', publish_batch_id = NULL,
                updated_by_user_id = ?, updated_at = ?
          WHERE id = ?`,
        [actor.user.id, now, assignmentId],
      );
    }
    await tx.run(
      `UPDATE worship_services
          SET state = CASE WHEN state = 'published' THEN 'changed' ELSE state END,
              version = version + 1, updated_at = ?
        WHERE id = ?`,
      [now, assignment.service_id],
    );
    await audit(tx, {
      actorUserId: actor.user.id,
      departmentId,
      action: "assignment_cancelled",
      resourceType: "assignment",
      resourceId: assignmentId,
      before: {
        state: assignment.state,
        rosterEntryId: assignment.roster_entry_id,
      },
      after: {
        state: "cancelled",
        cancellationId,
        requiresRepublish: true,
      },
    });
    return {
      id: cancellationId,
      state: "cancelled",
      requiresRepublish: true,
    };
  });
}

async function ownActiveWorshipAssignment(
  tx: PartnerSql,
  actor: PartnerActor,
  assignmentId: string,
): Promise<Row> {
  const assignment = await tx.get<Row>(
    `SELECT assignment.*, roster.user_id, role.department_id
       FROM worship_assignments assignment
       JOIN worship_roster_entries roster ON roster.id = assignment.roster_entry_id
       JOIN worship_duty_roles role ON role.id = assignment.duty_role_id
      WHERE assignment.id = ? FOR UPDATE`,
    [assignmentId],
  );
  if (
    !assignment ||
    !["published", "change_requested"].includes(String(assignment.state))
  ) {
    throw new WorshipDataError(
      "assignment_not_found",
      "The active published assignment was not found.",
      404,
    );
  }
  if (String(assignment.user_id ?? "") !== actor.user.id) {
    throw new WorshipDataError(
      "forbidden",
      "Only the assigned member can respond to this duty.",
      403,
    );
  }
  return assignment;
}

export async function markWorshipAssignmentSeen(
  actor: PartnerActor,
  assignmentId: string,
  db: PartnerSql = getPartnerDb(),
) {
  id(assignmentId, "assignment");
  return db.transaction(async (tx) => {
    const assignment = await ownActiveWorshipAssignment(
      tx,
      actor,
      assignmentId,
    );
    const assignmentVersion = Number(assignment.assignment_version ?? 1);
    if (
      assignment.seen_at &&
      Number(assignment.seen_version) === assignmentVersion
    ) {
      return {
        id: assignmentId,
        seenAt: iso(assignment.seen_at),
        assignmentVersion,
      };
    }
    const now = new Date().toISOString();
    await tx.run(
      `UPDATE worship_assignments
          SET seen_at = ?, seen_by_user_id = ?, seen_version = ?, updated_at = ?
        WHERE id = ?`,
      [now, actor.user.id, assignmentVersion, now, assignmentId],
    );
    await audit(tx, {
      actorUserId: actor.user.id,
      departmentId: String(assignment.department_id),
      action: "assignment_seen",
      resourceType: "assignment",
      resourceId: assignmentId,
      after: { seenAt: now, assignmentVersion },
    });
    return { id: assignmentId, seenAt: now, assignmentVersion };
  });
}

export async function confirmWorshipAssignment(
  actor: PartnerActor,
  assignmentId: string,
  db: PartnerSql = getPartnerDb(),
) {
  id(assignmentId, "assignment");
  return db.transaction(async (tx) => {
    const assignment = await ownActiveWorshipAssignment(
      tx,
      actor,
      assignmentId,
    );
    const assignmentVersion = Number(assignment.assignment_version ?? 1);
    const now = new Date().toISOString();
    await tx.run(
      `UPDATE worship_assignments
          SET seen_at = COALESCE(seen_at, ?),
              seen_by_user_id = COALESCE(seen_by_user_id, ?),
              seen_version = ?, confirmed_at = ?, confirmed_by_user_id = ?,
              confirmed_version = ?, acknowledged_at = ?,
              acknowledged_by_user_id = ?, updated_at = ?
        WHERE id = ?`,
      [
        now,
        actor.user.id,
        assignmentVersion,
        now,
        actor.user.id,
        assignmentVersion,
        now,
        actor.user.id,
        now,
        assignmentId,
      ],
    );
    await audit(tx, {
      actorUserId: actor.user.id,
      departmentId: String(assignment.department_id),
      action: "assignment_confirmed",
      resourceType: "assignment",
      resourceId: assignmentId,
      after: { confirmedAt: now, assignmentVersion },
    });
    await incrementWorshipUsage(tx, "confirmations");
    return {
      id: assignmentId,
      confirmedAt: now,
      acknowledgedAt: now,
      assignmentVersion,
    };
  });
}

/** Compatibility for the current UI while it transitions to Can serve. */
export function acknowledgeWorshipAssignment(
  actor: PartnerActor,
  assignmentId: string,
  db: PartnerSql = getPartnerDb(),
) {
  return confirmWorshipAssignment(actor, assignmentId, db);
}
