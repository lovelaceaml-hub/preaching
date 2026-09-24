import { newId } from "@/lib/partner/crypto";
import { getPartnerDb, type PartnerSql } from "@/lib/partner/db";
import type { PartnerActor } from "@/lib/partner/types";
import { decryptWorshipPayload, encryptWorshipPayload } from "../crypto";
import { getWorshipCapabilities } from "../db";
import { lasVegasDate } from "../service-calendar";
import { WorshipDataError } from "../types";
import {
  type Row,
  lockDepartmentScheduling,
  text,
  optionalText,
  id,
  integer,
  iso,
  audit,
  requireCoordinator,
  worshipUnavailabilityOverlapsServiceSql,
} from "./shared";

function boundedIso(value: unknown, field: string): string {
  const parsed = new Date(String(value));
  if (Number.isNaN(parsed.getTime())) {
    throw new WorshipDataError("invalid_request", `${field} is invalid.`);
  }
  return parsed.toISOString();
}

export async function listWorshipUnavailability(
  actor: PartnerActor,
  departmentId: string,
  db: PartnerSql = getPartnerDb(),
) {
  id(departmentId, "department");
  const capabilities = await getWorshipCapabilities(actor.user.id, db);
  const canViewDepartment =
    capabilities.canManageOrganization ||
    capabilities.coordinatedDepartmentIds.includes(departmentId);
  if (
    !canViewDepartment &&
    !capabilities.departmentIds.includes(departmentId)
  ) {
    throw new WorshipDataError(
      "forbidden",
      "This department is outside your account.",
      403,
    );
  }
  const rows = await db.all<Row>(
    `SELECT unavailable.*, roster.display_name, roster.user_id
       FROM worship_unavailability unavailable
       JOIN worship_roster_entries roster
         ON roster.id = unavailable.roster_entry_id
      WHERE unavailable.department_id = ?
        AND unavailable.revoked_at IS NULL
        AND (? = TRUE OR roster.user_id = ?)
      ORDER BY unavailable.starts_at, unavailable.id
      LIMIT 500`,
    [departmentId, canViewDepartment, actor.user.id],
  );
  return rows.map((row) => {
    const payload = row.encrypted_payload
      ? decryptWorshipPayload(
          {
            ciphertext: Buffer.from(row.encrypted_payload as Uint8Array),
            iv: Buffer.from(row.encryption_iv as Uint8Array),
            authTag: Buffer.from(row.encryption_auth_tag as Uint8Array),
            keyVersion: Number(row.encryption_key_version),
          },
          `unavailability:${String(row.id)}`,
        )
      : {};
    return {
      id: String(row.id),
      rosterEntryId: String(row.roster_entry_id),
      memberDisplayName: String(row.display_name),
      startsAt: iso(row.starts_at),
      endsAt: iso(row.ends_at),
      allDay: Boolean(row.all_day),
      recurrence: String(row.recurrence ?? "none"),
      recurrenceEndsOn: row.recurrence_ends_on
        ? String(row.recurrence_ends_on).slice(0, 10)
        : null,
      source: String(row.source),
      note: typeof payload.note === "string" ? payload.note : null,
      createdAt: iso(row.created_at),
    };
  });
}

