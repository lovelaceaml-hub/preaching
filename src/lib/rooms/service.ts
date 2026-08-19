import { getPartnerDb, type PartnerSql } from "@/lib/partner/db";
import { newId } from "@/lib/partner/crypto";
import type { PartnerActor } from "@/lib/partner/types";

import { getRoomCapabilities, requireRoomAdmin, requireRoomManager } from "./authorization";
import { decryptRoomNote } from "./crypto";
import {
  publicPurpose,
  publicRoomName,
  roomBookingError,
  roomEarlyEndError,
  roomPurpose,
  roomResourceType,
  roomServiceBlocks,
  upcomingRoomDates,
} from "./policy";
import {
  isRoomsCoordinatorBoardEnabled,
  isRoomsMemberBookingEnabled,
  isRoomsPriorityWorkflowEnabled,
} from "./flags";
import {
  activeRoomUnits,
  advisoryLock,
  assignUnit,
  audit,
  dateOnly,
  ensureRoomsSchema,
  ensureScheduleIsOpen,
  insertReservation,
  iso,
  lockedReservation,
  manualHoldOccupancyForDate,
  parseResourceTypes,
  requireRoomsModule,
  scheduleDayLock,
  stringArray,
  text,
  truthy,
  validDate,
  type Row,
} from "./internals";
import { deliverRoomNotifications } from "./notifications";
import { recordOverrideRestorationHold } from "./overrides";
import {
  processRoomWaitlist,
  queueRoomWaitlistAdvancement,
} from "./waitlist";
import {
  RoomsDataError,
  type RoomActivityUpdate,
  type RoomCoordinatorLiveProjection,
  type RoomProjection,
  type RoomPurpose,
  type RoomResourceType,
} from "./types";

export { resetRoomsSchemaCacheForTests } from "./internals";

function requireRoomsMemberBookingFeature(): void {
  if (!isRoomsMemberBookingEnabled()) {
    throw new RoomsDataError("not_found", "Resource not found.", 404);
  }
}

function requireRoomsCoordinatorBoardFeature(): void {
  if (!isRoomsCoordinatorBoardEnabled()) {
    throw new RoomsDataError("not_found", "Resource not found.", 404);
  }
}

export function parseBookingInput(
  input: Row,
  options: { multiple?: boolean; privateNote?: boolean; allowBlocked?: boolean } = {},
) {
  if (!options.multiple && Array.isArray(input.resourceTypes)) {
    if (input.resourceTypes.length !== 1) {
      throw new RoomsDataError(
        "one_resource_required",
        "Choose exactly one resource for a new reservation.",
      );
    }
    if (input.resourceType === undefined) input.resourceType = input.resourceTypes[0];
  }
  const date = validDate(input.date);
  const start = text(input.start, "Starting time", 5);
  const end = text(input.end, "Ending time", 5);
  const error = roomBookingError(date, start, end);
  if (error) throw new RoomsDataError("invalid_time", error);
  const resourceTypes = options.multiple
    ? parseResourceTypes(input.resourceTypes)
    : (() => {
        const type = roomResourceType(input.resourceType);
        if (!type) throw new RoomsDataError("invalid_request", "Choose a study room, whiteboard, or TV.");
        return [type];
      })();
  const purpose = roomPurpose(input.purpose);
  if (!purpose) throw new RoomsDataError("invalid_request", "Choose a purpose.");
  if (!options.multiple && !options.allowBlocked && purpose === "blocked") {
    throw new RoomsDataError("invalid_request", "Reserved holds may be added only by a Room Coordinator.");
  }
  const purposeDetails = text(input.purposeDetails, "Purpose details", 240, false);
  if (purpose === "other" && !purposeDetails) {
    throw new RoomsDataError("invalid_request", "Purpose details are required.");
  }
  const privateNote = options.privateNote
    ? text(input.privateNote, "Private note", 1000, false)
    : "";
  const preferredUnitId = input.preferredUnitId === undefined || input.preferredUnitId === null || input.preferredUnitId === ""
    ? null
    : text(input.preferredUnitId, "Preferred numbered unit", 120);
  if (preferredUnitId && resourceTypes.length !== 1) {
    throw new RoomsDataError(
      "invalid_request",
      "A preferred numbered unit can be chosen only for one resource.",
    );
  }
  return {
    date,
    start,
    end,
    resourceTypes,
    purpose,
    purposeDetails: purposeDetails || null,
    privateNote,
    preferredUnitId,
  };
}

export async function createRoomReservation(
  actor: PartnerActor,
  rawInput: Row,
  db: PartnerSql = getPartnerDb(),
) {
  requireRoomsModule(actor);
  requireRoomsMemberBookingFeature();
  await ensureRoomsSchema(db);
  const input = parseBookingInput(rawInput);
  return db.transaction(async (tx) => {
    await advisoryLock(tx, `rooms-member:${actor.user.id}:${input.date}`);
    await scheduleDayLock(tx, input.date);
    await ensureScheduleIsOpen(tx, input.date, input.start, input.end);
    const type = input.resourceTypes[0];
    await advisoryLock(tx, `rooms-capacity:${input.date}:${type}`);
    const assignment = await assignUnit(
      tx,
      type,
      input.date,
      input.start,
      input.end,
      input.preferredUnitId,
      null,
      { restorationBeneficiaryUserId: actor.user.id },
    );
    if (!assignment.unitId) {
      if (input.preferredUnitId) {
        throw new RoomsDataError(
          "preferred_unit_unavailable",
          "That preferred numbered unit is unavailable for the selected time.",
          409,
          {
            preferredUnitId: input.preferredUnitId,
            suggestedEnd: assignment.suggestedEnd,
          },
        );
      }
      throw new RoomsDataError(
        "no_continuous_availability",
        `No ${type === "room" ? "study room" : type} is available for that full time.`,
        409,
        { suggestedEnd: assignment.suggestedEnd },
      );
    }
    const reservationId = newId("rrsv");
    await insertReservation(tx, {
      id: reservationId,
      ownerUserId: actor.user.id,
      displayName: actor.user.displayName,
      ...input,
      source: "member",
      actorUserId: actor.user.id,
      allocationIds: [{ type, unitId: assignment.unitId }],
    });
    await audit(tx, {
      actorUserId: actor.user.id,
      action: "reservation_created",
      resourceType: "reservation",
      resourceId: reservationId,
      after: {
        date: input.date,
        start: input.start,
        end: input.end,
        resourceTypes: input.resourceTypes,
        preferredUnitId: input.preferredUnitId,
        unitIds: [assignment.unitId],
        purpose: input.purpose,
        ownerUserId: actor.user.id,
      },
    });
    return {
      id: reservationId,
      status: "confirmed" as const,
      assignment: { resourceType: type, unitId: assignment.unitId },
      preferredUnitId: input.preferredUnitId,
    };
  });
}

