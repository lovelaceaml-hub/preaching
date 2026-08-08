import { getPartnerDb, type PartnerSql } from "@/lib/partner/db";
import { newId } from "@/lib/partner/crypto";
import type { PartnerActor } from "@/lib/partner/types";

import { getRoomCapabilities, requireRoomAdmin, requireRoomManager } from "./authorization";
import { decryptRoomNote, encryptRoomNote } from "./crypto";
import {
  longestShorterEnding,
  publicPurpose,
  publicRoomName,
  roomBookingError,
  roomEarlyEndError,
  roomPurpose,
  roomResourceType,
  upcomingRoomDates,
} from "./policy";
import {
  ROOM_RESOURCE_TYPES,
  RoomsDataError,
  type RoomPurpose,
  type RoomResourceType,
} from "./types";

type Row = Record<string, unknown>;
const REQUIRED_ROOMS_SCHEMA_VERSION = 1026;

function truthy(value: unknown): boolean {
  return value === true || value === 1 || value === "1";
}

function iso(value: unknown): string {
  return new Date(String(value)).toISOString();
}

function dateOnly(value: unknown): string {
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  const raw = String(value ?? "");
  if (/^\d{4}-\d{2}-\d{2}/.test(raw)) return raw.slice(0, 10);
  const parsed = new Date(raw);
  return Number.isNaN(parsed.getTime()) ? raw : parsed.toISOString().slice(0, 10);
}

function text(value: unknown, label: string, maximum: number, required = true): string {
  const result = typeof value === "string" ? value.trim() : "";
  if (required && !result) throw new RoomsDataError("invalid_request", `${label} is required.`);
  if (result.length > maximum) throw new RoomsDataError("invalid_request", `${label} is too long.`);
  return result;
}

function validDate(value: unknown): string {
  return text(value, "Date", 10);
}

/**
 * Open sign-up (2026-08-07) means a session no longer implies membership.
 * Study Rooms stays where it has always effectively been — behind a placement
 * someone with authority made — until Section 4's per-app grants replace this
 * check. Before open sign-up an unplaced account could not sign in at all, so
 * this preserves exactly the set of people who could already reach Rooms.
 */
function requireCommunityStanding(actor: PartnerActor): void {
  if (!actor.communityStanding && !actor.isAppAdmin) {
    throw new RoomsDataError(
      "account_not_included",
      "Study Rooms isn’t on your account yet. Ask your coordinator to add you.",
      403,
    );
  }
}

async function ensureRoomsSchema(db: PartnerSql): Promise<void> {
  if (db.dialect !== "postgres") {
    throw new Error("Study Rooms requires the shared PostgreSQL database; SQLite is not supported.");
  }
  const migration = await db.get<Row>(
    "SELECT version FROM partner_schema_migrations WHERE version = ?",
    [REQUIRED_ROOMS_SCHEMA_VERSION],
  );
  if (!migration) throw new Error(`Study Rooms database migration ${REQUIRED_ROOMS_SCHEMA_VERSION} is required.`);
}

async function audit(
  db: PartnerSql,
  input: {
    actorUserId?: string | null;
    action: string;
    resourceType: string;
    resourceId?: string | null;
    before?: unknown;
    after?: unknown;
    reason?: string | null;
  },
): Promise<void> {
  await db.run(
    `INSERT INTO rooms_audit_events
      (id, actor_user_id, action, resource_type, resource_id,
       before_json, after_json, reason)
     VALUES (?, ?, ?, ?, ?, ?::JSONB, ?::JSONB, ?)`,
    [
      newId("raud"),
      input.actorUserId ?? null,
      input.action,
      input.resourceType,
      input.resourceId ?? null,
      input.before === undefined ? null : JSON.stringify(input.before),
      input.after === undefined ? null : JSON.stringify(input.after),
      input.reason ?? null,
    ],
  );
}

async function advisoryLock(db: PartnerSql, key: string): Promise<void> {
  await db.run("SELECT pg_advisory_xact_lock(hashtext(?))", [key]);
}

