import { createHash } from "node:crypto";
import { newId } from "@/lib/partner/crypto";
import { getPartnerDb, type PartnerSql } from "@/lib/partner/db";
import type { PartnerActor } from "@/lib/partner/types";
import { createWorshipAssignmentDraft, type WorshipAssignmentMode } from "../assignment-engine";
import { decryptWorshipPayload } from "../crypto";
import { WorshipGoogleSheetsGateway } from "../google-sheets";
import { validateWorshipSheetOwnedPatch, type WorshipSheetCellPatch } from "../sheet-contract";
import {
  applyDepartmentOwnedWorshipSheetPatch,
  readCanonicalWorshipSheet,
  WorshipSheetSyncError,
  type CanonicalWorshipSheetSnapshot,
} from "../sheet-sync";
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
  defaultGateway,
  worshipUnavailabilityOverlapsServiceSql,
  scheduleSheetTitle,
} from "./shared";

const ASSIGNMENT_MODES = new Set<WorshipAssignmentMode>([
  "manual",
  "auto_balanced",
  "auto_fixed",
  "auto_cast_lots",
]);

async function confirmedRoster(
  db: PartnerSql,
  actorUserId: string,
  departmentId: string,
): Promise<{ revision: number; confirmedAt: string }> {
  const row = await db.get<Row>(
    `SELECT department.roster_revision, confirmation.confirmed_at
       FROM worship_departments department
       JOIN worship_roster_confirmations confirmation
         ON confirmation.department_id = department.id
        AND confirmation.coordinator_user_id = ?
        AND confirmation.roster_revision = department.roster_revision
      WHERE department.id = ? AND department.archived_at IS NULL`,
    [actorUserId, departmentId],
  );
  if (!row) {
    throw new WorshipDataError(
      "roster_confirmation_required",
      "Confirm the current roster before assigning anyone.",
      409,
    );
  }
  return {
    revision: Number(row.roster_revision),
    confirmedAt: iso(row.confirmed_at),
  };
}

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