function allocations(value: unknown): Array<Record<string, unknown>> {
  if (Array.isArray(value)) return value as Array<Record<string, unknown>>;
  if (typeof value === "string") {
    try {
      const parsed = JSON.parse(value);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }
  return [];
}

function latestUpdatedAt(rows: Row[]): string | null {
  const values = rows
    .map((row) => row.updated_at ?? row.created_at)
    .filter(Boolean)
    .map((value) => new Date(String(value)))
    .filter((value) => !Number.isNaN(value.getTime()));
  if (!values.length) return null;
  return new Date(Math.max(...values.map((value) => value.getTime()))).toISOString();
}

export function mapReservation(
  row: Row,
  userId: string,
  projection: RoomProjection = "member",
) {
  const owner = row.owner_user_id ? String(row.owner_user_id) : null;
  const isMine = owner === userId;
  const canSeePrivate = projection === "owner" || projection === "coordinator";
  const purpose = row.purpose as RoomPurpose;
  return {
    id: String(row.id),
    date: dateOnly(row.booking_date),
    start: String(row.start_time),
    end: String(row.end_time),
    originalEnd: String(row.original_end_time),
    displayName: canSeePrivate ? String(row.display_name) : projection === "public" ? "Reserved" : publicRoomName(row.display_name),
    purpose,
    purposeLabel: projection === "public" ? "Reserved" : publicPurpose(purpose),
    ...(canSeePrivate ? { purposeDetails: row.purpose_details ? String(row.purpose_details) : "" } : {}),
    status: String(row.status) as "confirmed" | "pending_legacy" | "cancelled" | "declined",
    isMine,
    ownerUserId: canSeePrivate && owner ? owner : undefined,
    legacyBundle: Boolean(row.legacy_bundle) || stringArray(row.requested_resource_types).length > 1,
    requestedResourceTypes: stringArray(row.requested_resource_types),
    allocations: allocations(row.allocations).map((allocation) => ({
      resourceType: allocation.resourceType as RoomResourceType,
      unitId: String(allocation.unitId),
      label: String(allocation.label),
    })),
    endedEarlyAt: row.ended_early_at ? iso(row.ended_early_at) : null,
    cancelledAt: row.cancelled_at ? iso(row.cancelled_at) : null,
    createdAt: iso(row.created_at),
    version: Number(row.version),
  };
}

async function reservationRows(db: PartnerSql, date: string, statuses: string[]): Promise<Row[]> {
  return db.all<Row>(
    `SELECT reservation.id, reservation.owner_user_id,
            COALESCE(profile.display_name, reservation.display_name_snapshot) AS display_name,
            reservation.booking_date,
            to_char(reservation.starts_at AT TIME ZONE 'America/Los_Angeles', 'HH24:MI') AS start_time,
            to_char(reservation.ends_at AT TIME ZONE 'America/Los_Angeles', 'HH24:MI') AS end_time,
            to_char(reservation.original_ends_at AT TIME ZONE 'America/Los_Angeles', 'HH24:MI') AS original_end_time,
            reservation.requested_resource_types, reservation.legacy_bundle,
            reservation.purpose, reservation.purpose_details, reservation.status,
            reservation.ended_early_at, reservation.cancelled_at,
            reservation.created_at, reservation.updated_at, reservation.version,
            COALESCE(
              jsonb_agg(
                jsonb_build_object(
                  'resourceType', allocation.resource_type,
                  'unitId', allocation.resource_unit_id,
                  'label', unit.label
                ) ORDER BY unit.sort_order, unit.unit_number
              ) FILTER (WHERE allocation.id IS NOT NULL),
              '[]'::JSONB
            ) AS allocations
       FROM rooms_reservations reservation
       LEFT JOIN partner_profiles profile ON profile.id = reservation.owner_user_id
       LEFT JOIN rooms_reservation_allocations allocation
         ON allocation.reservation_id = reservation.id
       LEFT JOIN rooms_resource_units unit ON unit.id = allocation.resource_unit_id
      WHERE reservation.booking_date = ?::DATE
        AND reservation.status = ANY(?::TEXT[])
      GROUP BY reservation.id, profile.display_name
      ORDER BY reservation.starts_at, reservation.created_at, reservation.id`,
    [date, statuses],
  );
}

/** Public occupancy rows deliberately omit member identity and purpose at the SQL boundary. */
async function publicReservationRows(db: PartnerSql, date: string): Promise<Row[]> {
  return db.all<Row>(
    `SELECT reservation.id, reservation.booking_date,
            to_char(reservation.starts_at AT TIME ZONE 'America/Los_Angeles', 'HH24:MI') AS start_time,
            to_char(reservation.ends_at AT TIME ZONE 'America/Los_Angeles', 'HH24:MI') AS end_time,
            reservation.updated_at,
            COALESCE(
              jsonb_agg(
                jsonb_build_object(
                  'resourceType', allocation.resource_type,
                  'unitId', allocation.resource_unit_id,
                  'label', unit.label
                ) ORDER BY unit.sort_order, unit.unit_number
              ) FILTER (WHERE allocation.id IS NOT NULL),
              '[]'::JSONB
            ) AS allocations
       FROM rooms_reservations reservation
       LEFT JOIN rooms_reservation_allocations allocation
         ON allocation.reservation_id = reservation.id
       LEFT JOIN rooms_resource_units unit ON unit.id = allocation.resource_unit_id
      WHERE reservation.booking_date = ?::DATE
        AND reservation.status = 'confirmed'
      GROUP BY reservation.id
      ORDER BY reservation.starts_at, reservation.id`,
    [date],
  );
}

async function ownedHistoryRows(
  db: PartnerSql,
  userId: string,
): Promise<Row[]> {
  return db.all<Row>(
    `SELECT reservation.id, reservation.owner_user_id,
            COALESCE(profile.display_name, reservation.display_name_snapshot) AS display_name,
            reservation.booking_date,
            to_char(reservation.starts_at AT TIME ZONE 'America/Los_Angeles', 'HH24:MI') AS start_time,
            to_char(reservation.ends_at AT TIME ZONE 'America/Los_Angeles', 'HH24:MI') AS end_time,
            to_char(reservation.original_ends_at AT TIME ZONE 'America/Los_Angeles', 'HH24:MI') AS original_end_time,
            reservation.requested_resource_types, reservation.legacy_bundle,
            reservation.purpose, reservation.purpose_details, reservation.status,
            reservation.ended_early_at, reservation.cancelled_at,
            reservation.created_at, reservation.updated_at, reservation.version,
            COALESCE(
              jsonb_agg(
                jsonb_build_object(
                  'resourceType', allocation.resource_type,
                  'unitId', allocation.resource_unit_id,
                  'label', unit.label
                ) ORDER BY unit.sort_order, unit.unit_number
              ) FILTER (WHERE allocation.id IS NOT NULL),
              '[]'::JSONB
            ) AS allocations
       FROM rooms_reservations reservation
       LEFT JOIN partner_profiles profile ON profile.id = reservation.owner_user_id
       LEFT JOIN rooms_reservation_allocations allocation
         ON allocation.reservation_id = reservation.id
       LEFT JOIN rooms_resource_units unit ON unit.id = allocation.resource_unit_id
      WHERE reservation.owner_user_id = ?
        AND reservation.booking_date >= (CURRENT_DATE - INTERVAL '90 days')::DATE
        AND reservation.booking_date < CURRENT_DATE
        AND reservation.status IN ('confirmed', 'pending_legacy', 'cancelled', 'declined')
      GROUP BY reservation.id, profile.display_name
      ORDER BY reservation.booking_date DESC, reservation.starts_at DESC,
               reservation.updated_at DESC, reservation.id DESC`,
    [userId],
  );
}

export async function getRoomsSnapshot(
  actor: PartnerActor,
  dateValue: string,
  db: PartnerSql = getPartnerDb(),
) {
  requireRoomsModule(actor);
  await ensureRoomsSchema(db);
  const date = validDate(dateValue);
  if (!upcomingRoomDates().includes(date)) {
    throw new RoomsDataError("invalid_date", "Choose the upcoming Tuesday or Saturday.");
  }
  const capabilities = await getRoomCapabilities(actor.user.id, db);
  const units = await activeRoomUnits(db);
  const holds = await manualHoldOccupancyForDate(db, date);
  const holdTimestamps = await db.all<Row>(
    `SELECT GREATEST(created_at, ended_at) AS updated_at
       FROM rooms_resource_holds
      WHERE booking_date = ?::DATE
      ORDER BY GREATEST(created_at, ended_at) DESC
      LIMIT 500`,
    [date],
  );
  const rows = await reservationRows(db, date, ["confirmed", "pending_legacy", "cancelled"]);
  const scheduleBlocks = await db.all<Row>(
    `SELECT to_char(starts_at AT TIME ZONE 'America/Los_Angeles', 'HH24:MI') AS start_time,
            to_char(ends_at AT TIME ZONE 'America/Los_Angeles', 'HH24:MI') AS end_time,
            label, updated_at
       FROM rooms_schedule_blocks
      WHERE booking_date = ?::DATE AND active
      ORDER BY starts_at, id`,
    [date],
  );
  const allUpcomingRows: Row[] = [];
  for (const eligibleDate of upcomingRoomDates()) {
    allUpcomingRows.push(...await reservationRows(
      db,
      eligibleDate,
      ["confirmed", "pending_legacy", "cancelled"],
    ));
  }
  const historyRows = await ownedHistoryRows(db, actor.user.id);
  return {
    date,
    lastUpdatedAt: latestUpdatedAt([
      ...allUpcomingRows,
      ...historyRows,
      ...scheduleBlocks,
      ...holdTimestamps,
    ]),
    eligibleDates: upcomingRoomDates(),
    capabilities,
    units,
    services: roomServiceBlocks(date),
    holds,
    closures: scheduleBlocks.map((row) => ({
      start: String(row.start_time),
      end: String(row.end_time),
      label: String(row.label ?? "Unavailable"),
    })),
    schedule: rows
      .filter((row) => row.status === "confirmed")
      .map((row) => mapReservation(row, actor.user.id)),
    myReservations: allUpcomingRows
      .filter((row) => row.owner_user_id === actor.user.id)
      .map((row) => mapReservation(row, actor.user.id, "owner")),
    recentHistory: historyRows
      .map((row) => mapReservation(row, actor.user.id, "owner")),
    recentActivity: historyRows
      .slice(0, 2)
      .map((row) => {
        const allocation = allocations(row.allocations)[0];
        const status = String(row.status);
        const kind: RoomActivityUpdate["kind"] = status === "cancelled"
          ? "cancelled"
          : row.ended_early_at
            ? "ended_early"
            : "completed";
        return {
          id: String(row.id),
          kind,
          date: dateOnly(row.booking_date),
          start: String(row.start_time),
          end: String(row.end_time),
          resourceLabel: allocation?.label ? String(allocation.label) : "Study Rooms resource",
          purpose: publicPurpose(row.purpose as RoomPurpose),
          occurredAt: iso(row.updated_at ?? row.created_at),
        };
      }),
  };
}

function requireOwner(row: Row, actor: PartnerActor): void {
  if (row.owner_user_id !== actor.user.id) {
    throw new RoomsDataError("forbidden", "You may change only your own reservation.", 403);
  }
}

export async function cancelRoomReservation(
  actor: PartnerActor,
  reservationIdValue: string,
  options: { manager?: boolean; reason?: string } = {},
  db: PartnerSql = getPartnerDb(),
) {
  requireRoomsModule(actor);
  await ensureRoomsSchema(db);
  const reservationId = text(reservationIdValue, "Reservation ID", 80);
  if (options.manager) {
    await requireRoomManager(actor, db);
  }
  const result = await db.transaction(async (tx) => {
    // Canonical reservation lock order, shared by every mutator in this module,
    // the Section 4 override engine, and the Section 5 day-of tools:
    // rooms-reservation advisory FIRST, then the row lock, then the day, then
    // capacity. Two mutators that disagree about this pair deadlock.
    await advisoryLock(tx, `rooms-reservation:${reservationId}`);
    const row = await lockedReservation(tx, reservationId);
    if (!options.manager) requireOwner(row, actor);
    if (row.status === "cancelled") {
      return {
        id: reservationId,
        status: "cancelled" as const,
        alreadyCancelled: true,
        releaseWindows: [],
        restorationHoldId: null,
        notificationIds: [] as string[],
      };
    }
    if (!['confirmed', 'pending_legacy'].includes(String(row.status))) {
      throw new RoomsDataError("not_active", "This reservation is no longer active.", 409);
    }
    const allocations = await tx.all<Row>(
      `SELECT DISTINCT resource_type
         FROM rooms_reservation_allocations
        WHERE reservation_id = ? AND active
        ORDER BY resource_type`,
      [reservationId],
    );
    const reason = text(options.reason, "Cancellation reason", 500, false) || null;
    await tx.run(
      `UPDATE rooms_reservations
          SET status = 'cancelled', cancelled_at = CURRENT_TIMESTAMP,
              cancelled_by_user_id = ?, updated_at = CURRENT_TIMESTAMP,
              version = version + 1
        WHERE id = ?`,
      [actor.user.id, reservationId],
    );
    await audit(tx, {
      actorUserId: actor.user.id,
      action: "reservation_cancelled",
      resourceType: "reservation",
      resourceId: reservationId,
      before: { status: row.status },
      after: { status: "cancelled" },
      reason,
    });
    const releaseWindows = allocations.map((allocation) => ({
      date: String(row.booking_date_text ?? dateOnly(row.booking_date)),
      start: String(row.start_time),
      end: String(row.end_time),
      resourceType: String(allocation.resource_type) as RoomResourceType,
    }));
    const restoration = isRoomsPriorityWorkflowEnabled()
      ? await recordOverrideRestorationHold(tx, {
          reservationId,
          actorUserId: actor.user.id,
        })
      : null;
    if (isRoomsPriorityWorkflowEnabled()) {
      for (const release of releaseWindows) {
        // The booking mutation, owed restoration, and release evidence commit
        // as one unit. A later sweep may retry offer creation without undoing
        // this already-committed cancellation.
        await queueRoomWaitlistAdvancement(tx, release);
      }
    }
    return {
      id: reservationId,
      status: "cancelled" as const,
      alreadyCancelled: false,
      releaseWindows,
      restorationHoldId: restoration?.holdId ?? null,
      notificationIds: restoration?.notificationIds ?? [],
    };
  });
  await deliverRoomNotifications(db, result.notificationIds);
  if (!result.alreadyCancelled && isRoomsPriorityWorkflowEnabled()) {
    try {
      await processRoomWaitlist(db);
    } catch {
      // Release rows are durable; a minute sweep can retry after a transient
      // failure without making a committed cancellation look unsuccessful.
    }
  }
  return { id: result.id, status: result.status, restorationHoldId: result.restorationHoldId };
}

export async function endRoomReservationEarly(
  actor: PartnerActor,
  reservationIdValue: string,
  requestedEndValue: unknown,
  options: { manager?: boolean } = {},
  db: PartnerSql = getPartnerDb(),
) {
  requireRoomsModule(actor);
  await ensureRoomsSchema(db);
  const reservationId = text(reservationIdValue, "Reservation ID", 80);
  const requestedEnd = text(requestedEndValue, "Ending time", 5);
  if (options.manager) {
    await requireRoomManager(actor, db);
  }
  const result = await db.transaction(async (tx) => {
    // The advisory lock comes BEFORE the row lock. It used to sit after the
    // `FOR UPDATE`, which inverted the order every other reservation mutator
    // uses — an End Early and a Section 5 extension on the same reservation
    // could each hold the lock the other was waiting for. Moving it up is
    // behaviour-neutral and removes the cycle.
    await advisoryLock(tx, `rooms-reservation:${reservationId}`);
    const row = await lockedReservation(tx, reservationId);
    if (!options.manager) requireOwner(row, actor);
    if (row.status !== "confirmed") {
      throw new RoomsDataError("not_active", "This reservation is no longer active.", 409);
    }
    const problem = roomEarlyEndError(
      String(row.booking_date_text ?? dateOnly(row.booking_date)),
      String(row.start_time),
      String(row.end_time),
      requestedEnd,
    );
    if (problem) throw new RoomsDataError("invalid_end", problem, 409);
    await scheduleDayLock(tx, String(row.booking_date_text ?? dateOnly(row.booking_date)));
    await ensureScheduleIsOpen(
      tx,
      String(row.booking_date_text ?? dateOnly(row.booking_date)),
      String(row.start_time),
      requestedEnd,
    );
    await tx.run(
      `UPDATE rooms_reservations
          SET ends_at = ((booking_date + ?::TIME) AT TIME ZONE 'America/Los_Angeles'),
              ended_early_at = CURRENT_TIMESTAMP,
              ended_early_by_user_id = ?, updated_at = CURRENT_TIMESTAMP,
              version = version + 1
        WHERE id = ?`,
      [requestedEnd, actor.user.id, reservationId],
    );
    await audit(tx, {
      actorUserId: actor.user.id,
      action: "reservation_ended_early",
      resourceType: "reservation",
      resourceId: reservationId,
      before: { end: row.end_time, originalEnd: row.original_end_time },
      after: { end: requestedEnd, originalEnd: row.original_end_time },
    });
    const allocations = await tx.all<Row>(
      `SELECT DISTINCT resource_type
         FROM rooms_reservation_allocations
        WHERE reservation_id = ? AND active
        ORDER BY resource_type`,
      [reservationId],
    );
    const releaseWindows = allocations.map((allocation) => ({
      date: String(row.booking_date_text ?? dateOnly(row.booking_date)),
      start: requestedEnd,
      end: String(row.end_time),
      resourceType: String(allocation.resource_type) as RoomResourceType,
    }));
    if (isRoomsPriorityWorkflowEnabled()) {
      for (const release of releaseWindows) {
        await queueRoomWaitlistAdvancement(tx, release);
      }
    }
    return {
      id: reservationId,
      status: "confirmed" as const,
      end: requestedEnd,
      releaseWindows,
    };
  });
  if (isRoomsPriorityWorkflowEnabled()) {
    try {
      await processRoomWaitlist(db);
    } catch {
      // The queue row is the retry evidence; do not throw after the shortened
      // reservation has committed.
    }
  }
  return { id: result.id, status: result.status, end: result.end };
}

export async function createManagedRoomReservation(
  actor: PartnerActor,
  rawInput: Row,
  db: PartnerSql = getPartnerDb(),
) {
  requireRoomsModule(actor);
  requireRoomsMemberBookingFeature();
  await ensureRoomsSchema(db);
  await requireRoomManager(actor, db);
  const requestedResourceTypes = Array.isArray(rawInput.resourceTypes)
    ? rawInput.resourceTypes
    : null;
  if (requestedResourceTypes && requestedResourceTypes.length !== 1) {
    throw new RoomsDataError(
      "one_resource_required",
      "Choose exactly one resource for a new reservation.",
    );
  }
  const input = parseBookingInput({
    ...rawInput,
    resourceType: rawInput.resourceType ?? requestedResourceTypes?.[0],
  }, { privateNote: true, allowBlocked: true });
  const ownerUserId = text(rawInput.ownerUserId, "Member account", 80, false) || null;
  let displayName = text(rawInput.displayName, "Name", 120, !ownerUserId);
  if (ownerUserId) {
    const profile = await db.get<Row>(
      "SELECT display_name FROM partner_profiles WHERE id = ? AND active = 1",
      [ownerUserId],
    );
    if (!profile) throw new RoomsDataError("account_not_found", "The selected LV Zion account is not active.", 404);
    displayName = String(profile.display_name);
  }
  const requestedUnits = rawInput.unitIds && typeof rawInput.unitIds === "object" && !Array.isArray(rawInput.unitIds)
    ? rawInput.unitIds as Record<string, unknown>
    : {};
  const type = input.resourceTypes[0];
  const legacyPreferred = typeof requestedUnits[type] === "string" ? String(requestedUnits[type]) : null;
  const preferredUnitId = input.preferredUnitId ?? legacyPreferred;
  const normalizedInput = { ...input, preferredUnitId };
  return db.transaction(async (tx) => {
    await scheduleDayLock(tx, input.date);
    await ensureScheduleIsOpen(tx, input.date, input.start, input.end);
    await advisoryLock(tx, `rooms-capacity:${input.date}:${type}`);
    const assignment = await assignUnit(
      tx,
      type,
      input.date,
      input.start,
      input.end,
      preferredUnitId,
      null,
      { restorationBeneficiaryUserId: ownerUserId },
    );
    if (!assignment.unitId) {
      if (preferredUnitId) {
        throw new RoomsDataError(
          "preferred_unit_unavailable",
          "That preferred numbered unit is unavailable for the selected time.",
          409,
          { resourceType: type, preferredUnitId, suggestedEnd: assignment.suggestedEnd },
        );
      }
      throw new RoomsDataError(
        "no_continuous_availability",
        `No ${type === "room" ? "study room" : type} is available for that full time.`,
        409,
        { resourceType: type, suggestedEnd: assignment.suggestedEnd },
      );
    }
    const chosen = [{ type, unitId: assignment.unitId }];
    const reservationId = newId("rrsv");
    await insertReservation(tx, {
      id: reservationId,
      ownerUserId,
      displayName,
      ...normalizedInput,
      source: "coordinator",
      actorUserId: actor.user.id,
      allocationIds: chosen,
    });
    await audit(tx, {
      actorUserId: actor.user.id,
      action: "coordinator_reservation_created",
      resourceType: "reservation",
      resourceId: reservationId,
      after: {
        ownerUserId,
        displayName,
        date: input.date,
        start: input.start,
        end: input.end,
        allocations: chosen,
        preferredUnitId,
        purpose: input.purpose,
      },
    });
    return { id: reservationId, status: "confirmed" as const, allocations: chosen };
  });
}

export async function approveLegacyRoomReservation(
  actor: PartnerActor,
  reservationIdValue: string,
  db: PartnerSql = getPartnerDb(),
) {
  requireRoomsModule(actor);
  await ensureRoomsSchema(db);
  await requireRoomManager(actor, db);
  const reservationId = text(reservationIdValue, "Reservation ID", 80);
  return db.transaction(async (tx) => {
    // Same canonical order as every other reservation mutator.
    await advisoryLock(tx, `rooms-reservation:${reservationId}`);
    const row = await lockedReservation(tx, reservationId);
    if (row.status !== "pending_legacy") {
      throw new RoomsDataError("not_pending", "This legacy request is no longer pending.", 409);
    }
    const types = parseResourceTypes(row.requested_resource_types);
    const date = String(row.booking_date_text ?? dateOnly(row.booking_date));
    const start = String(row.start_time);
    const end = String(row.end_time);
    const error = roomBookingError(date, start, end);
    if (error) throw new RoomsDataError("invalid_time", error, 409);
    await scheduleDayLock(tx, date);
    await ensureScheduleIsOpen(tx, date, start, end);
    // Firebase pending requests can carry a historical unit assignment. That
    // allocation is intentionally inactive until a coordinator approves it.
    // Reuse it when it remains open, otherwise assign a currently available
    // unit. Updating the existing allocation avoids violating its one-row-per-
    // resource uniqueness constraint during approval.
    const pendingAllocations = await tx.all<Row>(
      `SELECT id, resource_type, resource_unit_id
         FROM rooms_reservation_allocations
        WHERE reservation_id = ?
        ORDER BY resource_type, id`,
      [reservationId],
    );
    const pendingByType = new Map<RoomResourceType, { id: string; unitId: string }>();
    for (const allocation of pendingAllocations) {
      const type = roomResourceType(allocation.resource_type);
      if (type && !pendingByType.has(type)) {
        pendingByType.set(type, {
          id: String(allocation.id),
          unitId: String(allocation.resource_unit_id),
        });
      }
    }
    const chosen: Array<{ type: RoomResourceType; unitId: string }> = [];
    for (const type of types) {
      await advisoryLock(tx, `rooms-capacity:${date}:${type}`);
      const previous = pendingByType.get(type);
      const holdBeneficiary = row.owner_user_id ? String(row.owner_user_id) : null;
      let assignment = await assignUnit(
        tx, type, date, start, end, previous?.unitId ?? null, reservationId,
        { restorationBeneficiaryUserId: holdBeneficiary },
      );
      // A previous source assignment is a preference, never an authority. If
      // another confirmed reservation now occupies it, use any open unit.
      if (!assignment.unitId && previous) {
        assignment = await assignUnit(
          tx, type, date, start, end, null, reservationId,
          { restorationBeneficiaryUserId: holdBeneficiary },
        );
      }
      if (!assignment.unitId) {
        throw new RoomsDataError(
          "no_continuous_availability",
          `No ${type === "room" ? "study room" : type} is available for that full time.`,
          409,
          { resourceType: type, suggestedEnd: assignment.suggestedEnd },
        );
      }
      chosen.push({ type, unitId: assignment.unitId });
    }
    for (const allocation of chosen) {
      const previous = pendingByType.get(allocation.type);
      if (previous) {
        await tx.run(
          `UPDATE rooms_reservation_allocations
              SET resource_unit_id = ?,
                  starts_at = ((?::DATE + ?::TIME) AT TIME ZONE 'America/Los_Angeles'),
                  ends_at = ((?::DATE + ?::TIME) AT TIME ZONE 'America/Los_Angeles')
            WHERE id = ? AND reservation_id = ?`,
          [allocation.unitId, date, start, date, end, previous.id, reservationId],
        );
      } else {
        await tx.run(
          `INSERT INTO rooms_reservation_allocations
            (id, reservation_id, resource_unit_id, resource_type, starts_at, ends_at)
           VALUES (?, ?, ?, ?,
             ((?::DATE + ?::TIME) AT TIME ZONE 'America/Los_Angeles'),
             ((?::DATE + ?::TIME) AT TIME ZONE 'America/Los_Angeles'))`,
          [newId("ralc"), reservationId, allocation.unitId, allocation.type, date, start, date, end],
        );
      }
    }
    await tx.run(
      `UPDATE rooms_reservations
          SET status = 'confirmed', decided_at = CURRENT_TIMESTAMP,
              decided_by_user_id = ?, updated_at = CURRENT_TIMESTAMP,
              version = version + 1
        WHERE id = ?`,
      [actor.user.id, reservationId],
    );
    await audit(tx, {
      actorUserId: actor.user.id,
      action: "legacy_reservation_approved",
      resourceType: "reservation",
      resourceId: reservationId,
      before: {
        status: "pending_legacy",
        pendingAllocations: [...pendingByType].map(([type, allocation]) => ({ type, unitId: allocation.unitId })),
      },
      after: { status: "confirmed", allocations: chosen },
    });
    return { id: reservationId, status: "confirmed" as const, allocations: chosen };
  });
}

export async function getRoomsManagementSnapshot(
  actor: PartnerActor,
  dateValue: string,
  db: PartnerSql = getPartnerDb(),
) {
  requireRoomsModule(actor);
  await ensureRoomsSchema(db);
  await requireRoomManager(actor, db);
  const date = validDate(dateValue);
  const rows = await reservationRows(db, date, ["confirmed", "pending_legacy", "cancelled", "declined"]);
  const units = await activeRoomUnits(db);
  const noteRows = await db.all<Row>(
    `SELECT note.*
       FROM rooms_private_notes note
       JOIN rooms_reservations reservation ON reservation.id = note.reservation_id
      WHERE reservation.booking_date = ?::DATE`,
    [date],
  );
  // Only people someone with authority actually placed in the congregation.
  // Open sign-up (2026-08-07) means anyone can create an active profile with a
  // display name of their choosing, and this list is what a Room Coordinator
  // picks a reservation owner from — without the filter, a stranger could put
  // "Pastor Kim" in it from the sign-up form.
  const members = await db.all<Row>(
    `SELECT profile.id, profile.display_name
       FROM partner_profiles profile
      WHERE profile.active = 1 AND profile.deleted_at IS NULL
      AND (
          EXISTS (SELECT 1 FROM partner_memberships m
                   WHERE m.user_id = profile.id AND m.active = 1)
          OR EXISTS (SELECT 1 FROM partner_global_role_appointments g
                      WHERE g.user_id = profile.id AND g.ended_at IS NULL)
          OR EXISTS (SELECT 1 FROM partner_scoped_role_appointments sr
                      WHERE sr.user_id = profile.id AND sr.ended_at IS NULL)
          OR EXISTS (SELECT 1 FROM worship_department_memberships w
                      WHERE w.user_id = profile.id AND w.ended_at IS NULL)
        )
      ORDER BY profile.display_name, profile.id`,
  );
  const notes = new Map(noteRows.map((row) => [
    String(row.reservation_id),
    decryptRoomNote({
      ciphertext: Buffer.from(row.encrypted_payload as Uint8Array),
      iv: Buffer.from(row.encryption_iv as Uint8Array),
      authTag: Buffer.from(row.encryption_auth_tag as Uint8Array),
      keyVersion: Number(row.encryption_key_version),
    }, String(row.reservation_id)),
  ]));
  return {
    date,
    lastUpdatedAt: latestUpdatedAt([...rows, ...noteRows]),
    units,
    reservations: rows.map((row) => ({
      ...mapReservation(row, actor.user.id, "coordinator"),
      privateNote: notes.get(String(row.id)) ?? "",
    })),
    members: members.map((row) => ({
      id: String(row.id),
      displayName: String(row.display_name),
    })),
  };
}

/**
 * Read-only coordinator board projection. Keep this query intentionally
 * narrower than the existing management workspace: the board renders only
 * reservation names, safe purpose labels, allocations, status, and freshness.
 * Private notes and the member directory stay behind the mutation-oriented
 * management route and are never selected or decrypted here.
 */
export async function getRoomsCoordinatorLiveProjection(
  actor: PartnerActor,
  dateValue: string,
  db: PartnerSql = getPartnerDb(),
): Promise<RoomCoordinatorLiveProjection> {
  requireRoomsCoordinatorBoardFeature();
  requireRoomsModule(actor);
  await ensureRoomsSchema(db);
  await requireRoomManager(actor, db);
  const date = validDate(dateValue);
  const rows = await db.all<Row>(
    `SELECT reservation.id,
            reservation.booking_date,
            COALESCE(profile.display_name, reservation.display_name_snapshot) AS display_name,
            to_char(reservation.starts_at AT TIME ZONE 'America/Los_Angeles', 'HH24:MI') AS start_time,
            to_char(reservation.ends_at AT TIME ZONE 'America/Los_Angeles', 'HH24:MI') AS end_time,
            MAX(CASE reservation.purpose
              WHEN 'contact' THEN 'Contact study'
              WHEN 'new-member' THEN 'New member'
              WHEN 'group' THEN 'Group study'
              WHEN 'study-member' THEN 'Member study'
              WHEN 'meeting' THEN 'Meeting'
              WHEN 'other' THEN 'Other'
              ELSE 'Reserved'
            END) AS purpose_label,
            reservation.status,
            reservation.updated_at,
            COALESCE(
              jsonb_agg(
                jsonb_build_object(
                  'resourceType', allocation.resource_type,
                  'unitId', allocation.resource_unit_id,
                  'label', unit.label
                ) ORDER BY unit.sort_order, unit.unit_number
              ) FILTER (WHERE allocation.id IS NOT NULL),
              '[]'::JSONB
            ) AS allocations
       FROM rooms_reservations reservation
       LEFT JOIN partner_profiles profile ON profile.id = reservation.owner_user_id
       LEFT JOIN rooms_reservation_allocations allocation
         ON allocation.reservation_id = reservation.id AND allocation.active
       LEFT JOIN rooms_resource_units unit ON unit.id = allocation.resource_unit_id
      WHERE reservation.booking_date = ?::DATE
        AND reservation.status IN ('confirmed', 'pending_legacy', 'cancelled', 'declined')
      GROUP BY reservation.id, profile.display_name,
               reservation.display_name_snapshot, reservation.booking_date,
               reservation.starts_at, reservation.ends_at,
               reservation.status, reservation.updated_at
      ORDER BY reservation.starts_at, reservation.id`,
    [date],
  );
  return {
    date,
    lastUpdatedAt: latestUpdatedAt(rows),
    reservations: rows.map((row) => ({
      id: String(row.id),
      date,
      start: String(row.start_time),
      end: String(row.end_time),
      displayName: String(row.display_name ?? "Member reservation"),
      purposeLabel: String(row.purpose_label ?? "Reserved"),
      status: String(row.status) as RoomCoordinatorLiveProjection["reservations"][number]["status"],
      allocations: allocations(row.allocations).map((allocation) => ({
        resourceType: allocation.resourceType as RoomResourceType,
        unitId: String(allocation.unitId),
        label: String(allocation.label),
      })),
    })),
  };
}

/** Owner-only recent history; coordinator detail stays in the management view. */
export async function getRoomsHistoryProjection(
  actor: PartnerActor,
  db: PartnerSql = getPartnerDb(),
) {
  requireRoomsModule(actor);
  await ensureRoomsSchema(db);
  const rows = await ownedHistoryRows(db, actor.user.id);
  return {
    reservations: rows.map((row) => mapReservation(row, actor.user.id, "owner")),
  };
}

/** Two abbreviated updates for Member Home; no audit reasons or private notes. */
export async function getRoomsActivityProjection(
  actor: PartnerActor,
  db: PartnerSql = getPartnerDb(),
) {
  const history = await getRoomsHistoryProjection(actor, db);
  return {
    activity: history.reservations.slice(0, 2).map((reservation) => ({
      id: reservation.id,
      kind: reservation.status === "cancelled"
        ? "cancelled"
        : reservation.endedEarlyAt
          ? "ended_early"
          : "completed",
      date: reservation.date,
      start: reservation.start,
      end: reservation.end,
      resourceLabel: reservation.allocations[0]?.label ?? "Study Rooms resource",
      purpose: publicPurpose(reservation.purpose),
      occurredAt: reservation.endedEarlyAt ?? reservation.cancelledAt ?? reservation.createdAt,
    })),
  };
}

export async function listRoomCoordinators(
  actor: PartnerActor,
  db: PartnerSql = getPartnerDb(),
) {
  requireRoomsModule(actor);
  await ensureRoomsSchema(db);
  await requireRoomAdmin(actor, db);
  const rows = await db.all<Row>(
    `SELECT appointment.id, appointment.user_id, profile.display_name,
            appointment.started_at, appointment.ended_at,
            appointment.appointment_reason, appointment.ending_reason
       FROM rooms_coordinator_appointments appointment
       JOIN partner_profiles profile ON profile.id = appointment.user_id
      ORDER BY appointment.ended_at NULLS FIRST, profile.display_name, appointment.started_at`,
  );
  const candidates = await db.all<Row>(
    `SELECT profile.id, profile.display_name,
            EXISTS (
              SELECT 1 FROM rooms_coordinator_appointments appointment
               WHERE appointment.user_id = profile.id
                 AND appointment.started_at <= CURRENT_TIMESTAMP
                 AND appointment.ended_at IS NULL
            ) AS is_active_coordinator
       FROM partner_profiles profile
      WHERE profile.active = 1 AND profile.deleted_at IS NULL
      AND (
          EXISTS (SELECT 1 FROM partner_memberships m
                   WHERE m.user_id = profile.id AND m.active = 1)
          OR EXISTS (SELECT 1 FROM partner_global_role_appointments g
                      WHERE g.user_id = profile.id AND g.ended_at IS NULL)
          OR EXISTS (SELECT 1 FROM partner_scoped_role_appointments sr
                      WHERE sr.user_id = profile.id AND sr.ended_at IS NULL)
          OR EXISTS (SELECT 1 FROM worship_department_memberships w
                      WHERE w.user_id = profile.id AND w.ended_at IS NULL)
        )
      ORDER BY CASE profile.member_title
                 WHEN 'pastor' THEN 1 WHEN 'elder' THEN 2
                 WHEN 'missionary' THEN 3 WHEN 'deacon' THEN 4 ELSE 5
               END,
               profile.display_name, profile.id`,
  );
  return {
    coordinators: rows.map((row) => ({
    id: String(row.id),
    userId: String(row.user_id),
    displayName: String(row.display_name),
    startedAt: iso(row.started_at),
    endedAt: row.ended_at ? iso(row.ended_at) : null,
    appointmentReason: row.appointment_reason ? String(row.appointment_reason) : "",
    endingReason: row.ending_reason ? String(row.ending_reason) : "",
    })),
    candidates: candidates.map((row) => ({
      id: String(row.id),
      displayName: String(row.display_name),
      isActiveCoordinator: truthy(row.is_active_coordinator),
    })),
  };
}

export async function appointRoomCoordinator(
  actor: PartnerActor,
  input: Row,
  db: PartnerSql = getPartnerDb(),
) {
  requireRoomsModule(actor);
  await ensureRoomsSchema(db);
  await requireRoomAdmin(actor, db);
  const userId = text(input.userId, "Member account", 80);
  const reason = text(input.reason, "Appointment reason", 500, false) || null;
  return db.transaction(async (tx) => {
    const profile = await tx.get<Row>(
      "SELECT id, display_name FROM partner_profiles WHERE id = ? AND active = 1",
      [userId],
    );
    if (!profile) throw new RoomsDataError("account_not_found", "The selected LV Zion account is not active.", 404);
    const existing = await tx.get<Row>(
      "SELECT id FROM rooms_coordinator_appointments WHERE user_id = ? AND ended_at IS NULL FOR UPDATE",
      [userId],
    );
    if (existing) throw new RoomsDataError("already_coordinator", "This member is already a Room Coordinator.", 409);
    const appointmentId = newId("rcor");
    await tx.run(
      `INSERT INTO rooms_coordinator_appointments
        (id, user_id, appointed_by_user_id, appointment_reason)
       VALUES (?, ?, ?, ?)`,
      [appointmentId, userId, actor.user.id, reason],
    );
    await audit(tx, {
      actorUserId: actor.user.id,
      action: "coordinator_appointed",
      resourceType: "coordinator_appointment",
      resourceId: appointmentId,
      after: { userId, displayName: profile.display_name },
      reason,
    });
    return { id: appointmentId, userId, displayName: String(profile.display_name) };
  });
}

export async function endRoomCoordinatorAppointment(
  actor: PartnerActor,
  appointmentIdValue: string,
  input: Row,
  db: PartnerSql = getPartnerDb(),
) {
  requireRoomsModule(actor);
  await ensureRoomsSchema(db);
  await requireRoomAdmin(actor, db);
  const appointmentId = text(appointmentIdValue, "Coordinator appointment", 80);
  const reason = text(input.reason, "Ending reason", 500, false) || null;
  return db.transaction(async (tx) => {
    const appointment = await tx.get<Row>(
      "SELECT id, user_id, ended_at FROM rooms_coordinator_appointments WHERE id = ? FOR UPDATE",
      [appointmentId],
    );
    if (!appointment) throw new RoomsDataError("not_found", "Room Coordinator appointment not found.", 404);
    if (appointment.ended_at) return { id: appointmentId, ended: true };
    await tx.run(
      `UPDATE rooms_coordinator_appointments
          SET ended_at = CURRENT_TIMESTAMP, ended_by_user_id = ?, ending_reason = ?
        WHERE id = ? AND ended_at IS NULL`,
      [actor.user.id, reason, appointmentId],
    );
    await audit(tx, {
      actorUserId: actor.user.id,
      action: "coordinator_ended",
      resourceType: "coordinator_appointment",
      resourceId: appointmentId,
      before: { userId: appointment.user_id, active: true },
      after: { userId: appointment.user_id, active: false },
      reason,
    });
    return { id: appointmentId, ended: true };
  });
}

export async function getPublicRoomTvSnapshot(
  dateValue: string,
  db: PartnerSql = getPartnerDb(),
) {
  await ensureRoomsSchema(db);
  const date = validDate(dateValue);
  if (!upcomingRoomDates().includes(date)) {
    throw new RoomsDataError("invalid_date", "Choose the upcoming Tuesday or Saturday.");
  }
  const rows = await db.all<Row>(
    `SELECT allocation.resource_unit_id,
            to_char(reservation.starts_at AT TIME ZONE 'America/Los_Angeles', 'HH24:MI') AS start_time,
            to_char(reservation.ends_at AT TIME ZONE 'America/Los_Angeles', 'HH24:MI') AS end_time,
            reservation.updated_at
       FROM rooms_reservation_allocations allocation
       JOIN rooms_reservations reservation ON reservation.id = allocation.reservation_id
      WHERE reservation.booking_date = ?::DATE
        AND reservation.status = 'confirmed'
        AND allocation.active
        AND allocation.resource_type = 'room'
      ORDER BY allocation.resource_unit_id, reservation.starts_at`,
    [date],
  );
  const holdRows = await db.all<Row>(
    `SELECT resource_unit_id, active,
            to_char(starts_at AT TIME ZONE 'America/Los_Angeles', 'HH24:MI') AS start_time,
            to_char(ends_at AT TIME ZONE 'America/Los_Angeles', 'HH24:MI') AS end_time,
            GREATEST(created_at, ended_at) AS updated_at
       FROM rooms_resource_holds
      WHERE booking_date = ?::DATE AND resource_type = 'room'
      ORDER BY starts_at, resource_unit_id, id
      LIMIT 500`,
    [date],
  );
  const holds = holdRows.filter((row) => truthy(row.active));
  return {
    date,
    lastUpdatedAt: latestUpdatedAt([...rows, ...holdRows]),
    reservations: [
      ...rows.map((row) => {
        return {
        unitId: String(row.resource_unit_id),
        start: String(row.start_time),
        end: String(row.end_time),
        status: "reserved" as const,
        // Public visitors receive occupancy only. Keep the legacy `name` and
        // `purpose` keys for the lobby client, but both are deliberately
        // generic so no member identity or study context crosses the boundary.
        name: "Reserved",
        purpose: "Reserved",
        };
      }),
      ...holds.map((hold) => ({
        unitId: String(hold.resource_unit_id),
        start: String(hold.start_time),
        end: String(hold.end_time),
        status: "reserved" as const,
        name: "Reserved",
        purpose: "Reserved",
      })),
    ],
  };
}

/** Public scheduler projection: every resource is generic, with no identity or purpose. */
export async function getPublicRoomsProjection(
  dateValue: string,
  db: PartnerSql = getPartnerDb(),
) {
  await ensureRoomsSchema(db);
  const date = validDate(dateValue);
  if (!upcomingRoomDates().includes(date)) {
    throw new RoomsDataError("invalid_date", "Choose the upcoming Tuesday or Saturday.");
  }
  const units = await activeRoomUnits(db);
  const rows = await publicReservationRows(db, date);
  const holdRows = await db.all<Row>(
    `SELECT hold.id, hold.resource_type, hold.resource_unit_id,
            hold.active,
            to_char(hold.starts_at AT TIME ZONE 'America/Los_Angeles', 'HH24:MI') AS start_time,
            to_char(hold.ends_at AT TIME ZONE 'America/Los_Angeles', 'HH24:MI') AS end_time,
            unit.label AS unit_label, hold.created_at, hold.ended_at,
            GREATEST(hold.created_at, hold.ended_at) AS updated_at
       FROM rooms_resource_holds hold
       JOIN rooms_resource_units unit
         ON unit.id = hold.resource_unit_id
        AND unit.resource_type = hold.resource_type
      WHERE hold.booking_date = ?::DATE
      ORDER BY hold.starts_at, hold.resource_unit_id, hold.id
      LIMIT 500`,
    [date],
  );
  const holds = holdRows.filter((row) => truthy(row.active));
  const blocks = await db.all<Row>(
    `SELECT to_char(starts_at AT TIME ZONE 'America/Los_Angeles', 'HH24:MI') AS start_time,
            to_char(ends_at AT TIME ZONE 'America/Los_Angeles', 'HH24:MI') AS end_time,
            updated_at
       FROM rooms_schedule_blocks
      WHERE booking_date = ?::DATE AND active
      ORDER BY starts_at, id`,
    [date],
  );
  return {
    date,
    lastUpdatedAt: latestUpdatedAt([...rows, ...blocks, ...holdRows]),
    eligibleDates: upcomingRoomDates(),
    units,
    services: roomServiceBlocks(date),
    closures: blocks.map((row) => ({
      start: String(row.start_time),
      end: String(row.end_time),
      label: "Unavailable",
    })),
    reservations: [
      ...rows.flatMap((row) => allocations(row.allocations).map((allocation) => ({
      id: String(row.id),
      date,
      start: String(row.start_time),
      end: String(row.end_time),
      status: "reserved" as const,
      displayName: "Reserved",
      purpose: "Reserved",
      allocation: {
        resourceType: allocation.resourceType as RoomResourceType,
        unitId: String(allocation.unitId),
        label: String(allocation.label),
      },
      }))),
      ...holds.map((hold) => ({
        id: `hold_${String(hold.id)}`,
        date,
        start: String(hold.start_time),
        end: String(hold.end_time),
        status: "reserved" as const,
        displayName: "Reserved",
        purpose: "Reserved",
        allocation: {
          resourceType: String(hold.resource_type) as RoomResourceType,
          unitId: String(hold.resource_unit_id),
          label: String(hold.unit_label),
        },
      })),
    ],
  };
}

// The lobby feed intentionally remains room-only; the scheduler projection
// above is the broader public contract.
export const getMemberRoomsProjection = getRoomsSnapshot;
export const getCoordinatorRoomsProjection = getRoomsManagementSnapshot;