function parseResourceTypes(value: unknown): RoomResourceType[] {
  if (!Array.isArray(value)) throw new RoomsDataError("invalid_request", "Choose at least one resource.");
  const types = [...new Set(value.map(roomResourceType))];
  if (types.some((type) => type === null) || types.length < 1 || types.length > 3) {
    throw new RoomsDataError("invalid_request", "Choose a study room, whiteboard, or TV.");
  }
  return (types as RoomResourceType[]).sort(
    (left, right) => ROOM_RESOURCE_TYPES.indexOf(left) - ROOM_RESOURCE_TYPES.indexOf(right),
  );
}

function parseBookingInput(input: Row, options: { multiple?: boolean; privateNote?: boolean } = {}) {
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
  if (!options.multiple && purpose === "blocked") {
    throw new RoomsDataError("invalid_request", "Reserved holds may be added only by a Room Coordinator.");
  }
  const purposeDetails = text(input.purposeDetails, "Purpose details", 240, false);
  if (purpose === "other" && !purposeDetails) {
    throw new RoomsDataError("invalid_request", "Purpose details are required.");
  }
  const privateNote = options.privateNote
    ? text(input.privateNote, "Private note", 1000, false)
    : "";
  return {
    date,
    start,
    end,
    resourceTypes,
    purpose,
    purposeDetails: purposeDetails || null,
    privateNote,
  };
}

async function unitsForType(db: PartnerSql, type: RoomResourceType): Promise<Row[]> {
  return db.all<Row>(
    `SELECT id, resource_type, unit_number, label
       FROM rooms_resource_units
      WHERE resource_type = ? AND active
      ORDER BY sort_order, unit_number, id`,
    [type],
  );
}

async function overlappingAllocations(
  db: PartnerSql,
  type: RoomResourceType,
  date: string,
  start: string,
  end: string,
  excludeReservationId: string | null = null,
): Promise<Row[]> {
  return db.all<Row>(
    `SELECT allocation.resource_unit_id, allocation.resource_type,
            to_char(allocation.starts_at AT TIME ZONE 'America/Los_Angeles', 'HH24:MI') AS start,
            to_char(allocation.ends_at AT TIME ZONE 'America/Los_Angeles', 'HH24:MI') AS end
       FROM rooms_reservation_allocations allocation
      WHERE allocation.active
        AND allocation.resource_type = ?
        AND allocation.starts_at < ((?::DATE + ?::TIME) AT TIME ZONE 'America/Los_Angeles')
        AND allocation.ends_at > ((?::DATE + ?::TIME) AT TIME ZONE 'America/Los_Angeles')
        AND (?::TEXT IS NULL OR allocation.reservation_id <> ?)`,
    [type, date, end, date, start, excludeReservationId, excludeReservationId],
  );
}

async function assignUnit(
  db: PartnerSql,
  type: RoomResourceType,
  date: string,
  start: string,
  end: string,
  preferredUnitId: string | null = null,
  excludeReservationId: string | null = null,
): Promise<{ unitId: string | null; suggestedEnd: string | null }> {
  const units = await unitsForType(db, type);
  const overlaps = await overlappingAllocations(db, type, date, start, end, excludeReservationId);
  const occupied = new Set(overlaps.map((row) => String(row.resource_unit_id)));
  const selected = preferredUnitId
    ? units.find((unit) => unit.id === preferredUnitId && !occupied.has(String(unit.id)))
    : units.find((unit) => !occupied.has(String(unit.id)));
  return {
    unitId: selected ? String(selected.id) : null,
    suggestedEnd: selected
      ? null
      : longestShorterEnding(
          type,
          start,
          end,
          units.map((unit) => String(unit.id)),
          overlaps.map((row) => ({
            resourceType: row.resource_type as RoomResourceType,
            resourceUnitId: String(row.resource_unit_id),
            start: String(row.start),
            end: String(row.end),
          })),
        ),
  };
}