async function publishManifest(
  db: PartnerSql,
  departmentId: string,
  snapshot: CanonicalWorshipSheetSnapshot,
) {
  const pending = await db.all<Row>(
    `SELECT assignment.id, assignment.service_id, assignment.state
       FROM worship_assignments assignment
       JOIN worship_duty_roles role ON role.id = assignment.duty_role_id
      WHERE role.department_id = ?
        AND (
          assignment.state = 'draft'
          OR (
            assignment.state = 'cancelled'
            AND assignment.publish_batch_id IS NULL
          )
        )
      ORDER BY assignment.updated_at, assignment.id`,
    [departmentId],
  );
  if (!pending.length) {
    throw new WorshipDataError(
      "nothing_to_publish",
      "There are no unpublished assignments in this department.",
      409,
    );
  }
  const unresolved = await db.get<Row>(
    `SELECT change_request.id
       FROM worship_change_requests change_request
       JOIN worship_assignments assignment
         ON assignment.id = change_request.assignment_id
       JOIN worship_duty_roles role ON role.id = assignment.duty_role_id
      WHERE role.department_id = ?
        AND change_request.state = 'pending'
      LIMIT 1`,
    [departmentId],
  );
  if (unresolved) {
    throw new WorshipDataError(
      "pending_change_request",
      "Save and approve or decline pending duty changes before publishing.",
      409,
    );
  }
  const serviceIds = [
    ...new Set(pending.map((assignment) => String(assignment.service_id))),
  ];
  const roles = await db.all<Row>(
    `SELECT id, sheet_column_key, positions_per_service
       FROM worship_duty_roles
      WHERE department_id = ? AND archived_at IS NULL
      ORDER BY sort_order, name, id`,
    [departmentId],
  );
  const services = await db.all<Row>(
    `SELECT id, sheet_row_key, service_date, name, local_start_time
       FROM worship_services
      WHERE id = ANY(?::TEXT[])`,
    [serviceIds],
  );
  const assignments = await db.all<Row>(
    `SELECT assignment.id, assignment.service_id, assignment.duty_role_id,
            assignment.roster_entry_id, assignment.position,
            assignment.state, roster.id AS roster_entry_id,
            roster.display_name, roster.user_id
       FROM worship_assignments assignment
       JOIN worship_duty_roles role ON role.id = assignment.duty_role_id
       JOIN worship_roster_entries roster ON roster.id = assignment.roster_entry_id
      WHERE role.department_id = ?
        AND assignment.service_id = ANY(?::TEXT[])
        AND (
          assignment.state IN ('draft', 'published', 'change_requested')
          OR (
            assignment.state = 'cancelled'
            AND assignment.publish_batch_id IS NULL
          )
        )
        AND NOT (
          assignment.state = 'change_requested'
          AND assignment.replaced_by_assignment_id IS NOT NULL
        )
      ORDER BY assignment.service_id, role.sort_order, assignment.position`,
    [departmentId, serviceIds],
  );
  const grouped = new Map<
    string,
    { rowKey: string; columnKey: string; names: string[]; assignmentIds: string[] }
  >();
  const serviceById = new Map(
    services.map((service) => [String(service.id), service]),
  );
  for (const serviceId of serviceIds) {
    const service = serviceById.get(serviceId);
    const rowKey = service?.sheet_row_key
      ? String(service.sheet_row_key)
      : "";
    if (!rowKey || !snapshot.rowNumberByKey.has(rowKey)) {
      throw new WorshipDataError(
        "sheet_service_missing",
        "A service draft is not yet linked to a row in the master Sheet.",
        409,
      );
    }
    for (const role of roles) {
      const dutyRoleId = String(role.id);
      const columnKey = String(role.sheet_column_key);
      const matching = assignments.filter(
        (assignment) =>
          String(assignment.service_id) === serviceId &&
          String(assignment.duty_role_id) === dutyRoleId &&
          String(assignment.state) !== "cancelled",
      );
      grouped.set(`${rowKey}|${columnKey}`, {
        rowKey,
        columnKey,
        names: matching.map((assignment) => String(assignment.display_name)),
        assignmentIds: matching.map((assignment) => String(assignment.id)),
      });
    }
  }
  const changes: WorshipSheetCellPatch[] = [...grouped.values()].map((entry) => ({
    rowKey: entry.rowKey,
    columnKey: entry.columnKey,
    value: entry.names.join(" / "),
  }));
  const activeAssignments = assignments.filter(
    (assignment) => String(assignment.state) !== "cancelled",
  );
  const requiredSlotCount = roles.reduce(
    (total, role) => total + Number(role.positions_per_service ?? 1),
    0,
  );
  const gapCount = serviceIds.reduce((total, serviceId) =>
    total + Math.max(
      0,
      requiredSlotCount - activeAssignments.filter(
        (assignment) => String(assignment.service_id) === serviceId,
      ).length,
    ), 0);
  const unlinkedAssignees = [...new Map(
    activeAssignments
      .filter((assignment) => !assignment.user_id)
      .map((assignment) => [String(assignment.roster_entry_id), {
        rosterEntryId: String(assignment.roster_entry_id),
        displayName: String(assignment.display_name),
      }]),
  ).values()];
  const unlinkedCount = unlinkedAssignees.length;
  return {
    assignments,
    expectedAssignmentFacts: assignments.map((assignment) => ({
      id: String(assignment.id),
      serviceId: String(assignment.service_id),
      dutyRoleId: String(assignment.duty_role_id),
      rosterEntryId: String(assignment.roster_entry_id),
      position: Number(assignment.position),
      state: String(assignment.state),
    })),
    changes,
    previewFacts: [
      ...assignments.map((assignment) => ({
        id: String(assignment.id),
        serviceId: String(assignment.service_id),
        dutyRoleId: String(assignment.duty_role_id),
        rosterEntryId: String(assignment.roster_entry_id),
        position: Number(assignment.position),
        state: String(assignment.state),
      })),
      ...changes.map((change) => ({ ...change })),
    ],
    assignmentIds: pending.map((row) => String(row.id)),
    draftAssignmentIds: pending
      .filter((row) => String(row.state) === "draft")
      .map((row) => String(row.id)),
    cancelledAssignmentIds: pending
      .filter((row) => String(row.state) === "cancelled")
      .map((row) => String(row.id)),
    serviceIds,
    affectedServices: services
      .map((service) => ({
        id: String(service.id),
        serviceDate: dateOnly(service.service_date),
        name: String(service.name),
        localStartTime: String(service.local_start_time),
      }))
      .sort((left, right) => left.serviceDate.localeCompare(right.serviceDate)),
    gapCount,
    unlinkedCount,
    unlinkedAssignees,
  };
}

