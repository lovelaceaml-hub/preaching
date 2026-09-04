import { getPartnerDb, type PartnerSql } from "@/lib/partner/db";
import { newId } from "@/lib/partner/crypto";
import { requireModuleAccess } from "@/lib/partner/auth-policy";
import { PartnerError, type PartnerActor } from "@/lib/partner/types";

import { encryptRoomNote } from "./crypto";
import { isRoomsPriorityWorkflowEnabled } from "./flags";
import { longestShorterEnding, roomResourceType } from "./policy";
import {
  ROOM_RESOURCE_TYPES,
  RoomsDataError,
  type RoomFeatureTag,
  type RoomPurpose,
  type RoomResourceType,
} from "./types";

/**
 * Shared Study Rooms database internals.
 *
 * These helpers live outside `service.ts` so the Section 4 priority override
 * engine reuses the exact locking order, capacity assignment, and audit shape
 * that ordinary booking uses. A second copy is how the two surfaces would start
 * disagreeing about what a free unit is.
 */

export type Row = Record<string, unknown>;

export const REQUIRED_ROOMS_SCHEMA_VERSION = 1041;

export function truthy(value: unknown): boolean {
  return value === true || value === 1 || value === "1";
}

export function iso(value: unknown): string {
  return new Date(String(value)).toISOString();
}

export function dateOnly(value: unknown): string {
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  const raw = String(value ?? "");
  if (/^\d{4}-\d{2}-\d{2}/.test(raw)) return raw.slice(0, 10);
  const parsed = new Date(raw);
  return Number.isNaN(parsed.getTime()) ? raw : parsed.toISOString().slice(0, 10);
}

export function text(value: unknown, label: string, maximum: number, required = true): string {
  const result = typeof value === "string" ? value.trim() : "";
  if (required && !result) throw new RoomsDataError("invalid_request", `${label} is required.`);
  if (result.length > maximum) throw new RoomsDataError("invalid_request", `${label} is too long.`);
  return result;
}

export function validDate(value: unknown): string {
  return text(value, "Date", 10);
}