export async function revealWorshipSensitiveDetail(
  actor: PartnerActor,
  input: Record<string, unknown>,
  db: PartnerSql = getPartnerDb(),
) {
  const detailType = text(input.detailType, "Detail type", 2, 40);
  if (!["accommodation", "unavailability", "change_request"].includes(detailType)) {
    throw new WorshipDataError(
      "invalid_request",
      "This scheduling detail type cannot be revealed.",
      400,
    );
  }
  const detailId = id(input.detailId, "scheduling detail");
  const purpose = text(input.purpose, "Access purpose", 2, 200);

  return db.transaction(async (tx) => {
    let row: Row | undefined;
    let context = "";
    if (detailType === "accommodation") {
      row = await tx.get<Row>(
        `SELECT accommodation.*, COALESCE(
                  accommodation.department_id,
                  roster.department_id
                ) AS authorization_department_id
           FROM worship_accommodations accommodation
           LEFT JOIN worship_roster_entries roster
             ON roster.id = accommodation.roster_entry_id
          WHERE accommodation.id = ? AND accommodation.archived_at IS NULL
          FOR UPDATE OF accommodation`,
        [detailId],
      );
      if (row) {
        context = `accommodation:${detailId}:v${Number(row.version)}`;
      }
    } else if (detailType === "unavailability") {
      row = await tx.get<Row>(
        `SELECT unavailable.*,
                unavailable.department_id AS authorization_department_id
           FROM worship_unavailability unavailable
          WHERE unavailable.id = ? AND unavailable.revoked_at IS NULL
          FOR UPDATE`,
        [detailId],
      );
      context = `unavailability:${detailId}`;
    } else {
      row = await tx.get<Row>(
        `SELECT request.*,
                role.department_id AS authorization_department_id
           FROM worship_change_requests request
           JOIN worship_assignments assignment
             ON assignment.id = request.assignment_id
           JOIN worship_duty_roles role ON role.id = assignment.duty_role_id
          WHERE request.id = ?
          FOR UPDATE`,
        [detailId],
      );
      context = row?.private_note_payload
        ? `change-request-private:${detailId}`
        : `change-request:${detailId}`;
    }
    if (!row || !row.authorization_department_id) {
      throw new WorshipDataError(
        "sensitive_detail_not_found",
        "The scheduling detail was not found.",
        404,
      );
    }
    const departmentId = String(row.authorization_department_id);
    await requireCoordinator(actor, departmentId, tx);

    const usePrivateNote = detailType === "change_request" && row.private_note_payload;
    const payloadColumn = usePrivateNote ? "private_note_payload" : "encrypted_payload";
    const ivColumn = usePrivateNote ? "private_note_iv" : "encryption_iv";
    const authTagColumn = usePrivateNote
      ? "private_note_auth_tag"
      : "encryption_auth_tag";
    const keyVersionColumn = usePrivateNote
      ? "private_note_key_version"
      : "encryption_key_version";
    const encryptedPayload = row[payloadColumn];
    const payload = encryptedPayload
      ? decryptWorshipPayload(
          {
            ciphertext: Buffer.from(encryptedPayload as Uint8Array),
            iv: Buffer.from(row[ivColumn] as Uint8Array),
            authTag: Buffer.from(row[authTagColumn] as Uint8Array),
            keyVersion: Number(row[keyVersionColumn]),
          },
          context,
        )
      : {};
    const accessId = newId("wsda");
    await tx.run(
      `INSERT INTO worship_sensitive_detail_access
        (id, department_id, detail_type, detail_id, accessed_by_user_id,
         purpose, accessed_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [
        accessId,
        departmentId,
        detailType,
        detailId,
        actor.user.id,
        purpose,
        new Date().toISOString(),
      ],
    );
    return {
      detailType,
      detailId,
      payload,
      accessRecorded: true,
    };
  });
}

export async function createWorshipUnavailability(
  actor: PartnerActor,
  input: Record<string, unknown>,
  db: PartnerSql = getPartnerDb(),
) {
  const availabilitySetting = await db.get<Row>(
    `SELECT availability_enabled FROM worship_organization_settings WHERE id = 'organization'`,
  );
  if (availabilitySetting && !Boolean(availabilitySetting.availability_enabled)) {
    throw new WorshipDataError(
      "availability_disabled",
      "Worship availability is not enabled for the organization.",
      409,
    );
  }
  const departmentId = id(input.departmentId, "department");
  const rosterEntryId = id(input.rosterEntryId, "roster member");
  const startsAt = boundedIso(input.startsAt, "Start time");
  const endsAt = boundedIso(input.endsAt, "End time");
  const allDay = input.allDay === true;
  const recurrence = input.recurrence === "weekly" ? "weekly" : "none";
  const recurrenceEndsOn = recurrence === "weekly"
    ? String(input.recurrenceEndsOn ?? "").trim()
    : null;
  const recurrenceStartsOn = lasVegasDate(new Date(startsAt));
  const latestRecurrenceEnd = new Date(
    Date.parse(`${recurrenceStartsOn}T12:00:00Z`) + 366 * 86_400_000,
  ).toISOString().slice(0, 10);
  if (
    recurrence === "weekly" &&
    (!/^\d{4}-\d{2}-\d{2}$/.test(recurrenceEndsOn ?? "") ||
      Number.isNaN(Date.parse(`${recurrenceEndsOn}T12:00:00Z`)) ||
      (recurrenceEndsOn ?? "") < recurrenceStartsOn ||
      (recurrenceEndsOn ?? "") > latestRecurrenceEnd)
  ) {
    throw new WorshipDataError(
      "invalid_recurrence",
      "Weekly unavailability needs an end date within one year.",
      400,
    );
  }
  const duration = new Date(endsAt).getTime() - new Date(startsAt).getTime();
  if (duration <= 0 || duration > 366 * 24 * 60 * 60 * 1000) {
    throw new WorshipDataError(
      "invalid_request",
      "Unavailability must end after it starts and cover no more than one year.",
    );
  }
  const roster = await db.get<Row>(
    `SELECT id, department_id, user_id
       FROM worship_roster_entries
      WHERE id = ? AND department_id = ? AND active = TRUE
        AND archived_at IS NULL`,
    [rosterEntryId, departmentId],
  );
  if (!roster) {
    throw new WorshipDataError(
      "roster_member_not_found",
      "The active roster member was not found.",
      404,
    );
  }
  const isMember = String(roster.user_id ?? "") === actor.user.id;
  if (!isMember) await requireCoordinator(actor, departmentId, db);
  const note = optionalText(input.note, "Note", 500);
  const unavailableId = newId("wuna");
  const encrypted = note
    ? encryptWorshipPayload({ note }, `unavailability:${unavailableId}`)
    : null;
  const now = new Date().toISOString();
  await db.transaction(async (tx) => {
    await lockDepartmentScheduling(tx, departmentId);
    await tx.run(
      `INSERT INTO worship_unavailability
        (id, roster_entry_id, department_id, starts_at, ends_at, source,
         encrypted_payload, encryption_iv, encryption_auth_tag,
         encryption_key_version, created_by_user_id, created_at,
         all_day, recurrence, recurrence_ends_on)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        unavailableId,
        rosterEntryId,
        departmentId,
        startsAt,
        endsAt,
        isMember ? "member" : "coordinator",
        encrypted?.ciphertext ?? null,
        encrypted?.iv ?? null,
        encrypted?.authTag ?? null,
        encrypted?.keyVersion ?? null,
        actor.user.id,
        now,
        allDay,
        recurrence,
        recurrenceEndsOn,
      ],
    );
    await audit(tx, {
      actorUserId: actor.user.id,
      departmentId,
      action: "unavailability_created",
      resourceType: "unavailability",
      resourceId: unavailableId,
      after: {
        rosterEntryId,
        startsAt,
        endsAt,
        allDay,
        recurrence,
        recurrenceEndsOn,
        source: isMember ? "member" : "coordinator",
      },
    });
  });
  const overlaps = await db.all<Row>(
    `SELECT DISTINCT assignment.id AS assignment_id, assignment.state AS assignment_state,
            service.id AS service_id,
            service.service_date, service.name AS service_name,
            service.local_start_time, role.name AS role_name
       FROM worship_unavailability unavailable
       JOIN worship_services service
         ON ${worshipUnavailabilityOverlapsServiceSql()}
       JOIN worship_assignments assignment ON assignment.service_id = service.id
       JOIN worship_duty_roles role ON role.id = assignment.duty_role_id
      WHERE unavailable.id = ?
        AND assignment.roster_entry_id = ?
        AND assignment.state IN ('published', 'change_requested')
        AND service.state IN ('published', 'changed')
      ORDER BY service.service_date, service.local_start_time, assignment.id`,
    [unavailableId, rosterEntryId],
  );
  return {
    id: unavailableId,
    rosterEntryId,
    startsAt,
    endsAt,
    allDay,
    recurrence,
    recurrenceEndsOn,
    overlappingAssignments: overlaps.map((row) => ({
      assignmentId: String(row.assignment_id),
      serviceId: String(row.service_id),
      serviceDate: String(row.service_date).slice(0, 10),
      serviceName: String(row.service_name),
      localStartTime: String(row.local_start_time).slice(0, 5),
      roleName: String(row.role_name),
      changeRequestPending: String(row.assignment_state) === "change_requested",
    })),
  };
}