export async function previewWorshipPublish(
  actor: PartnerActor,
  departmentId: string,
  options: {
    db?: PartnerSql;
    gateway?: WorshipGoogleSheetsGateway;
  } = {},
) {
  const db = options.db ?? getPartnerDb();
  await requireCoordinator(actor, departmentId, db);
  await confirmedRoster(db, actor.user.id, departmentId);
  const snapshot = await readCanonicalWorshipSheet({
    gateway: options.gateway ?? defaultGateway(),
    scheduleSheetTitle: scheduleSheetTitle(),
  });
  const manifest = await publishManifest(db, departmentId, snapshot);
  const ownedColumnKeys = snapshot.roles
    .filter(
      (role) =>
        role.departmentId === departmentId && role.status === "active",
    )
    .map((role) => role.columnKey);
  const validation = validateWorshipSheetOwnedPatch({
    contract: snapshot.contract,
    currentRevision: snapshot.revision,
    ownedColumnKeys,
    knownRowKeys: [...snapshot.rowNumberByKey.keys()],
    patch: { baseRevision: snapshot.revision, changes: manifest.changes },
  });
  if (!validation.valid) {
    throw new WorshipDataError(
      "invalid_publish_patch",
      validation.errors[0]?.message ?? "The Sheet update is invalid.",
      409,
    );
  }
  return {
    departmentId,
    expectedRevision: snapshot.revision,
    assignmentCount: manifest.assignmentIds.length,
    serviceCount: manifest.serviceIds.length,
    affectedServices: manifest.affectedServices,
    gapCount: manifest.gapCount,
    unlinkedCount: manifest.unlinkedCount,
    unlinkedAssignees: manifest.unlinkedAssignees,
    warningsRequireAcknowledgement: manifest.gapCount > 0 || manifest.unlinkedCount > 0,
    changes: validation.normalizedChanges,
    previewToken: publishPreviewToken(
      departmentId,
      snapshot.revision,
      manifest.previewFacts,
    ),
  };
}