export function stringArray(value: unknown): string[] {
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

export function requireRoomsModule(actor: PartnerActor): void {
  try {
    requireModuleAccess(actor, "rooms");
  } catch (error) {
    if (!(error instanceof PartnerError)) throw error;
    throw new RoomsDataError(
      "account_not_included",
      "Study Rooms isn’t on your account yet. Ask your coordinator to add you.",
      403,
    );
  }
}

/**
 * Section 4B's database trigger (migration 045,
 * `partner_internal.account_transfer_source_write_guard()`) is the real
 * guarantee: it refuses any write to a row naming a profile with
 * `transfer_in_progress = TRUE`, no matter what calls it. This is only the
 * advisory read in front of it, matching the check every partner write path
 * already runs (see `src/lib/partner/calendar-feed.ts`), so a write naming a
 * frozen profile fails with Rooms' own named error instead of a raw
 * PostgreSQL `P0001` exception. A race between this read and the write is
 * fine: the trigger still fails closed either way.
 */
export async function requireNoAccountTransferInProgress(
  db: PartnerSql,
  userId: string,
): Promise<void> {
  if (db.dialect !== "postgres") return;
  const profile = await db.get<Row>(
    "SELECT transfer_in_progress FROM partner_profiles WHERE id = ?",
    [userId],
  );
  if (truthy(profile?.transfer_in_progress)) {
    throw new RoomsDataError(
      "transfer_in_progress",
      "Study Rooms changes are unavailable while an account transfer is in progress.",
      409,
    );
  }
}

/**
 * Rooms approval is a database fact, never a session claim. Both the override
 * engine and the Section 5 transfer path derive it from the live module grant so
 * a stale or forged session can never stand in for it.
 */
export async function requireRoomsApprovedMember(
  db: PartnerSql,
  userId: string,
): Promise<string> {
  const row = await db.get<Row>(
    `SELECT profile.display_name, profile.transfer_in_progress
       FROM partner_profiles profile
      WHERE profile.id = ? AND profile.active = 1 AND profile.deleted_at IS NULL
        AND EXISTS (
          SELECT 1 FROM partner_module_grants grant_row
           WHERE grant_row.user_id = profile.id
             AND grant_row.module = 'rooms'
             AND grant_row.started_at <= CURRENT_TIMESTAMP
             AND grant_row.ended_at IS NULL
        )`,
    [userId],
  );
  if (!row) {
    throw new RoomsDataError(
      "member_not_approved",
      "That member is not approved for Study Rooms.",
      404,
    );
  }
  if (truthy(row.transfer_in_progress)) {
    throw new RoomsDataError(
      "transfer_in_progress",
      "Study Rooms changes are unavailable while an account transfer is in progress.",
      409,
    );
  }
  return String(row.display_name);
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

export async function ensureRoomsSchema(db: PartnerSql): Promise<void> {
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

export async function audit(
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

export async function advisoryLock(db: PartnerSql, key: string): Promise<void> {
  await db.run("SELECT pg_advisory_xact_lock(hashtext(?))", [key]);
}

export async function scheduleDayLock(db: PartnerSql, date: string): Promise<void> {
  await advisoryLock(db, `rooms-schedule:${date}`);
}

export function parseResourceTypes(value: unknown): RoomResourceType[] {
  if (!Array.isArray(value)) throw new RoomsDataError("invalid_request", "Choose at least one resource.");
  const types = [...new Set(value.map(roomResourceType))];
  if (types.some((type) => type === null) || types.length < 1 || types.length > 3) {
    throw new RoomsDataError("invalid_request", "Choose a study room, whiteboard, or TV.");
  }
  return (types as RoomResourceType[]).sort(
    (left, right) => ROOM_RESOURCE_TYPES.indexOf(left) - ROOM_RESOURCE_TYPES.indexOf(right),
  );
}

export async function unitsForType(db: PartnerSql, type: RoomResourceType): Promise<Row[]> {
  return db.all<Row>(
    `SELECT id, resource_type, unit_number, label
       FROM rooms_resource_units
      WHERE resource_type = ? AND active
      ORDER BY sort_order, unit_number, id`,
    [type],
  );
}

export async function overlappingAllocations(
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

/**
 * An open restoration hold is owed capacity, not just a promise. Until it is
 * claimed or expires, the unit and window it covers are unavailable to everyone
 * except the member it belongs to — otherwise the slot a displaced member was
 * told to come back for could be taken out from under them.
 *
 * Callers must already hold the `rooms-schedule:{date}` lock, exactly as they
 * must for the allocation read this sits beside.
 */
async function restorationHoldBlocks(
  db: PartnerSql,
  type: RoomResourceType,
  date: string,
  start: string,
  end: string,
  beneficiaryUserId: string | null,
): Promise<Row[]> {
  if (!isRoomsPriorityWorkflowEnabled()) return [];
  return db.all<Row>(
    `SELECT hold.resource_unit_id, hold.resource_type,
            to_char(hold.starts_at AT TIME ZONE 'America/Los_Angeles', 'HH24:MI') AS start,
            to_char(hold.ends_at AT TIME ZONE 'America/Los_Angeles', 'HH24:MI') AS end
       FROM rooms_restoration_holds hold
      WHERE hold.state = 'open'
        AND hold.expires_at > CURRENT_TIMESTAMP
        AND hold.resource_unit_id IS NOT NULL
        AND hold.resource_type = ?
        AND hold.booking_date = ?::DATE
        AND hold.starts_at < ((?::DATE + ?::TIME) AT TIME ZONE 'America/Los_Angeles')
        AND hold.ends_at > ((?::DATE + ?::TIME) AT TIME ZONE 'America/Los_Angeles')
        AND (?::TEXT IS NULL OR hold.displaced_user_id <> ?)`,
    [type, date, date, end, date, start, beneficiaryUserId, beneficiaryUserId],
  );
}

export async function assignUnit(
  db: PartnerSql,
  type: RoomResourceType,
  date: string,
  start: string,
  end: string,
  preferredUnitId: string | null = null,
  excludeReservationId: string | null = null,
  options: { restorationBeneficiaryUserId?: string | null } = {},
): Promise<{ unitId: string | null; suggestedEnd: string | null }> {
  const units = await unitsForType(db, type);
  const allocationOverlaps = await overlappingAllocations(
    db,
    type,
    date,
    start,
    end,
    excludeReservationId,
  );
  const holdOverlaps = await restorationHoldBlocks(
    db,
    type,
    date,
    start,
    end,
    options.restorationBeneficiaryUserId ?? null,
  );
  // A held unit is occupied for availability AND for the shorter-ending
  // suggestion, so we never propose a window somebody else is owed.
  const overlaps = [...allocationOverlaps, ...holdOverlaps];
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

/**
 * Is one specific numbered unit open across a window?
 *
 * This is the extension question, and it deliberately reuses the exact reads
 * `assignUnit` uses — the unit's own `active` flag, live allocations, and any
 * restoration hold somebody else is owed — so an extension can never take a
 * slot ordinary booking would have refused.
 *
 * `lockHeld` is not decoration. Pass `true` only from inside a transaction that
 * already holds `rooms-schedule:{date}` (and its capacity lock); that answer is
 * authoritative and may be acted on. Pass `false` for a read-only projection —
 * the answer is then a hint that may be stale the instant it is returned, and
 * the mutation itself must re-ask under the locks.
 */
export async function unitIsOpenForWindow(
  db: PartnerSql,
  input: {
    resourceType: RoomResourceType;
    unitId: string;
    date: string;
    start: string;
    end: string;
    lockHeld: boolean;
    excludeReservationId?: string | null;
    restorationBeneficiaryUserId?: string | null;
  },
): Promise<boolean> {
  // A coordinator can take a unit out of service. `assignUnit` filters those
  // out through `unitsForType`; asking about one named unit has to test it
  // directly, or an extension would walk into a deactivated room.
  const unit = await db.get<Row>(
    `SELECT active FROM rooms_resource_units WHERE id = ? AND resource_type = ?`,
    [input.unitId, input.resourceType],
  );
  if (!unit || !truthy(unit.active)) return false;
  const allocationOverlaps = await overlappingAllocations(
    db,
    input.resourceType,
    input.date,
    input.start,
    input.end,
    input.excludeReservationId ?? null,
  );
  const holdOverlaps = await restorationHoldBlocks(
    db,
    input.resourceType,
    input.date,
    input.start,
    input.end,
    input.restorationBeneficiaryUserId ?? null,
  );
  return ![...allocationOverlaps, ...holdOverlaps]
    .some((row) => String(row.resource_unit_id) === input.unitId);
}

export async function ensureScheduleIsOpen(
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

export async function featureTagsForUnits(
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

export async function activeRoomUnits(db: PartnerSql) {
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

/**
 * Every mutator that locks a reservation is about to write a row that still
 * names its owner, so the account-transfer trigger checks that owner
 * regardless of which columns actually change. The owner's `transfer_in_progress`
 * rides along on this same query (a plain LEFT JOIN, locked with
 * `FOR UPDATE OF reservation` so the advisory read never takes a row lock on
 * `partner_profiles`) instead of a second round trip.
 */
export async function lockedReservation(db: PartnerSql, reservationId: string): Promise<Row> {
  const row = await db.get<Row>(
    `SELECT reservation.*,
            to_char(reservation.booking_date, 'YYYY-MM-DD') AS booking_date_text,
            to_char(reservation.starts_at AT TIME ZONE 'America/Los_Angeles', 'HH24:MI') AS start_time,
            to_char(reservation.ends_at AT TIME ZONE 'America/Los_Angeles', 'HH24:MI') AS end_time,
            to_char(reservation.original_ends_at AT TIME ZONE 'America/Los_Angeles', 'HH24:MI') AS original_end_time,
            owner_profile.transfer_in_progress AS owner_transfer_in_progress
       FROM rooms_reservations reservation
       LEFT JOIN partner_profiles owner_profile ON owner_profile.id = reservation.owner_user_id
      WHERE reservation.id = ?
      FOR UPDATE OF reservation`,
    [reservationId],
  );
  if (!row) throw new RoomsDataError("not_found", "Reservation not found.", 404);
  if (truthy(row.owner_transfer_in_progress)) {
    throw new RoomsDataError(
      "transfer_in_progress",
      "Study Rooms changes are unavailable while an account transfer is in progress.",
      409,
    );
  }
  return row;
}

export async function insertReservation(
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
  // A coordinator reservation with no member account (`ownerUserId: null`) has
  // no profile to be mid-transfer, so only a real owner needs the check.
  if (input.ownerUserId) {
    await requireNoAccountTransferInProgress(db, input.ownerUserId);
  }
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

export function roomsDb(): PartnerSql {
  return getPartnerDb();
}