export async function revokeWorshipUnavailability(
  actor: PartnerActor,
  unavailableId: string,
  db: PartnerSql = getPartnerDb(),
) {
  id(unavailableId, "unavailability");
  return db.transaction(async (tx) => {
    const row = await tx.get<Row>(
      `SELECT unavailable.*, roster.user_id
         FROM worship_unavailability unavailable
         JOIN worship_roster_entries roster
           ON roster.id = unavailable.roster_entry_id
        WHERE unavailable.id = ? AND unavailable.revoked_at IS NULL
        FOR UPDATE`,
      [unavailableId],
    );
    if (!row) {
      throw new WorshipDataError(
        "unavailability_not_found",
        "The unavailability record was not found.",
        404,
      );
    }
    if (String(row.user_id ?? "") !== actor.user.id) {
      await requireCoordinator(actor, String(row.department_id), tx);
    }
    const now = new Date().toISOString();
    await lockDepartmentScheduling(tx, String(row.department_id));
    await tx.run(
      `UPDATE worship_unavailability
          SET revoked_at = ?, revoked_by_user_id = ?
        WHERE id = ?`,
      [now, actor.user.id, unavailableId],
    );
    await audit(tx, {
      actorUserId: actor.user.id,
      departmentId: String(row.department_id),
      action: "unavailability_revoked",
      resourceType: "unavailability",
      resourceId: unavailableId,
    });
    return { id: unavailableId, revokedAt: now };
  });
}