export async function publishWorshipDepartment(
  actor: PartnerActor,
  input: Record<string, unknown>,
  options: {
    db?: PartnerSql;
    gateway?: WorshipGoogleSheetsGateway;
  } = {},
) {
  const db = options.db ?? getPartnerDb();
  const departmentId = id(input.departmentId, "department");
  const expectedRevision = text(
    input.expectedRevision,
    "Expected Sheet revision",
    10,
    100,
  );
  const reviewedPreviewToken = text(
    input.previewToken,
    "Reviewed publish preview",
    20,
    200,
  );
  await requireCoordinator(actor, departmentId, db);
  await confirmedRoster(db, actor.user.id, departmentId);
  const gateway = options.gateway ?? defaultGateway();
  const snapshot = await readCanonicalWorshipSheet({
    gateway,
    scheduleSheetTitle: scheduleSheetTitle(),
  });
  if (snapshot.revision !== expectedRevision) {
    throw new WorshipDataError(
      "sheet_revision_conflict",
      "The Sheet changed. Refresh this draft before publishing.",
      409,
    );
  }
  const manifest = await publishManifest(db, departmentId, snapshot);
  if (
    (manifest.gapCount > 0 || manifest.unlinkedCount > 0) &&
    input.warningAcknowledged !== true
  ) {
    throw new WorshipDataError(
      "publish_warning_not_acknowledged",
      "Review and acknowledge the open duties and unlinked roster names before publishing.",
      409,
    );
  }
  const ownedColumnKeys = snapshot.roles
    .filter(
      (role) =>
        role.departmentId === departmentId && role.status === "active",
    )
    .map((role) => role.columnKey);
  const validation = validateWorshipSheetOwnedPatch({
    contract: snapshot.contract,
    currentRevision: snapshot.revision,
    ownedColumnKeys,
    knownRowKeys: [...snapshot.rowNumberByKey.keys()],
    patch: { baseRevision: expectedRevision, changes: manifest.changes },
  });
  if (!validation.valid) {
    throw new WorshipDataError(
      "invalid_publish_patch",
      validation.errors[0]?.message ?? "The Sheet update is invalid.",
      409,
    );
  }
  const currentPreviewToken = publishPreviewToken(
    departmentId,
    expectedRevision,
    manifest.previewFacts,
  );
  if (currentPreviewToken !== reviewedPreviewToken) {
    throw new WorshipDataError(
      "publish_preview_stale",
      "An assignment changed after review. Refresh the publish preview.",
      409,
    );
  }
  const batchId = newId("wpub");
  const requestedAt = new Date().toISOString();
  await db.transaction(async (tx) => {
    await confirmedRoster(tx, actor.user.id, departmentId);
    await tx.run(
      `INSERT INTO worship_publish_batches
        (id, department_id, state, expected_sheet_revision, write_manifest,
         requested_by_user_id, requested_at)
       VALUES (?, ?, 'writing', ?, ?::JSONB, ?, ?)`,
      [
        batchId,
        departmentId,
        expectedRevision,
        JSON.stringify({
          previewToken: reviewedPreviewToken,
          assignmentIds: manifest.assignmentIds,
          serviceIds: manifest.serviceIds,
          changes: validation.normalizedChanges,
        }),
        actor.user.id,
        requestedAt,
      ],
    );
  });
  let verifiedWrite:
    | Awaited<ReturnType<typeof applyDepartmentOwnedWorshipSheetPatch>>
    | undefined;
  try {
    const appliedWrite = await applyDepartmentOwnedWorshipSheetPatch({
      gateway,
      scheduleSheetTitle: scheduleSheetTitle(),
      departmentId,
      patch: {
        baseRevision: expectedRevision,
        changes: validation.normalizedChanges,
      },
    });
    verifiedWrite = appliedWrite;
    // Read back outside the transaction. This is a Google Sheets HTTP round
    // trip, and the verification transaction holds the process-wide database
    // lock for its whole body under a hard deadline — spending that budget
    // waiting on Google would recycle the shared client for every other request
    // on the instance.
    //
    // Be honest about what that costs. This snapshot can be up to a full
    // transaction deadline stale by the time the transaction below commits,
    // because `lockDepartmentScheduling` may wait out a concurrent publisher on
    // the same department, and nothing reconciles a verified batch's
    // `observed_sheet_revision` afterwards. The consequence is bounded rather
    // than eliminated: any Sheet writer that landed in that window had to
    // validate its own `baseRevision` against a Sheet state that already
    // included our applied write, or `sheet-sync` would have refused it as
    // `stale_revision`. So a stale read-back can record an outdated observed
    // revision on the batch, but it cannot let an unverified write pass as
    // verified.
    const finalSheetSnapshot = await readCanonicalWorshipSheet({
      gateway,
      scheduleSheetTitle: scheduleSheetTitle(),
    });
    const verifiedAt = new Date().toISOString();
    await db.transaction(async (tx) => {
      await lockDepartmentScheduling(tx, departmentId);
      await confirmedRoster(tx, actor.user.id, departmentId);
      const finalSheetMatches =
        finalSheetSnapshot.revision === appliedWrite.observedRevision &&
        validation.normalizedChanges.every((change) => {
          const observed = finalSheetSnapshot.rows.find(
            (row) => row.rowKey === change.rowKey,
          )?.values[change.columnKey];
          return String(observed ?? "") === String(change.value ?? "");
        });
      if (!finalSheetMatches) {
        throw new WorshipDataError(
          "sheet_revision_conflict",
          "The Sheet changed while publishing. Refresh before trying again.",
          409,
        );
      }
      const lockedAssignments = await tx.all<Row>(
        `SELECT assignment.id, assignment.service_id,
                assignment.duty_role_id, assignment.roster_entry_id,
                assignment.position, assignment.state
           FROM worship_assignments assignment
           JOIN worship_duty_roles role ON role.id = assignment.duty_role_id
          WHERE role.department_id = ?
            AND assignment.service_id = ANY(?::TEXT[])
            AND (
              assignment.state IN ('draft', 'published', 'change_requested')
              OR (
                assignment.state = 'cancelled'
                AND assignment.publish_batch_id IS NULL
              )
            )
            AND NOT (
              assignment.state = 'change_requested'
              AND assignment.replaced_by_assignment_id IS NOT NULL
            )
          ORDER BY assignment.id
          FOR UPDATE`,
        [departmentId, manifest.serviceIds],
      );
      const lockedFacts = lockedAssignments.map((assignment) => ({
        id: String(assignment.id),
        serviceId: String(assignment.service_id),
        dutyRoleId: String(assignment.duty_role_id),
        rosterEntryId: String(assignment.roster_entry_id),
        position: Number(assignment.position),
        state: String(assignment.state),
      })).sort((left, right) => left.id.localeCompare(right.id));
      const expectedFacts = [...manifest.expectedAssignmentFacts]
        .sort((left, right) => left.id.localeCompare(right.id));
      if (JSON.stringify(lockedFacts) !== JSON.stringify(expectedFacts)) {
        throw new WorshipDataError(
          "publish_manifest_conflict",
          "An assignment changed while publishing. Reconcile the Sheet before trying again.",
          409,
        );
      }
      const batch = await tx.get<Row>(
        `SELECT state FROM worship_publish_batches WHERE id = ? FOR UPDATE`,
        [batchId],
      );
      if (!batch || String(batch.state) !== "writing") {
        throw new WorshipDataError(
          "publish_batch_conflict",
          "This publish attempt is no longer active.",
          409,
        );
      }
      await tx.run(
        `UPDATE worship_publish_batches
            SET state = 'verified', observed_sheet_revision = ?,
                verified_by_user_id = ?, verified_at = ?,
                write_manifest = ?::JSONB
          WHERE id = ?`,
        [
          appliedWrite.observedRevision,
          actor.user.id,
          verifiedAt,
          JSON.stringify({
            assignmentCount: manifest.assignmentIds.length,
            serviceCount: manifest.serviceIds.length,
            changedCellCount: validation.normalizedChanges.length,
            previewToken: reviewedPreviewToken,
            expectedRevision,
            observedRevision: appliedWrite.observedRevision,
          }),
          batchId,
        ],
      );
      await tx.run(
        `UPDATE worship_assignments
            SET state = 'published', publish_batch_id = ?,
                updated_by_user_id = ?, updated_at = ?
          WHERE id = ANY(?::TEXT[]) AND state = 'draft'`,
        [batchId, actor.user.id, verifiedAt, manifest.draftAssignmentIds],
      );
      const replacementTargets = [
        ...manifest.draftAssignmentIds,
        ...manifest.cancelledAssignmentIds,
      ];
      await tx.run(
        `UPDATE worship_assignments original
            SET state = 'replaced', publish_batch_id = ?,
                updated_by_user_id = ?, updated_at = ?
          WHERE original.state = 'change_requested'
            AND original.replaced_by_assignment_id = ANY(?::TEXT[])`,
        [batchId, actor.user.id, verifiedAt, replacementTargets],
      );
      await tx.run(
        `UPDATE worship_song_plans plan
            SET presider_assignment_id = original.replaced_by_assignment_id,
                version = version + 1, updated_at = ?
           FROM worship_assignments original
          WHERE plan.presider_assignment_id = original.id
            AND original.state = 'replaced'
            AND original.replaced_by_assignment_id = ANY(?::TEXT[])`,
        [verifiedAt, manifest.draftAssignmentIds],
      );
      await tx.run(
        `INSERT INTO worship_notifications
          (id, recipient_user_id, notification_type, service_id,
           assignment_id, actor_user_id, dedupe_key, push_state,
           push_not_before, created_at)
         SELECT
           'wntf_' || md5(assignment.id || ':' || ?),
           roster.user_id,
           'assignment_published',
           assignment.service_id,
           assignment.id,
           ?,
           'assignment-published:' || assignment.id || ':' || ?,
           'queued',
           ?,
           ?
         FROM worship_assignments assignment
         JOIN worship_roster_entries roster
           ON roster.id = assignment.roster_entry_id
        WHERE assignment.id = ANY(?::TEXT[])
          AND roster.user_id IS NOT NULL
        ON CONFLICT (recipient_user_id, dedupe_key) DO NOTHING`,
        [
          batchId,
          actor.user.id,
          batchId,
          verifiedAt,
          verifiedAt,
          manifest.draftAssignmentIds,
        ],
      );
      await tx.run(
        `INSERT INTO worship_notifications
          (id, recipient_user_id, notification_type, service_id,
           assignment_id, actor_user_id, dedupe_key, push_state,
           push_not_before, created_at)
         SELECT
           'wntf_' || md5(assignment.id || ':cancelled:' || ?),
           roster.user_id,
           'assignment_changed',
           assignment.service_id,
           assignment.id,
           ?,
           'assignment-cancelled:' || assignment.id || ':' || ?,
           'queued',
           ?,
           ?
         FROM worship_assignments assignment
         JOIN worship_roster_entries roster
           ON roster.id = assignment.roster_entry_id
        WHERE assignment.id = ANY(?::TEXT[])
          AND assignment.state = 'cancelled'
          AND roster.user_id IS NOT NULL
        ON CONFLICT (recipient_user_id, dedupe_key) DO NOTHING`,
        [
          batchId,
          actor.user.id,
          batchId,
          verifiedAt,
          verifiedAt,
          manifest.cancelledAssignmentIds,
        ],
      );
      await tx.run(
        `UPDATE worship_assignments
            SET publish_batch_id = ?, updated_by_user_id = ?, updated_at = ?
          WHERE id = ANY(?::TEXT[]) AND state = 'cancelled'`,
        [
          batchId,
          actor.user.id,
          verifiedAt,
          manifest.cancelledAssignmentIds,
        ],
      );
      await tx.run(
        `UPDATE worship_services
            SET state = 'published', sheet_revision = ?,
                published_at = ?, published_by_user_id = ?, updated_at = ?
          WHERE id = ANY(?::TEXT[])`,
        [
          appliedWrite.observedRevision,
          verifiedAt,
          actor.user.id,
          verifiedAt,
          manifest.serviceIds,
        ],
      );
      const resolvedRequests = manifest.draftAssignmentIds.length
        ? await tx.all<Row>(
            `UPDATE worship_change_requests request
                SET workflow_state = 'resolved', resolved_publish_batch_id = ?,
                    member_visible_reason = 'replacement_published',
                    reviewed_at = COALESCE(request.reviewed_at, ?)
              WHERE request.workflow_state = 'replacement_prepared'
                AND request.replacement_assignment_id = ANY(?::TEXT[])
              RETURNING request.id, request.assignment_id,
                        request.requested_by_user_id`,
            [batchId, verifiedAt, manifest.draftAssignmentIds],
          )
        : [];
      for (const request of resolvedRequests) {
        await tx.run(
          `INSERT INTO worship_notifications
            (id, recipient_user_id, notification_type, assignment_id,
             actor_user_id, dedupe_key, push_state, push_not_before, created_at)
           VALUES (?, ?, 'change_request_update', ?, ?, ?, 'queued', ?, ?)
           ON CONFLICT(recipient_user_id, dedupe_key) DO NOTHING`,
          [
            newId("wntf"),
            request.requested_by_user_id,
            request.assignment_id,
            actor.user.id,
            `change-request-resolved:${String(request.id)}:${batchId}`,
            verifiedAt,
            verifiedAt,
          ],
        );
      }
      await audit(tx, {
        actorUserId: actor.user.id,
        departmentId,
        action: "department_schedule_published",
        resourceType: "publish_batch",
        resourceId: batchId,
        after: {
          assignmentIds: manifest.assignmentIds,
          serviceIds: manifest.serviceIds,
          expectedRevision,
          observedRevision: appliedWrite.observedRevision,
          resolvedChangeRequestIds: resolvedRequests.map((request) => String(request.id)),
        },
      });
    });
    return {
      batchId,
      state: "verified",
      publishedAssignmentCount: manifest.assignmentIds.length,
      observedRevision: appliedWrite.observedRevision,
    };
  } catch (error) {
    let compensationVerified = false;
    if (verifiedWrite) {
      const reverseChanges = validation.normalizedChanges.map((change) => ({
        rowKey: change.rowKey,
        columnKey: change.columnKey,
        value:
          snapshot.rows.find((row) => row.rowKey === change.rowKey)?.values[
            change.columnKey
          ] ?? "",
      }));
      try {
        await applyDepartmentOwnedWorshipSheetPatch({
          gateway,
          scheduleSheetTitle: scheduleSheetTitle(),
          departmentId,
          patch: {
            baseRevision: verifiedWrite.observedRevision,
            changes: reverseChanges,
          },
        });
        compensationVerified = true;
      } catch {
        compensationVerified = false;
      }
    }
    const rollbackVerified =
      compensationVerified ||
      error instanceof WorshipSheetSyncError &&
      error.code === "write_failed_rolled_back";
    const stale =
      error instanceof WorshipSheetSyncError &&
      error.code === "stale_revision";
    await db.run(
      `UPDATE worship_publish_batches
          SET state = 'failed', error_code = ?, error_detail = ?
        WHERE id = ?`,
      [
        rollbackVerified
          ? verifiedWrite
            ? "post_write_failed_rolled_back"
            : "write_failed_rolled_back"
          : "write_failed_recovery_needed",
        error instanceof Error ? error.name.slice(0, 1000) : "UnknownError",
        batchId,
      ],
    );
    if (stale) {
      throw new WorshipDataError(
        "sheet_revision_conflict",
        "The Sheet changed. Refresh this draft before publishing.",
        409,
      );
    }
    throw new WorshipDataError(
      rollbackVerified
        ? "sheet_publish_failed"
        : "sheet_publish_recovery_needed",
      rollbackVerified
        ? "Publishing failed and the Sheet was restored. Refresh and try again."
        : "Publishing could not be verified. An administrator must compare the app and Sheet.",
      503,
    );
  }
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

export function publishPreviewToken(
  departmentId: string,
  expectedRevision: string,
  reviewedFacts: readonly unknown[],
): string {
  const canonicalFacts = reviewedFacts
    .map((fact) => JSON.stringify(fact))
    .sort();
  return createHash("sha256")
    .update(
      JSON.stringify({
        departmentId,
        expectedRevision,
        reviewedFacts: canonicalFacts,
      }),
    )
    .digest("base64url");
}