async function insertReservation(
  db: PartnerSql,
  input: {
    id: string;
    ownerUserId: string | null;
    displayName: string;
    date: string;
    start: string;
    end: string;
    resourceTypes: RoomResourceType[];
    purpose: RoomPurpose;
    purposeDetails: string | null;
    source: "member" | "coordinator";
    actorUserId: string;
    allocationIds: Array<{ type: RoomResourceType; unitId: string }>;
    privateNote?: string;
  },
): Promise<void> {
  await db.run(
    `INSERT INTO rooms_reservations
      (id, owner_user_id, display_name_snapshot, booking_date,
       starts_at, ends_at, original_ends_at, requested_resource_types,
       purpose, purpose_details, status, source, created_by_user_id,
       decided_at, decided_by_user_id)
     VALUES (
       ?, ?, ?, ?::DATE,
       ((?::DATE + ?::TIME) AT TIME ZONE 'America/Los_Angeles'),
       ((?::DATE + ?::TIME) AT TIME ZONE 'America/Los_Angeles'),
       ((?::DATE + ?::TIME) AT TIME ZONE 'America/Los_Angeles'),
       ?::TEXT[], ?, ?, 'confirmed', ?, ?, CURRENT_TIMESTAMP, ?
     )`,
    [
      input.id,
      input.ownerUserId,
      input.displayName,
      input.date,
      input.date,
      input.start,
      input.date,
      input.end,
      input.date,
      input.end,
      input.resourceTypes,
      input.purpose,
      input.purposeDetails,
      input.source,
      input.actorUserId,
      input.actorUserId,
    ],
  );
  for (const allocation of input.allocationIds) {
    await db.run(
      `INSERT INTO rooms_reservation_allocations
        (id, reservation_id, resource_unit_id, resource_type, starts_at, ends_at)
       VALUES (?, ?, ?, ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP + INTERVAL '30 minutes')`,
      [newId("ralc"), input.id, allocation.unitId, allocation.type],
    );
  }
  if (input.privateNote) {
    const encrypted = encryptRoomNote(input.privateNote, input.id);
    await db.run(
      `INSERT INTO rooms_private_notes
        (reservation_id, encrypted_payload, encryption_iv,
         encryption_auth_tag, encryption_key_version, updated_by_user_id)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [
        input.id,
        encrypted.ciphertext,
        encrypted.iv,
        encrypted.authTag,
        encrypted.keyVersion,
        input.actorUserId,
      ],
    );
  }
}

export async function createRoomReservation(
  actor: PartnerActor,
  rawInput: Row,
  db: PartnerSql = getPartnerDb(),
) {
  await ensureRoomsSchema(db);
  requireCommunityStanding(actor);
  const input = parseBookingInput(rawInput);
  return db.transaction(async (tx) => {
    await advisoryLock(tx, `rooms-member:${actor.user.id}:${input.date}`);
    const count = await tx.get<Row>(
      `SELECT COUNT(*)::INTEGER AS count
         FROM rooms_reservations
        WHERE owner_user_id = ? AND booking_date = ?::DATE
          AND status IN ('confirmed', 'pending_legacy')`,
      [actor.user.id, input.date],
    );
    if (Number(count?.count ?? 0) >= 4) {
      throw new RoomsDataError(
        "daily_limit",
        "You already have four reservations for this day. Ask a Room Coordinator if you need another.",
        429,
      );
    }
    const type = input.resourceTypes[0];
    await advisoryLock(tx, `rooms-capacity:${input.date}:${type}`);
    const assignment = await assignUnit(tx, type, input.date, input.start, input.end);
    if (!assignment.unitId) {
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
        unitIds: [assignment.unitId],
        purpose: input.purpose,
        ownerUserId: actor.user.id,
      },
    });
    return {
      id: reservationId,
      status: "confirmed" as const,
      assignment: { resourceType: type, unitId: assignment.unitId },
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

function mapReservation(row: Row, userId: string, includePrivate = false) {
  return {
    id: String(row.id),
    date: dateOnly(row.booking_date),
    start: String(row.start_time),
    end: String(row.end_time),
    originalEnd: String(row.original_end_time),
    displayName: String(row.display_name),
    purpose: row.purpose as RoomPurpose,
    ...(includePrivate ? { purposeDetails: row.purpose_details ? String(row.purpose_details) : "" } : {}),
    status: String(row.status),
    isMine: row.owner_user_id === userId,
    ownerUserId: includePrivate && row.owner_user_id ? String(row.owner_user_id) : undefined,
    allocations: allocations(row.allocations).map((allocation) => ({
      resourceType: allocation.resourceType,
      unitId: allocation.unitId,
      label: allocation.label,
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
            reservation.purpose, reservation.purpose_details, reservation.status,
            reservation.ended_early_at, reservation.cancelled_at,
            reservation.created_at, reservation.version,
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

export async function getRoomsSnapshot(
  actor: PartnerActor,
  dateValue: string,
  db: PartnerSql = getPartnerDb(),
) {
  await ensureRoomsSchema(db);
  requireCommunityStanding(actor);
  const date = validDate(dateValue);
  if (!upcomingRoomDates().includes(date)) {
    throw new RoomsDataError("invalid_date", "Choose the upcoming Tuesday or Saturday.");
  }
  const capabilities = await getRoomCapabilities(actor.user.id, db);
  const units = await db.all<Row>(
    `SELECT id, resource_type, unit_number, label
       FROM rooms_resource_units WHERE active
      ORDER BY CASE resource_type WHEN 'room' THEN 1 WHEN 'whiteboard' THEN 2 ELSE 3 END,
               sort_order, unit_number`,
  );
  const rows = await reservationRows(db, date, ["confirmed", "pending_legacy", "cancelled"]);
  const allUpcomingRows: Row[] = [];
  for (const eligibleDate of upcomingRoomDates()) {
    allUpcomingRows.push(...await reservationRows(
      db,
      eligibleDate,
      ["confirmed", "pending_legacy", "cancelled"],
    ));
  }
  return {
    date,
    eligibleDates: upcomingRoomDates(),
    capabilities,
    units: units.map((unit) => ({
      id: String(unit.id),
      resourceType: unit.resource_type as RoomResourceType,
      unitNumber: Number(unit.unit_number),
      label: String(unit.label),
    })),
    schedule: rows
      .filter((row) => row.status === "confirmed")
      .map((row) => mapReservation(row, actor.user.id)),
    myReservations: allUpcomingRows
      .filter((row) => row.owner_user_id === actor.user.id)
      .map((row) => mapReservation(row, actor.user.id, true)),
  };
}

async function lockedReservation(db: PartnerSql, reservationId: string): Promise<Row> {
  const row = await db.get<Row>(
    `SELECT reservation.*,
            to_char(reservation.booking_date, 'YYYY-MM-DD') AS booking_date_text,
            to_char(reservation.starts_at AT TIME ZONE 'America/Los_Angeles', 'HH24:MI') AS start_time,
            to_char(reservation.ends_at AT TIME ZONE 'America/Los_Angeles', 'HH24:MI') AS end_time,
            to_char(reservation.original_ends_at AT TIME ZONE 'America/Los_Angeles', 'HH24:MI') AS original_end_time
       FROM rooms_reservations reservation
      WHERE reservation.id = ? FOR UPDATE`,
    [reservationId],
  );
  if (!row) throw new RoomsDataError("not_found", "Reservation not found.", 404);
  return row;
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
  await ensureRoomsSchema(db);
  const reservationId = text(reservationIdValue, "Reservation ID", 80);
  if (options.manager) {
    await requireRoomManager(actor, db);
  }
  return db.transaction(async (tx) => {
    const row = await lockedReservation(tx, reservationId);
    if (!options.manager) requireOwner(row, actor);
    if (row.status === "cancelled") return { id: reservationId, status: "cancelled" as const };
    if (!['confirmed', 'pending_legacy'].includes(String(row.status))) {
      throw new RoomsDataError("not_active", "This reservation is no longer active.", 409);
    }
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
    return { id: reservationId, status: "cancelled" as const };
  });
}

export async function endRoomReservationEarly(
  actor: PartnerActor,
  reservationIdValue: string,
  requestedEndValue: unknown,
  options: { manager?: boolean } = {},
  db: PartnerSql = getPartnerDb(),
) {
  await ensureRoomsSchema(db);
  const reservationId = text(reservationIdValue, "Reservation ID", 80);
  const requestedEnd = text(requestedEndValue, "Ending time", 5);
  if (options.manager) {
    await requireRoomManager(actor, db);
  }
  return db.transaction(async (tx) => {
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
    await advisoryLock(tx, `rooms-reservation:${reservationId}`);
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
    return { id: reservationId, status: "confirmed" as const, end: requestedEnd };
  });
}

export async function createManagedRoomReservation(
  actor: PartnerActor,
  rawInput: Row,
  db: PartnerSql = getPartnerDb(),
) {
  await ensureRoomsSchema(db);
  await requireRoomManager(actor, db);
  const input = parseBookingInput(rawInput, { multiple: true, privateNote: true });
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
  return db.transaction(async (tx) => {
    const chosen: Array<{ type: RoomResourceType; unitId: string }> = [];
    for (const type of input.resourceTypes) {
      await advisoryLock(tx, `rooms-capacity:${input.date}:${type}`);
      const preferred = typeof requestedUnits[type] === "string" ? String(requestedUnits[type]) : null;
      const assignment = await assignUnit(tx, type, input.date, input.start, input.end, preferred);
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
    const reservationId = newId("rrsv");
    await insertReservation(tx, {
      id: reservationId,
      ownerUserId,
      displayName,
      ...input,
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
  await ensureRoomsSchema(db);
  await requireRoomManager(actor, db);
  const reservationId = text(reservationIdValue, "Reservation ID", 80);
  return db.transaction(async (tx) => {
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
      let assignment = await assignUnit(tx, type, date, start, end, previous?.unitId ?? null, reservationId);
      // A previous source assignment is a preference, never an authority. If
      // another confirmed reservation now occupies it, use any open unit.
      if (!assignment.unitId && previous) {
        assignment = await assignUnit(tx, type, date, start, end, null, reservationId);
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
              SET resource_unit_id = ?, starts_at = CURRENT_TIMESTAMP,
                  ends_at = CURRENT_TIMESTAMP + INTERVAL '30 minutes'
            WHERE id = ? AND reservation_id = ?`,
          [allocation.unitId, previous.id, reservationId],
        );
      } else {
        await tx.run(
          `INSERT INTO rooms_reservation_allocations
            (id, reservation_id, resource_unit_id, resource_type, starts_at, ends_at)
           VALUES (?, ?, ?, ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP + INTERVAL '30 minutes')`,
          [newId("ralc"), reservationId, allocation.unitId, allocation.type],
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
  await ensureRoomsSchema(db);
  await requireRoomManager(actor, db);
  const date = validDate(dateValue);
  const rows = await reservationRows(db, date, ["confirmed", "pending_legacy", "cancelled", "declined"]);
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
    reservations: rows.map((row) => ({
      ...mapReservation(row, actor.user.id, true),
      privateNote: notes.get(String(row.id)) ?? "",
    })),
    members: members.map((row) => ({
      id: String(row.id),
      displayName: String(row.display_name),
    })),
  };
}

export async function listRoomCoordinators(
  actor: PartnerActor,
  db: PartnerSql = getPartnerDb(),
) {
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
            COALESCE(profile.display_name, reservation.display_name_snapshot) AS display_name,
            reservation.purpose
       FROM rooms_reservation_allocations allocation
       JOIN rooms_reservations reservation ON reservation.id = allocation.reservation_id
       LEFT JOIN partner_profiles profile ON profile.id = reservation.owner_user_id
      WHERE reservation.booking_date = ?::DATE
        AND reservation.status = 'confirmed'
        AND allocation.active
        AND allocation.resource_type = 'room'
      ORDER BY allocation.resource_unit_id, reservation.starts_at`,
    [date],
  );
  return {
    date,
    reservations: rows.map((row) => {
      const purpose = row.purpose as RoomPurpose;
      const blocked = purpose === "blocked";
      return {
        unitId: String(row.resource_unit_id),
        start: String(row.start_time),
        end: String(row.end_time),
        name: blocked ? "Reserved" : publicRoomName(row.display_name),
        purpose: publicPurpose(purpose),
      };
    }),
  };
}