export async function confirmWorshipUnavailabilityOverride(
  actor: PartnerActor,
  input: Record<string, unknown>,
  db: PartnerSql = getPartnerDb(),
) {
  const requestId = id(input.requestId, "unavailable-duty request");
  return db.transaction(async (tx) => {
    const match = await tx.get<Row>(
      `SELECT request.*, roster.department_id, roster.user_id,
              role.positions_per_service
         FROM worship_unavailability_override_requests request
         JOIN worship_roster_entries roster
           ON roster.id = request.roster_entry_id
         JOIN worship_duty_roles role
           ON role.id = request.duty_role_id
          AND role.department_id = roster.department_id
         JOIN worship_services service
           ON service.id = request.service_id
          AND service.state <> 'cancelled'
        WHERE request.id = ?
          AND request.state IN ('pending', 'confirmed')
          AND roster.active = TRUE
          AND roster.archived_at IS NULL
          AND roster.user_id = ?
          AND EXISTS (
            SELECT 1 FROM worship_unavailability unavailable
             WHERE unavailable.roster_entry_id = roster.id
               AND unavailable.revoked_at IS NULL
               AND ${worshipUnavailabilityOverlapsServiceSql()}
          )
        FOR UPDATE OF request, roster`,
      [requestId, actor.user.id],
    );
    if (
      !match ||
      Number(match.position) > Number(match.positions_per_service)
    ) {
      throw new WorshipDataError(
        "override_not_available",
        "This requested unavailable duty cannot be confirmed for your account.",
        403,
      );
    }
    if (
      String(match.state) === "confirmed" &&
      match.confirmation_id &&
      match.confirmed_at
    ) {
      return {
        id: String(match.confirmation_id),
        requestId,
        confirmedAt: iso(match.confirmed_at),
      };
    }
    const rosterEntryId = String(match.roster_entry_id);
    const serviceId = String(match.service_id);
    const dutyRoleId = String(match.duty_role_id);
    const position = Number(match.position);
    await lockDepartmentScheduling(tx, String(match.department_id));
    const existing = await tx.get<Row>(
      `SELECT id, confirmed_at
         FROM worship_unavailability_override_confirmations
        WHERE roster_entry_id = ? AND service_id = ?
          AND duty_role_id = ? AND position = ? AND revoked_at IS NULL
        FOR UPDATE`,
      [rosterEntryId, serviceId, dutyRoleId, position],
    );
    if (existing) {
      await tx.run(
        `UPDATE worship_unavailability_override_requests
            SET state = 'confirmed', confirmation_id = ?,
                confirmed_at = ?, closed_at = ?
          WHERE id = ?`,
        [
          existing.id,
          existing.confirmed_at,
          existing.confirmed_at,
          requestId,
        ],
      );
      return {
        id: String(existing.id),
        requestId,
        confirmedAt: iso(existing.confirmed_at),
      };
    }
    const confirmationId = newId("wuoc");
    const now = new Date().toISOString();
    await tx.run(
      `INSERT INTO worship_unavailability_override_confirmations
        (id, roster_entry_id, service_id, duty_role_id, position,
         confirmed_by_user_id, confirmed_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [
        confirmationId,
        rosterEntryId,
        serviceId,
        dutyRoleId,
        position,
        actor.user.id,
        now,
      ],
    );
    await tx.run(
      `UPDATE worship_unavailability_override_requests
          SET state = 'confirmed', confirmation_id = ?,
              confirmed_at = ?, closed_at = ?
        WHERE id = ? AND state = 'pending'`,
      [confirmationId, now, now, requestId],
    );
    await audit(tx, {
      actorUserId: actor.user.id,
      departmentId: String(match.department_id),
      action: "unavailability_override_confirmed",
      resourceType: "unavailability_override_confirmation",
      resourceId: confirmationId,
      after: { requestId, rosterEntryId, serviceId, dutyRoleId, position },
    });
    return { id: confirmationId, requestId, confirmedAt: now };
  });
}

export async function requestWorshipUnavailabilityOverride(
  actor: PartnerActor,
  input: Record<string, unknown>,
  db: PartnerSql = getPartnerDb(),
) {
  const rosterEntryId = id(input.rosterEntryId, "roster member");
  const serviceId = id(input.serviceId, "service");
  const dutyRoleId = id(input.dutyRoleId, "duty role");
  const position = integer(input.position ?? 1, "Position", 1, 20);
  return db.transaction(async (tx) => {
    const match = await tx.get<Row>(
      `SELECT roster.department_id, roster.user_id,
              role.positions_per_service
         FROM worship_roster_entries roster
         JOIN worship_duty_roles role
           ON role.id = ? AND role.department_id = roster.department_id
          AND role.archived_at IS NULL
         JOIN worship_services service
           ON service.id = ? AND service.state <> 'cancelled'
        WHERE roster.id = ? AND roster.active = TRUE
          AND roster.archived_at IS NULL
          AND EXISTS (
            SELECT 1 FROM worship_unavailability unavailable
             WHERE unavailable.roster_entry_id = roster.id
               AND unavailable.revoked_at IS NULL
               AND ${worshipUnavailabilityOverlapsServiceSql()}
          )
        FOR UPDATE OF roster`,
      [dutyRoleId, serviceId, rosterEntryId],
    );
    if (!match || position > Number(match.positions_per_service)) {
      throw new WorshipDataError(
        "override_not_available",
        "This member is not unavailable for that exact duty.",
        409,
      );
    }
    const departmentId = String(match.department_id);
    await requireCoordinator(actor, departmentId, tx);
    await lockDepartmentScheduling(tx, departmentId);
    const existing = await tx.get<Row>(
      `SELECT id, requested_at
         FROM worship_unavailability_override_requests
        WHERE roster_entry_id = ? AND service_id = ?
          AND duty_role_id = ? AND position = ? AND state = 'pending'
        FOR UPDATE`,
      [rosterEntryId, serviceId, dutyRoleId, position],
    );
    if (existing) {
      return {
        id: String(existing.id),
        requestedAt: iso(existing.requested_at),
        state: "pending" as const,
      };
    }
    const requestId = newId("wuor");
    const now = new Date().toISOString();
    await tx.run(
      `INSERT INTO worship_unavailability_override_requests
        (id, roster_entry_id, service_id, duty_role_id, position,
         requested_by_user_id, requested_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [
        requestId,
        rosterEntryId,
        serviceId,
        dutyRoleId,
        position,
        actor.user.id,
        now,
      ],
    );
    if (match.user_id) {
      await tx.run(
        `INSERT INTO worship_notifications
          (id, recipient_user_id, notification_type, service_id,
           actor_user_id, dedupe_key, push_state, push_not_before, created_at)
         VALUES (?, ?, 'availability_exception_requested', ?, ?, ?, 'queued', ?, ?)
         ON CONFLICT (recipient_user_id, dedupe_key) DO NOTHING`,
        [
          newId("wntf"),
          match.user_id,
          serviceId,
          actor.user.id,
          `availability-exception:${requestId}`,
          now,
          now,
        ],
      );
    }
    await audit(tx, {
      actorUserId: actor.user.id,
      departmentId,
      action: "unavailability_override_requested",
      resourceType: "unavailability_override_request",
      resourceId: requestId,
      after: { rosterEntryId, serviceId, dutyRoleId, position },
    });
    return { id: requestId, requestedAt: now, state: "pending" as const };
  });
}
