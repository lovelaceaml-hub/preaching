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
  roomServiceBlocks,
  upcomingRoomDates,
} from "./policy";
import { isRoomsMemberBookingEnabled } from "./flags";
import {
  ROOM_RESOURCE_TYPES,
  RoomsDataError,
  type RoomFeatureTag,
  type RoomActivityUpdate,
  type RoomProjection,
  type RoomPurpose,
  type RoomResourceType,
} from "./types";

type Row = Record<string, unknown>;
const REQUIRED_ROOMS_SCHEMA_VERSION = 1039;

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

function stringArray(value: unknown): string[] {
  if (Array.isArray(value)) return value.map(String);
  if (typeof value === "string") {
    try {
      const parsed = JSON.parse(value);
      return Array.isArray(parsed) ? parsed.map(String) : [];
    } catch {
      return [];
    }
  }
  return [];
}

function requireRoomsModule(actor: PartnerActor): void {
  if (!actor.modules.rooms) {
    throw new RoomsDataError(
      "account_not_included",
      "Study Rooms isn’t on your account yet. Ask your coordinator to add you.",
      403,
    );
  }
}

function requireRoomsMemberBookingFeature(): void {
  if (!isRoomsMemberBookingEnabled()) {
    throw new RoomsDataError("not_found", "Resource not found.", 404);
  }
}

/**
 * Every Study Rooms read re-checks this migration. Only a POSITIVE result is
 * cached — an applied migration is never unapplied, but a missing one arrives
 * during the window between a deploy and the migration run, and re-probing
 * until then lets the module come up on its own instead of after a redeploy.
 */
let roomsSchemaReady = false;

export function resetRoomsSchemaCacheForTests(): void {
  roomsSchemaReady = false;
}

async function ensureRoomsSchema(db: PartnerSql): Promise<void> {
  if (db.dialect !== "postgres") {
    throw new Error("Study Rooms requires the shared PostgreSQL database; SQLite is not supported.");
  }
  if (roomsSchemaReady) return;
  const migration = await db.get<Row>(
    "SELECT version FROM partner_schema_migrations WHERE version = ?",
    [REQUIRED_ROOMS_SCHEMA_VERSION],
  );
  if (!migration) throw new Error(`Study Rooms database migration ${REQUIRED_ROOMS_SCHEMA_VERSION} is required.`);
  roomsSchemaReady = true;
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

async function scheduleDayLock(db: PartnerSql, date: string): Promise<void> {
  await advisoryLock(db, `rooms-schedule:${date}`);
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

function parseBookingInput(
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

async function ensureScheduleIsOpen(
  db: PartnerSql,
  date: string,
  start: string,
  end: string,
): Promise<void> {
  const block = await db.get<Row>(
    `SELECT block_type, label
       FROM rooms_schedule_blocks
      WHERE booking_date = ?::DATE
        AND active
        AND starts_at < ((?::DATE + ?::TIME) AT TIME ZONE 'America/Los_Angeles')
        AND ends_at > ((?::DATE + ?::TIME) AT TIME ZONE 'America/Los_Angeles')
      ORDER BY starts_at, id
      LIMIT 1`,
    [date, date, end, date, start],
  );
  if (block) {
    const label = String(block.label ?? "").trim();
    throw new RoomsDataError(
      "schedule_blocked",
      label ? `This time is unavailable: ${label}.` : "This time is unavailable.",
      409,
      { blockType: String(block.block_type ?? "closure") },
    );
  }
}

async function featureTagsForUnits(
  db: PartnerSql,
  unitIds: readonly string[],
): Promise<Map<string, RoomFeatureTag[]>> {
  const result = new Map<string, RoomFeatureTag[]>();
  if (unitIds.length === 0) return result;
  const rows = await db.all<Row>(
    `SELECT resource_unit_id, feature_key, feature_value, feature_label
       FROM rooms_resource_feature_tags
      WHERE resource_unit_id = ANY(?::TEXT[])
      ORDER BY resource_unit_id, feature_key`,
    [unitIds],
  );
  for (const row of rows) {
    const unitId = String(row.resource_unit_id);
    const list = result.get(unitId) ?? [];
    list.push({
      key: String(row.feature_key),
      value: String(row.feature_value),
      label: String(row.feature_label),
    });
    result.set(unitId, list);
  }
  return result;
}

async function activeRoomUnits(db: PartnerSql) {
  const rows = await db.all<Row>(
    `SELECT id, resource_type, unit_number, label
       FROM rooms_resource_units WHERE active
      ORDER BY CASE resource_type WHEN 'room' THEN 1 WHEN 'whiteboard' THEN 2 ELSE 3 END,
               sort_order, unit_number`,
  );
  const featureTags = await featureTagsForUnits(db, rows.map((row) => String(row.id)));
  return rows.map((unit) => ({
    id: String(unit.id),
    resourceType: unit.resource_type as RoomResourceType,
    unitNumber: Number(unit.unit_number),
    label: String(unit.label),
    features: featureTags.get(String(unit.id)) ?? [],
  }));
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
    preferredUnitId?: string | null;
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
       preferred_unit_id, legacy_bundle,
       purpose, purpose_details, status, source, created_by_user_id,
       decided_at, decided_by_user_id)
     VALUES (
       ?, ?, ?, ?::DATE,
       ((?::DATE + ?::TIME) AT TIME ZONE 'America/Los_Angeles'),
       ((?::DATE + ?::TIME) AT TIME ZONE 'America/Los_Angeles'),
       ((?::DATE + ?::TIME) AT TIME ZONE 'America/Los_Angeles'),
       ?::TEXT[], ?, FALSE, ?, ?, 'confirmed', ?, ?, CURRENT_TIMESTAMP, ?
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
      input.preferredUnitId ?? null,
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

function mapReservation(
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
  const rows = await reservationRows(db, date, ["confirmed", "pending_legacy", "cancelled"]);
  const scheduleBlocks = await db.all<Row>(
    `SELECT to_char(starts_at AT TIME ZONE 'America/Los_Angeles', 'HH24:MI') AS start_time,
            to_char(ends_at AT TIME ZONE 'America/Los_Angeles', 'HH24:MI') AS end_time,
            label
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
    eligibleDates: upcomingRoomDates(),
    capabilities,
    units,
    services: roomServiceBlocks(date),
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
  requireRoomsModule(actor);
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
  requireRoomsModule(actor);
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
    return { id: reservationId, status: "confirmed" as const, end: requestedEnd };
  });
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
  const rows = await reservationRows(db, date, ["confirmed"]);
  const blocks = await db.all<Row>(
    `SELECT to_char(starts_at AT TIME ZONE 'America/Los_Angeles', 'HH24:MI') AS start_time,
            to_char(ends_at AT TIME ZONE 'America/Los_Angeles', 'HH24:MI') AS end_time
       FROM rooms_schedule_blocks
      WHERE booking_date = ?::DATE AND active
      ORDER BY starts_at, id`,
    [date],
  );
  return {
    date,
    eligibleDates: upcomingRoomDates(),
    units,
    services: roomServiceBlocks(date),
    closures: blocks.map((row) => ({
      start: String(row.start_time),
      end: String(row.end_time),
      label: "Unavailable",
    })),
    reservations: rows.flatMap((row) => allocations(row.allocations).map((allocation) => ({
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
  };
}

// The lobby feed intentionally remains room-only; the scheduler projection
// above is the broader public contract.
export const getMemberRoomsProjection = getRoomsSnapshot;
export const getCoordinatorRoomsProjection = getRoomsManagementSnapshot;
