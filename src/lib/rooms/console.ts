import { getPartnerDb, type PartnerSql } from "@/lib/partner/db";
import { newId } from "@/lib/partner/crypto";
import type { PartnerActor } from "@/lib/partner/types";

import { requireRoomManager } from "./authorization";
import { decryptRoomNote, encryptRoomNote } from "./crypto";
import {
  isRoomsCoordinatorBoardEnabled,
  isRoomsDayOfEnhancementsEnabled,
  isRoomsPriorityWorkflowEnabled,
  roomsFeatureFlags,
} from "./flags";
import {
  activeRoomUnits,
  advisoryLock,
  assignUnit,
  audit,
  ensureRoomsSchema,
  ensureScheduleIsOpen,
  lockedReservation,
  manualHoldsForDate,
  manualHoldBlocks,
  parseResourceTypes,
  requireRoomsApprovedMember,
  requireRoomsModule,
  scheduleDayLock,
  text,
  truthy,
  unitIsOpenForWindow,
  validDate,
  type Row,
} from "./internals";
import {
  deliverRoomNotifications,
  recordRoomNotification,
} from "./notifications";
import { listRoomResourceIssues, ROOMS_CHECK_IN_GRACE_MS } from "./day-of";
import { listRoomOverrideQueue } from "./overrides";
import { roomsDecisionIsLastMinute } from "./priority";
import {
  lasVegasDate,
  publicPurpose,
  publicRoomName,
  roomResourceType,
  roomServiceBlocks,
  upcomingRoomDates,
} from "./policy";
import { listRoomCoordinators, parseBookingInput } from "./service";
import {
  processRoomWaitlist,
  queueRoomWaitlistAdvancement,
} from "./waitlist";
import {
  RoomsDataError,
  type RoomAccessRequest,
  type RoomConsoleAppealItem,
  type RoomConsoleCheckInState,
  type RoomConsoleMapProjection,
  type RoomConsoleMember,
  type RoomConsolePushFailure,
  type RoomConsoleQueuesProjection,
  type RoomConsoleReservation,
  type RoomConsoleReservationDetail,
  type RoomConsoleRestorationHold,
  type RoomConsoleSummary,
  type RoomConsoleSuspension,
  type RoomConsoleTransferItem,
  type RoomConsoleWaitlistItem,
  type RoomHoldKind,
  type RoomManualHold,
  type RoomManualHoldDetail,
  type RoomPriorityLevel,
  type RoomResourceType,
  type RoomCapabilities,
} from "./types";

function requireConsoleFeature(): void {
  if (!isRoomsCoordinatorBoardEnabled()) {
    throw new RoomsDataError("not_found", "Resource not found.", 404);
  }
}

async function authorizeConsole(
  actor: PartnerActor,
  db: PartnerSql,
): Promise<ReturnType<typeof roomsFeatureFlags> & RoomCapabilities> {
  requireRoomsModule(actor);
  await ensureRoomsSchema(db);
  const capabilities = await requireRoomManager(actor, db);
  return { ...roomsFeatureFlags(), ...capabilities };
}

async function authorizeManualHold(
  actor: PartnerActor,
  db: PartnerSql,
): Promise<ReturnType<typeof requireRoomManager>> {
  requireRoomsModule(actor);
  await ensureRoomsSchema(db);
  return requireRoomManager(actor, db);
}

function consoleDate(value: unknown): string {
  const date = validDate(value);
  if (!upcomingRoomDates().includes(date)) {
    throw new RoomsDataError("invalid_date", "Choose the upcoming Tuesday or Saturday.");
  }
  return date;
}

function jsonArray(value: unknown): Array<Record<string, unknown>> {
  if (Array.isArray(value)) return value as Array<Record<string, unknown>>;
  if (typeof value === "string") {
    try {
      const parsed = JSON.parse(value);
      return Array.isArray(parsed) ? parsed as Array<Record<string, unknown>> : [];
    } catch {
      return [];
    }
  }
  return [];
}

function iso(value: unknown): string {
  return new Date(String(value)).toISOString();
}

function timestamp(value: unknown): Date {
  const result = new Date(String(value));
  if (Number.isNaN(result.getTime())) throw new Error("Invalid Study Rooms timestamp.");
  return result;
}

function ageMinutes(value: unknown, now = Date.now()): number | null {
  if (!value) return null;
  const time = timestamp(value).getTime();
  if (Number.isNaN(time)) return null;
  return Math.max(0, Math.floor((now - time) / 60_000));
}

function countOf(row: Row | undefined): number {
  return Number(row?.count ?? 0);
}

function queueState<T>(
  available: boolean,
  count: number,
  items: T[],
  oldestAgeMinutes: number | null,
) {
  return { available, count, items, oldestAgeMinutes };
}

function allocationRows(value: unknown): Array<{ resourceType: RoomResourceType; unitId: string; label: string }> {
  return jsonArray(value).map((allocation) => ({
    resourceType: String(allocation.resourceType) as RoomResourceType,
    unitId: String(allocation.unitId),
    label: String(allocation.label),
  }));
}

function checkInStateForRow(
  row: Row,
  date: string,
  today: string,
  now: Date,
  dayOfEnabled: boolean,
): RoomConsoleCheckInState | null {
  if (!dayOfEnabled || date !== today || String(row.status) !== "confirmed") return null;
  if (row.check_in_at) return "checked_in";
  const startsAt = timestamp(row.starts_at).getTime();
  const endsAt = timestamp(row.ends_at).getTime();
  if (now.getTime() >= startsAt + ROOMS_CHECK_IN_GRACE_MS && now.getTime() < endsAt) {
    return "not_checked_in";
  }
  return "pending";
}

function consoleReservationFromRow(
  row: Row,
  date: string,
  today: string,
  now: Date,
  dayOfEnabled: boolean,
): RoomConsoleReservation {
  const purpose = String(row.purpose);
  const allocations = allocationRows(row.allocations);
  const started = timestamp(row.starts_at).getTime() <= now.getTime();
  const pendingOverride = truthy(row.pending_override);
  const pendingTransfer = truthy(row.pending_transfer);
  const legacyBundle = truthy(row.legacy_bundle) || allocations.length > 1;
  let blockedReason: RoomConsoleReservation["editable"]["blockedReason"] = null;
  if (started) blockedReason = "started";
  else if (pendingOverride) blockedReason = "override_pending";
  else if (pendingTransfer) blockedReason = "transfer_pending";
  else if (legacyBundle) blockedReason = "legacy_bundle_read_only";
  else if (purpose === "blocked") blockedReason = "legacy_hold";
  else if (String(row.status) !== "confirmed") blockedReason = "not_confirmed";
  return {
    id: String(row.id),
    version: Number(row.version),
    date,
    start: String(row.start_time),
    end: String(row.end_time),
    status: String(row.status) as RoomConsoleReservation["status"],
    ownerUserId: row.owner_user_id ? String(row.owner_user_id) : null,
    ownerDisplayName: String(row.owner_display_name ?? row.display_name_snapshot ?? "Unassigned"),
    purpose,
    purposeLabel: publicPurpose(purpose as Parameters<typeof publicPurpose>[0]),
    hasDetails: Boolean(String(row.purpose_details ?? "").trim()),
    hasPrivateNote: truthy(row.has_private_note),
    legacyBundle,
    allocations,
    checkInState: checkInStateForRow(row, date, today, now, dayOfEnabled),
    pendingOverride,
    pendingTransfer,
    started,
    editable: {
      note: true,
      row: blockedReason === null,
      blockedReason,
    },
  };
}

async function consoleReservationRows(db: PartnerSql, date: string): Promise<Row[]> {
  return db.all<Row>(
    `SELECT reservation.id, reservation.version, reservation.owner_user_id,
            reservation.display_name_snapshot, reservation.booking_date,
            reservation.starts_at, reservation.ends_at,
            to_char(reservation.starts_at AT TIME ZONE 'America/Los_Angeles', 'HH24:MI') AS start_time,
            to_char(reservation.ends_at AT TIME ZONE 'America/Los_Angeles', 'HH24:MI') AS end_time,
            reservation.purpose, reservation.purpose_details,
            reservation.status, reservation.legacy_bundle,
            reservation.requested_resource_types, reservation.updated_at,
            COALESCE(profile.display_name, reservation.display_name_snapshot) AS owner_display_name,
            EXISTS (
              SELECT 1 FROM rooms_private_notes note
               WHERE note.reservation_id = reservation.id
            ) AS has_private_note,
            EXISTS (
              SELECT 1 FROM rooms_override_requests override_request
               WHERE override_request.target_reservation_id = reservation.id
                 AND override_request.status IN ('pending', 'awaiting_owner')
            ) AS pending_override,
            EXISTS (
              SELECT 1 FROM rooms_reservation_transfers transfer_offer
               WHERE transfer_offer.reservation_id = reservation.id
                 AND transfer_offer.state = 'pending'
                 AND transfer_offer.reservation_version_at_offer = reservation.version
            ) AS pending_transfer,
            check_in.checked_in_at AS check_in_at,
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
       LEFT JOIN rooms_reservation_check_ins check_in
         ON check_in.reservation_id = reservation.id
       LEFT JOIN rooms_reservation_allocations allocation
         ON allocation.reservation_id = reservation.id AND allocation.active
       LEFT JOIN rooms_resource_units unit ON unit.id = allocation.resource_unit_id
      WHERE reservation.booking_date = ?::DATE
        AND reservation.status = ANY(?::TEXT[])
      GROUP BY reservation.id, profile.display_name, check_in.checked_in_at
      ORDER BY reservation.starts_at, reservation.created_at, reservation.id
      LIMIT 500`,
    [date, ["confirmed", "pending_legacy", "cancelled", "declined"]],
  );
}

async function consoleReservationRow(db: PartnerSql, reservationId: string): Promise<Row> {
  const rows = await db.all<Row>(
    `SELECT reservation.id, reservation.version, reservation.owner_user_id,
            reservation.display_name_snapshot, reservation.booking_date,
            reservation.starts_at, reservation.ends_at,
            to_char(reservation.booking_date, 'YYYY-MM-DD') AS booking_date_text,
            to_char(reservation.starts_at AT TIME ZONE 'America/Los_Angeles', 'HH24:MI') AS start_time,
            to_char(reservation.ends_at AT TIME ZONE 'America/Los_Angeles', 'HH24:MI') AS end_time,
            reservation.purpose, reservation.purpose_details,
            reservation.status, reservation.legacy_bundle,
            reservation.requested_resource_types, reservation.updated_at,
            COALESCE(profile.display_name, reservation.display_name_snapshot) AS owner_display_name,
            EXISTS (
              SELECT 1 FROM rooms_private_notes note
               WHERE note.reservation_id = reservation.id
            ) AS has_private_note,
            EXISTS (
              SELECT 1 FROM rooms_override_requests override_request
               WHERE override_request.target_reservation_id = reservation.id
                 AND override_request.status IN ('pending', 'awaiting_owner')
            ) AS pending_override,
            EXISTS (
              SELECT 1 FROM rooms_reservation_transfers transfer_offer
               WHERE transfer_offer.reservation_id = reservation.id
                 AND transfer_offer.state = 'pending'
                 AND transfer_offer.reservation_version_at_offer = reservation.version
            ) AS pending_transfer,
            check_in.checked_in_at AS check_in_at,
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
       LEFT JOIN rooms_reservation_check_ins check_in
         ON check_in.reservation_id = reservation.id
       LEFT JOIN rooms_reservation_allocations allocation
         ON allocation.reservation_id = reservation.id AND allocation.active
       LEFT JOIN rooms_resource_units unit ON unit.id = allocation.resource_unit_id
      WHERE reservation.id = ?
      GROUP BY reservation.id, profile.display_name, check_in.checked_in_at
      LIMIT 1`,
    [reservationId],
  );
  const row = rows[0];
  if (!row) throw new RoomsDataError("not_found", "Reservation not found.", 404);
  return row;
}

async function privateNoteForReservation(
  db: PartnerSql,
  reservationId: string,
): Promise<string | null> {
  const row = await db.get<Row>(
    `SELECT encrypted_payload, encryption_iv, encryption_auth_tag, encryption_key_version
       FROM rooms_private_notes WHERE reservation_id = ?`,
    [reservationId],
  );
  if (!row) return null;
  return decryptRoomNote({
    ciphertext: Buffer.from(row.encrypted_payload as Uint8Array),
    iv: Buffer.from(row.encryption_iv as Uint8Array),
    authTag: Buffer.from(row.encryption_auth_tag as Uint8Array),
    keyVersion: Number(row.encryption_key_version),
  }, reservationId);
}

async function zonedInstant(db: PartnerSql, date: string, time: string): Promise<Date> {
  const row = await db.get<Row>(
    `SELECT ((?::DATE + ?::TIME) AT TIME ZONE 'America/Los_Angeles') AS instant`,
    [date, time],
  );
  return timestamp(row?.instant);
}

async function holdDetailRow(db: PartnerSql, holdId: string): Promise<Row> {
  const row = await db.get<Row>(
    `SELECT hold.id, hold.resource_type, hold.resource_unit_id,
            unit.label AS unit_label,
            to_char(hold.booking_date, 'YYYY-MM-DD') AS booking_date_text,
            to_char(hold.starts_at AT TIME ZONE 'America/Los_Angeles', 'HH24:MI') AS start_time,
            to_char(hold.ends_at AT TIME ZONE 'America/Los_Angeles', 'HH24:MI') AS end_time,
            hold.hold_kind, hold.label, hold.reason, hold.created_by_user_id,
            hold.created_at, hold.active, hold.ended_at,
            hold.ended_by_user_id, hold.ending_reason
       FROM rooms_resource_holds hold
       JOIN rooms_resource_units unit
         ON unit.id = hold.resource_unit_id
        AND unit.resource_type = hold.resource_type
      WHERE hold.id = ?
      LIMIT 1`,
    [holdId],
  );
  if (!row) throw new RoomsDataError("not_found", "Manual hold not found.", 404);
  return row;
}

function holdFromRow(row: Row): RoomManualHold {
  return {
    id: String(row.id),
    resourceType: String(row.resource_type) as RoomResourceType,
    unitId: String(row.resource_unit_id),
    unitLabel: String(row.unit_label),
    date: String(row.booking_date_text),
    start: String(row.start_time),
    end: String(row.end_time),
    kind: String(row.hold_kind) as RoomHoldKind,
    label: String(row.label),
    createdAt: iso(row.created_at),
    createdByUserId: String(row.created_by_user_id),
  };
}

function holdDetailFromRow(row: Row): RoomManualHoldDetail {
  return { ...holdFromRow(row), reason: String(row.reason) };
}

function holdProjection(hold: RoomManualHold & { updatedAt: string }): RoomManualHold {
  return {
    id: hold.id,
    resourceType: hold.resourceType,
    unitId: hold.unitId,
    unitLabel: hold.unitLabel,
    date: hold.date,
    start: hold.start,
    end: hold.end,
    kind: hold.kind,
    label: hold.label,
    createdAt: hold.createdAt,
    createdByUserId: hold.createdByUserId,
  };
}

async function restorationHoldsForDate(
  db: PartnerSql,
  date: string,
): Promise<RoomConsoleRestorationHold[]> {
  const rows = await db.all<Row>(
    `SELECT hold.id, hold.displaced_user_id, hold.resource_type,
            hold.resource_unit_id, hold.expires_at, hold.created_at,
            to_char(hold.booking_date, 'YYYY-MM-DD') AS booking_date_text,
            to_char(hold.starts_at AT TIME ZONE 'America/Los_Angeles', 'HH24:MI') AS start_time,
            to_char(hold.ends_at AT TIME ZONE 'America/Los_Angeles', 'HH24:MI') AS end_time,
            profile.display_name
       FROM rooms_restoration_holds hold
       LEFT JOIN partner_profiles profile ON profile.id = hold.displaced_user_id
      WHERE hold.state = 'open'
        AND hold.expires_at > CURRENT_TIMESTAMP
        AND hold.booking_date = ?::DATE
      ORDER BY hold.starts_at, hold.created_at, hold.id
      LIMIT 100`,
    [date],
  );
  return rows.map((row) => ({
    holdId: String(row.id),
    publicName: publicRoomName(row.display_name),
    displacedUserId: String(row.displaced_user_id),
    resourceType: String(row.resource_type) as RoomResourceType,
    unitId: row.resource_unit_id ? String(row.resource_unit_id) : null,
    date: String(row.booking_date_text),
    start: String(row.start_time),
    end: String(row.end_time),
    expiresAt: iso(row.expires_at),
  }));
}

export async function getRoomsConsoleMap(
  actor: PartnerActor,
  dateValue: string,
  db: PartnerSql = getPartnerDb(),
): Promise<RoomConsoleMapProjection> {
  requireConsoleFeature();
  const features = await authorizeConsole(actor, db);
  const date = consoleDate(dateValue);
  const dates = upcomingRoomDates();
  const today = lasVegasDate();
  const now = new Date();
  const units = await activeRoomUnits(db);
  const serviceBands = roomServiceBlocks(date);
  const closureRows = await db.all<Row>(
    `SELECT id,
            to_char(starts_at AT TIME ZONE 'America/Los_Angeles', 'HH24:MI') AS start_time,
            to_char(ends_at AT TIME ZONE 'America/Los_Angeles', 'HH24:MI') AS end_time,
            label, block_type, updated_at
       FROM rooms_schedule_blocks
      WHERE booking_date = ?::DATE AND active
      ORDER BY starts_at, id
      LIMIT 100`,
    [date],
  );
  const rows = await consoleReservationRows(db, date);
  const holdRows = await manualHoldsForDate(db, date);
  const holds = holdRows.map(holdProjection);
  const holdUpdates = await db.all<Row>(
    `SELECT GREATEST(created_at, ended_at) AS updated_at
       FROM rooms_resource_holds
      WHERE booking_date = ?::DATE
      ORDER BY GREATEST(created_at, ended_at) DESC
      LIMIT 500`,
    [date],
  );
  const restorations = await restorationHoldsForDate(db, date);
  const restorationUpdates = await db.all<Row>(
    `SELECT GREATEST(created_at, updated_at) AS updated_at
       FROM rooms_restoration_holds
      WHERE booking_date = ?::DATE
      ORDER BY GREATEST(created_at, updated_at) DESC
      LIMIT 100`,
    [date],
  );
  const timestamps = [
    ...rows.map((row) => row.updated_at),
    ...closureRows.map((row) => row.updated_at),
    ...holdRows.map((hold) => hold.updatedAt),
    ...holdUpdates.map((row) => row.updated_at),
    ...restorationUpdates.map((row) => row.updated_at),
  ].filter(Boolean).map((value) => timestamp(value).getTime());
  return {
    date,
    dates,
    today,
    lastUpdatedAt: timestamps.length
      ? new Date(Math.max(...timestamps)).toISOString()
      : null,
    capabilities: {
      userId: features.userId,
      accountRole: features.accountRole,
      canManage: features.canManage,
      canAppointCoordinators: features.canAppointCoordinators,
      features: {
        memberBooking: features.memberBooking,
        priorityWorkflows: features.priorityWorkflows,
        dayOfEnhancements: features.dayOfEnhancements,
      },
    },
    units,
    serviceBands,
    closures: closureRows.map((row) => ({
      id: String(row.id),
      start: String(row.start_time),
      end: String(row.end_time),
      label: String(row.label),
      blockType: String(row.block_type),
    })),
    reservations: rows.map((row) => consoleReservationFromRow(
      row,
      date,
      today,
      now,
      features.dayOfEnhancements,
    )),
    holds,
    restorationHolds: restorations,
  };
}

async function countAndOldest(
  db: PartnerSql,
  query: string,
  params: unknown[] = [],
): Promise<{ count: number; oldestAgeMinutes: number | null }> {
  const row = await db.get<Row>(query, params);
  return { count: countOf(row), oldestAgeMinutes: ageMinutes(row?.oldest_at) };
}

async function consoleAccessQueue(
  db: PartnerSql,
  admin: boolean,
) {
  const age = await countAndOldest(
    db,
    `SELECT COUNT(*)::INTEGER AS count, MIN(requested_at) AS oldest_at
       FROM rooms_access_requests WHERE status = 'pending'`,
  );
  const items: RoomAccessRequest[] = [];
  if (admin) {
    const rows = await db.all<Row>(
      `SELECT request.id, request.requester_user_id,
              profile.display_name AS requester_display_name,
              request.status, request.request_reason, request.requested_at,
              request.reviewed_at, request.reviewed_by_user_id, request.review_reason
         FROM rooms_access_requests request
         JOIN partner_profiles profile ON profile.id = request.requester_user_id
        WHERE request.status = 'pending'
        ORDER BY request.requested_at, request.id
        LIMIT 100`,
    );
    for (const row of rows) {
      items.push({
        id: String(row.id),
        requesterUserId: String(row.requester_user_id),
        requesterDisplayName: String(row.requester_display_name),
        status: "pending",
        requestReason: row.request_reason ? String(row.request_reason) : "",
        requestedAt: iso(row.requested_at),
        reviewedAt: row.reviewed_at ? iso(row.reviewed_at) : null,
        ...(row.reviewed_by_user_id ? { reviewedByUserId: String(row.reviewed_by_user_id) } : {}),
        ...(row.review_reason ? { reviewReason: String(row.review_reason) } : {}),
      });
    }
  }
  return queueState(true, age.count, items, age.oldestAgeMinutes);
}

async function consoleAppealsQueue(db: PartnerSql) {
  const age = await countAndOldest(
    db,
    `SELECT COUNT(*)::INTEGER AS count, MIN(appeal.created_at) AS oldest_at
       FROM rooms_override_appeals appeal WHERE appeal.status = 'pending'`,
  );
  const rows = await db.all<Row>(
    `SELECT appeal.id AS appeal_id, appeal.request_id, appeal.created_at,
            request.purpose, profile.display_name
       FROM rooms_override_appeals appeal
       JOIN rooms_override_requests request ON request.id = appeal.request_id
       JOIN partner_profiles profile ON profile.id = appeal.appellant_user_id
      WHERE appeal.status = 'pending'
      ORDER BY appeal.created_at, appeal.id
      LIMIT 100`,
  );
  const items: RoomConsoleAppealItem[] = rows.map((row) => ({
    appealId: String(row.appeal_id),
    requestId: String(row.request_id),
    priorityCategory: String(row.purpose),
    submittedAt: iso(row.created_at),
    requesterPublicName: publicRoomName(row.display_name),
  }));
  return queueState(true, age.count, items, age.oldestAgeMinutes);
}

async function consoleWaitlistQueue(db: PartnerSql, date: string) {
  const age = await countAndOldest(
    db,
    `SELECT COUNT(*)::INTEGER AS count, MIN(entry.requested_at) AS oldest_at
       FROM rooms_waitlist_entries entry
      WHERE entry.booking_date = ?::DATE
        AND entry.status IN ('waiting', 'offered')`,
    [date],
  );
  const rows = await db.all<Row>(
    `SELECT entry.id, entry.user_id, entry.priority_level, entry.resource_type,
            to_char(entry.booking_date, 'YYYY-MM-DD') AS booking_date_text,
            to_char(entry.starts_at AT TIME ZONE 'America/Los_Angeles', 'HH24:MI') AS start_time,
            to_char(entry.ends_at AT TIME ZONE 'America/Los_Angeles', 'HH24:MI') AS end_time,
            entry.starts_at, entry.ends_at, entry.status,
            entry.requested_at,
            profile.display_name,
            ROW_NUMBER() OVER (
              PARTITION BY entry.booking_date, entry.resource_type
              ORDER BY entry.priority_level, entry.requested_at, entry.id
            ) AS position,
            offer.id AS offer_id, offer.offered_unit_id, offer.expires_at,
            offer.state AS offer_state
       FROM rooms_waitlist_entries entry
       JOIN partner_profiles profile ON profile.id = entry.user_id
       LEFT JOIN rooms_waitlist_offers offer
         ON offer.entry_id = entry.id AND offer.state = 'pending'
      WHERE entry.booking_date = ?::DATE
        AND entry.status IN ('waiting', 'offered')
      ORDER BY entry.priority_level, entry.requested_at, entry.id
      LIMIT 200`,
    [date],
  );
  const items: RoomConsoleWaitlistItem[] = rows.map((row) => ({
    entryId: String(row.id),
    publicName: publicRoomName(row.display_name),
    priorityLevel: Number(row.priority_level) as RoomPriorityLevel,
    resourceType: String(row.resource_type) as RoomResourceType,
    date: String(row.booking_date_text),
    start: String(row.start_time),
    end: String(row.end_time),
    state: String(row.status),
    position: Number(row.position),
    offer: row.offer_id
      ? {
        offerId: String(row.offer_id),
        unitId: String(row.offered_unit_id),
        expiresAt: iso(row.expires_at),
        state: String(row.offer_state),
      }
      : null,
  }));
  return queueState(true, age.count, items, age.oldestAgeMinutes);
}

async function consoleTransferQueue(db: PartnerSql, date: string) {
  const age = await countAndOldest(
    db,
    `SELECT COUNT(*)::INTEGER AS count, MIN(offer.created_at) AS oldest_at
       FROM rooms_reservation_transfers offer
       JOIN rooms_reservations reservation ON reservation.id = offer.reservation_id
      WHERE offer.state = 'pending'
        AND reservation.booking_date = ?::DATE
        AND offer.reservation_version_at_offer = reservation.version`,
    [date],
  );
  const rows = await db.all<Row>(
    `SELECT offer.id AS offer_id, offer.reservation_id, offer.created_at,
            to_char(offer.booking_date, 'YYYY-MM-DD') AS booking_date_text,
            to_char(offer.starts_at AT TIME ZONE 'America/Los_Angeles', 'HH24:MI') AS start_time,
            to_char(offer.ends_at AT TIME ZONE 'America/Los_Angeles', 'HH24:MI') AS end_time,
            from_profile.display_name AS from_name,
            to_profile.display_name AS to_name,
            unit.label AS unit_label
       FROM rooms_reservation_transfers offer
       JOIN rooms_reservations reservation ON reservation.id = offer.reservation_id
       LEFT JOIN partner_profiles from_profile ON from_profile.id = offer.offered_by_user_id
       LEFT JOIN partner_profiles to_profile ON to_profile.id = offer.offered_to_user_id
       LEFT JOIN rooms_reservation_allocations allocation
         ON allocation.reservation_id = reservation.id AND allocation.active
       LEFT JOIN rooms_resource_units unit ON unit.id = allocation.resource_unit_id
      WHERE offer.state = 'pending'
        AND reservation.booking_date = ?::DATE
        AND offer.reservation_version_at_offer = reservation.version
      ORDER BY offer.created_at, offer.id
      LIMIT 100`,
    [date],
  );
  const items: RoomConsoleTransferItem[] = rows.map((row) => ({
    offerId: String(row.offer_id),
    reservationId: String(row.reservation_id),
    date: String(row.booking_date_text),
    start: String(row.start_time),
    end: String(row.end_time),
    resourceLabel: row.unit_label ? String(row.unit_label) : "Study Rooms resource",
    fromPublicName: publicRoomName(row.from_name),
    toPublicName: row.to_name ? publicRoomName(row.to_name) : null,
    createdAt: iso(row.created_at),
  }));
  return queueState(true, age.count, items, age.oldestAgeMinutes);
}

async function consolePushFailureQueue(db: PartnerSql) {
  const condition = `(
    delivery.outcome IN ('failed', 'unavailable')
    OR (delivery.outcome = 'queued' AND delivery.attempted_at < CURRENT_TIMESTAMP - INTERVAL '10 minutes')
  )`;
  const age = await countAndOldest(
    db,
    `SELECT COUNT(*)::INTEGER AS count, MIN(notification.created_at) AS oldest_at
       FROM rooms_notification_deliveries delivery
       JOIN rooms_notifications notification ON notification.id = delivery.notification_id
      WHERE delivery.channel = 'push' AND ${condition}
        AND NOT EXISTS (
          SELECT 1 FROM rooms_push_follow_ups resolved
           WHERE resolved.notification_id = notification.id AND resolved.action = 'resolved'
        )`,
  );
  const rows = await db.all<Row>(
    `SELECT notification.id AS notification_id, notification.kind,
            notification.last_minute, notification.created_at,
            notification.reservation_id, notification.user_id,
            delivery.outcome, delivery.failure_code, delivery.attempted_at,
            profile.display_name AS recipient_display_name,
            COUNT(retry.id) FILTER (WHERE retry.action = 'retried') AS retries,
            MAX(retry.created_at) FILTER (WHERE retry.action = 'retried') AS last_retry_at
       FROM rooms_notification_deliveries delivery
       JOIN rooms_notifications notification ON notification.id = delivery.notification_id
       LEFT JOIN partner_profiles profile ON profile.id = notification.user_id
       LEFT JOIN rooms_push_follow_ups retry ON retry.notification_id = notification.id
      WHERE delivery.channel = 'push' AND ${condition}
        AND NOT EXISTS (
          SELECT 1 FROM rooms_push_follow_ups resolved
           WHERE resolved.notification_id = notification.id AND resolved.action = 'resolved'
        )
      GROUP BY notification.id, profile.display_name, delivery.outcome,
               delivery.failure_code, delivery.attempted_at
      ORDER BY notification.created_at, notification.id
      LIMIT 200`,
  );
  const items: RoomConsolePushFailure[] = rows.map((row) => ({
    notificationId: String(row.notification_id),
    kind: String(row.kind),
    recipientPublicName: publicRoomName(row.recipient_display_name),
    lastMinute: truthy(row.last_minute),
    outcome: String(row.outcome) as RoomConsolePushFailure["outcome"],
    failureCode: row.failure_code ? String(row.failure_code) : null,
    createdAt: iso(row.created_at),
    attemptedAt: iso(row.attempted_at),
    retries: Number(row.retries ?? 0),
    lastRetryAt: row.last_retry_at ? iso(row.last_retry_at) : null,
    reservationId: row.reservation_id ? String(row.reservation_id) : null,
  }));
  return queueState(true, age.count, items, age.oldestAgeMinutes);
}

async function consoleRestorations(db: PartnerSql) {
  const age = await countAndOldest(
    db,
    `SELECT COUNT(*)::INTEGER AS count, MIN(created_at) AS oldest_at
       FROM rooms_restoration_holds
      WHERE state = 'open' AND expires_at > CURRENT_TIMESTAMP`,
  );
  const rows = await db.all<Row>(
    `SELECT hold.id, hold.created_at, hold.displaced_user_id,
            hold.resource_type, hold.resource_unit_id, hold.expires_at,
            to_char(hold.booking_date, 'YYYY-MM-DD') AS booking_date_text,
            to_char(hold.starts_at AT TIME ZONE 'America/Los_Angeles', 'HH24:MI') AS start_time,
            to_char(hold.ends_at AT TIME ZONE 'America/Los_Angeles', 'HH24:MI') AS end_time,
            profile.display_name
       FROM rooms_restoration_holds hold
       LEFT JOIN partner_profiles profile
         ON profile.id = hold.displaced_user_id
      WHERE hold.state = 'open' AND hold.expires_at > CURRENT_TIMESTAMP
      ORDER BY hold.created_at, hold.id
      LIMIT 100`,
  );
  const items: RoomConsoleRestorationHold[] = rows.map((row) => ({
    holdId: String(row.id),
    publicName: publicRoomName(row.display_name),
    displacedUserId: String(row.displaced_user_id),
    resourceType: String(row.resource_type) as RoomResourceType,
    unitId: row.resource_unit_id ? String(row.resource_unit_id) : null,
    date: String(row.booking_date_text),
    start: String(row.start_time),
    end: String(row.end_time),
    expiresAt: iso(row.expires_at),
  }));
  return queueState(true, age.count, items, age.oldestAgeMinutes);
}

async function consoleMisuseQueue(db: PartnerSql, admin: boolean) {
  const age = await countAndOldest(
    db,
    `SELECT COUNT(*)::INTEGER AS count, MIN(starts_at) AS oldest_at
       FROM rooms_override_suspensions
      WHERE lifted_at IS NULL AND expired_at IS NULL`,
  );
  const items: RoomConsoleSuspension[] = [];
  if (admin) {
    const rows = await db.all<Row>(
      `SELECT suspension.id, suspension.user_id, suspension.starts_at, suspension.ends_at,
              profile.display_name
         FROM rooms_override_suspensions suspension
         JOIN partner_profiles profile ON profile.id = suspension.user_id
        WHERE suspension.lifted_at IS NULL AND suspension.expired_at IS NULL
        ORDER BY suspension.ends_at, suspension.id
        LIMIT 100`,
    );
    for (const row of rows) {
      items.push({
        suspensionId: String(row.id),
        userId: String(row.user_id),
        displayName: String(row.display_name),
        startsAt: iso(row.starts_at),
        endsAt: iso(row.ends_at),
      });
    }
  }
  return queueState(true, age.count, items, age.oldestAgeMinutes);
}

export async function getRoomsConsoleQueues(
  actor: PartnerActor,
  dateValue: string,
  db: PartnerSql = getPartnerDb(),
): Promise<RoomConsoleQueuesProjection> {
  requireConsoleFeature();
  const features = await authorizeConsole(actor, db);
  const date = consoleDate(dateValue);
  const admin = features.canAppointCoordinators;
  const unavailable = <T>(): ReturnType<typeof queueState<T>> => queueState(false, 0, [], null);

  const access = await consoleAccessQueue(db, admin);
  const overrides = features.priorityWorkflows
    ? await listRoomOverrideQueue(actor, db)
    : null;
  const overrideItems = overrides?.requests ?? [];
  const overrideAge = overrideItems.length
    ? ageMinutes(overrideItems.reduce((oldest, item) => {
      const value = String((item as { submittedAt?: string }).submittedAt ?? "");
      return !oldest || timestamp(value).getTime() < timestamp(oldest).getTime() ? value : oldest;
    }, ""))
    : null;
  const appeals = features.priorityWorkflows ? await consoleAppealsQueue(db) : unavailable<RoomConsoleAppealItem>();
  const waitlist = features.priorityWorkflows ? await consoleWaitlistQueue(db, date) : unavailable<RoomConsoleWaitlistItem>();
  const transfers = features.dayOfEnhancements ? await consoleTransferQueue(db, date) : unavailable<RoomConsoleTransferItem>();
  let issues: ReturnType<typeof queueState<unknown>> = unavailable<unknown>();
  if (features.dayOfEnhancements) {
    const issueProjection = await listRoomResourceIssues(actor, db);
    const issueAge = issueProjection.reports.length
      ? ageMinutes(issueProjection.reports[0]?.reportedAt)
      : null;
    issues = queueState(true, issueProjection.reports.length, issueProjection.reports, issueAge);
  }
  const pushFailures = await consolePushFailureQueue(db);
  const restorations = features.priorityWorkflows
    ? await consoleRestorations(db)
    : unavailable<RoomConsoleRestorationHold>();
  const misuse = features.priorityWorkflows
    ? await consoleMisuseQueue(db, admin)
    : unavailable<RoomConsoleSuspension>();
  let coordinators: RoomConsoleQueuesProjection["coordinators"] = {
    available: false,
    items: [],
    candidates: [],
  };
  if (admin) {
    const result = await listRoomCoordinators(actor, db);
    coordinators = {
      available: true,
      items: result.coordinators.filter((item) => item.endedAt === null),
      candidates: result.candidates,
    };
  }
  return {
    date,
    generatedAt: new Date().toISOString(),
    queues: {
      access,
      overrides: features.priorityWorkflows
        ? queueState(true, overrideItems.length, overrideItems, overrideAge)
        : unavailable<unknown>(),
      appeals,
      waitlist,
      transfers,
      issues,
      pushFailures,
      restorations,
      misuse,
    },
    coordinators,
  };
}

export async function listRoomsConsoleMembers(
  actor: PartnerActor,
  db: PartnerSql = getPartnerDb(),
): Promise<RoomConsoleMember[]> {
  requireConsoleFeature();
  await authorizeConsole(actor, db);
  const rows = await db.all<Row>(
    `SELECT profile.id, profile.display_name
       FROM partner_profiles profile
      WHERE profile.active = 1 AND profile.deleted_at IS NULL
        AND EXISTS (
          SELECT 1 FROM partner_module_grants grant_row
           WHERE grant_row.user_id = profile.id
             AND grant_row.module = 'rooms'
             AND grant_row.ended_at IS NULL
        )
      ORDER BY profile.display_name, profile.id
      LIMIT 500`,
  );
  return rows.map((row) => ({ id: String(row.id), displayName: String(row.display_name) }));
}

export async function getRoomsConsoleReservation(
  actor: PartnerActor,
  reservationIdValue: string,
  db: PartnerSql = getPartnerDb(),
): Promise<RoomConsoleReservationDetail> {
  requireConsoleFeature();
  await authorizeConsole(actor, db);
  const reservationId = text(reservationIdValue, "Reservation ID", 80);
  const row = await consoleReservationRow(db, reservationId);
  const date = String(row.booking_date_text);
  const reservation = consoleReservationFromRow(
    row,
    date,
    lasVegasDate(),
    new Date(),
    isRoomsDayOfEnhancementsEnabled(),
  );
  return {
    ...reservation,
    details: row.purpose_details ? String(row.purpose_details) : "",
    privateNote: await privateNoteForReservation(db, reservationId),
  };
}

function hasOwn(input: Row, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(input, key);
}

function requiredReason(value: unknown, label: string, maximum: number): string {
  const reason = text(value, label, maximum);
  if (reason.length < 2) {
    throw new RoomsDataError("invalid_request", `${label} needs at least 2 characters.`);
  }
  return reason;
}

async function activeConsoleAllocations(db: PartnerSql, reservationId: string): Promise<Row[]> {
  return db.all<Row>(
    `SELECT allocation.id, allocation.resource_unit_id, allocation.resource_type,
            unit.label AS unit_label
       FROM rooms_reservation_allocations allocation
       LEFT JOIN rooms_resource_units unit ON unit.id = allocation.resource_unit_id
      WHERE allocation.reservation_id = ? AND allocation.active
      ORDER BY allocation.resource_type, allocation.id
      LIMIT 3`,
    [reservationId],
  );
}

export async function updateRoomsConsoleReservation(
  actor: PartnerActor,
  reservationIdValue: string,
  rawInput: Row,
  db: PartnerSql = getPartnerDb(),
): Promise<RoomConsoleReservationDetail> {
  requireConsoleFeature();
  await authorizeConsole(actor, db);
  const reservationId = text(reservationIdValue, "Reservation ID", 80);
  if (!hasOwn(rawInput, "version")) {
    throw new RoomsDataError("reservation_version_required", "Reservation version is required.");
  }
  const reason = requiredReason(rawInput.reason, "Reason", 500);
  if (hasOwn(rawInput, "date")) {
    throw new RoomsDataError("date_not_editable", "A coordinator edit cannot move a reservation to another day.");
  }
  if (hasOwn(rawInput, "ownerUserId")
      && (rawInput.ownerUserId === null || rawInput.ownerUserId === "")) {
    throw new RoomsDataError("owner_required", "A reservation owner is required.");
  }
  const rowChangeKeys = ["start", "end", "unitId", "ownerUserId", "purpose", "details"];
  const rowChange = rowChangeKeys.some((key) => hasOwn(rawInput, key));
  if (hasOwn(rawInput, "privateNote")
      && rawInput.privateNote !== null
      && typeof rawInput.privateNote !== "string") {
    throw new RoomsDataError("invalid_request", "Private note must be text or null.");
  }
  const outcome = await db.transaction(async (tx) => {
    await advisoryLock(tx, `rooms-reservation:${reservationId}`);
    const row = await lockedReservation(tx, reservationId);
    const date = String(row.booking_date_text);
    await scheduleDayLock(tx, date);
    const requestedResourceType = parseResourceTypes(row.requested_resource_types)[0] ?? "room";
    await advisoryLock(tx, `rooms-capacity:${date}:${requestedResourceType}`);
    const currentAllocations = await activeConsoleAllocations(tx, reservationId);
    const currentAllocation = currentAllocations[0];
    const resourceType = currentAllocation
      ? String(currentAllocation.resource_type) as RoomResourceType
      : requestedResourceType;
    const beforeNote = await privateNoteForReservation(tx, reservationId);
    if (Number(rawInput.version) !== Number(row.version)) {
      throw new RoomsDataError(
        "reservation_version_conflict",
        "That reservation changed while you were reading it. Reload and try again.",
        409,
        { currentVersion: Number(row.version) },
      );
    }
    if (rowChange) {
      if (String(row.status) !== "confirmed") {
        throw new RoomsDataError("reservation_not_editable", "Only a confirmed reservation row can be edited.", 409);
      }
      if (String(row.purpose) === "blocked" || rawInput.purpose === "blocked") {
        throw new RoomsDataError("legacy_hold_read_only", "Legacy holds are note-only.", 409, { blockedReason: "legacy_hold" });
      }
      if (timestamp(row.starts_at).getTime() <= Date.now()) {
        throw new RoomsDataError("reservation_started", "A started reservation is note-only.", 409);
      }
      const pendingOverride = await tx.get<Row>(
        `SELECT id FROM rooms_override_requests
          WHERE target_reservation_id = ?
            AND status IN ('pending', 'awaiting_owner')
          LIMIT 1`,
        [reservationId],
      );
      if (pendingOverride) throw new RoomsDataError("override_pending", "Decide the pending priority request first.", 409);
      const pendingTransfer = await tx.get<Row>(
        `SELECT id FROM rooms_reservation_transfers
          WHERE reservation_id = ? AND state = 'pending'
            AND reservation_version_at_offer = ?
          LIMIT 1`,
        [reservationId, Number(row.version)],
      );
      if (pendingTransfer) throw new RoomsDataError("transfer_pending", "Revoke the pending transfer first.", 409);
      if (truthy(row.legacy_bundle) || currentAllocations.length > 1) {
        throw new RoomsDataError("legacy_bundle_read_only", "Legacy bundles are note-only.", 409);
      }
    }

    const currentUnitId = currentAllocation ? String(currentAllocation.resource_unit_id) : null;
    const oldStart = String(row.start_time);
    const oldEnd = String(row.end_time);
    let requestedUnit = hasOwn(rawInput, "unitId")
      ? rawInput.unitId === "any"
        ? null
        : text(rawInput.unitId, "Numbered unit", 120)
      : currentUnitId;
    const start = hasOwn(rawInput, "start") ? text(rawInput.start, "Starting time", 5) : String(row.start_time);
    const end = hasOwn(rawInput, "end") ? text(rawInput.end, "Ending time", 5) : String(row.end_time);
    const purpose = hasOwn(rawInput, "purpose") ? rawInput.purpose : row.purpose;
    if (rowChange && purpose === "blocked") {
      throw new RoomsDataError("legacy_hold_read_only", "Legacy holds are note-only.", 409, { blockedReason: "legacy_hold" });
    }
    const details = hasOwn(rawInput, "details") ? rawInput.details : (row.purpose_details ?? "");
    const parsed = rowChange
      ? parseBookingInput({
        date,
        start,
        end,
        resourceType,
        preferredUnitId: requestedUnit,
        purpose,
        purposeDetails: details,
      }, { privateNote: false, allowBlocked: false })
      : null;
    let ownerUserId = row.owner_user_id ? String(row.owner_user_id) : null;
    let ownerDisplayName = String(row.display_name_snapshot);
    if (hasOwn(rawInput, "ownerUserId")) {
      ownerUserId = text(rawInput.ownerUserId, "Member account", 80);
      ownerDisplayName = await requireRoomsApprovedMember(tx, ownerUserId);
    }
    const oldOwnerUserId = row.owner_user_id ? String(row.owner_user_id) : null;
    const oldUnitId = currentUnitId;
    if (rowChange
        && parsed
        && rawInput.unitId === "any"
        && currentUnitId
        && parsed.start === oldStart
        && parsed.end === oldEnd) {
      const currentUnitAvailable = await unitIsOpenForWindow(tx, {
        resourceType,
        unitId: currentUnitId,
        date,
        start: parsed.start,
        end: parsed.end,
        lockHeld: true,
        excludeReservationId: reservationId,
      });
      if (currentUnitAvailable) requestedUnit = currentUnitId;
    }
    const windowChanged = Boolean(parsed && (parsed.start !== oldStart || parsed.end !== oldEnd));
    const unitChanged = Boolean(parsed && requestedUnit !== oldUnitId);
    const ownerChanged = ownerUserId !== oldOwnerUserId;
    const detailsChanged = Boolean(parsed && (parsed.purposeDetails ?? null) !== (row.purpose_details ?? null));
    const purposeChanged = Boolean(parsed && parsed.purpose !== row.purpose);
    const rowActuallyChanges = windowChanged || unitChanged || ownerChanged || detailsChanged || purposeChanged;
    const allocationChanged = Boolean(parsed && (windowChanged || unitChanged));
    const noteChanged = hasOwn(rawInput, "privateNote");
    const finalHasNote = noteChanged
      ? rawInput.privateNote !== null && String(rawInput.privateNote).length > 0
      : Boolean(beforeNote);
    const finalDetails = parsed?.purposeDetails ?? (row.purpose_details ? String(row.purpose_details) : null);
    const finalPurpose = parsed?.purpose ?? row.purpose;
    let finalUnitId = currentUnitId;
    let resourceLabel = currentAllocation?.unit_label ? String(currentAllocation.unit_label) : "Study Rooms resource";
    let releaseWindow = false;
    const newStartInstant = await zonedInstant(tx, date, parsed?.start ?? oldStart);
    if (allocationChanged) {
      await ensureScheduleIsOpen(tx, date, parsed?.start ?? oldStart, parsed?.end ?? oldEnd);
      const assignment = await assignUnit(
        tx,
        resourceType,
        date,
        parsed?.start ?? oldStart,
        parsed?.end ?? oldEnd,
        requestedUnit,
        reservationId,
      );
      if (!assignment.unitId) {
        throw new RoomsDataError(
          "unit_unavailable",
          "That numbered unit is unavailable for the selected time.",
          409,
          { suggestedEnd: assignment.suggestedEnd },
        );
      }
      finalUnitId = assignment.unitId;
      const selectedUnit = await tx.get<Row>(
        `SELECT label FROM rooms_resource_units WHERE id = ? AND resource_type = ?`,
        [assignment.unitId, resourceType],
      );
      resourceLabel = selectedUnit?.label ? String(selectedUnit.label) : "Study Rooms resource";
      if (!currentAllocation || currentAllocations.length !== 1) {
        throw new RoomsDataError("reservation_not_allocated", "That reservation no longer holds a numbered unit.", 409);
      }
      // Replace the allocation around the reservation update. The 026
      // BEFORE INSERT OR UPDATE trigger stamps allocation times and active
      // from the reservation row, so updating the allocation first would
      // overwrite the requested window before the exclusion check.
      const deletedAllocation = await tx.run(
        `DELETE FROM rooms_reservation_allocations
          WHERE reservation_id = ?`,
        [reservationId],
      );
      if (deletedAllocation.changes < 1) {
        throw new RoomsDataError("reservation_not_allocated", "That reservation no longer holds a numbered unit.", 409);
      }
      releaseWindow = true;
    }
    if (rowActuallyChanges) {
      await tx.run(
        `UPDATE rooms_reservations
            SET starts_at = ((booking_date + ?::TIME) AT TIME ZONE 'America/Los_Angeles'),
                ends_at = ((booking_date + ?::TIME) AT TIME ZONE 'America/Los_Angeles'),
                original_ends_at = GREATEST(
                  original_ends_at,
                  ((booking_date + ?::TIME) AT TIME ZONE 'America/Los_Angeles')
                ),
                owner_user_id = ?, display_name_snapshot = ?,
                purpose = ?, purpose_details = ?, version = version + 1,
                updated_at = CURRENT_TIMESTAMP
          WHERE id = ?`,
        [
          parsed?.start ?? oldStart,
          parsed?.end ?? oldEnd,
          parsed?.end ?? oldEnd,
          ownerUserId,
          ownerDisplayName,
          parsed?.purpose ?? row.purpose,
          finalDetails,
          reservationId,
        ],
      );
    }
    if (allocationChanged) {
      if (!finalUnitId) {
        throw new RoomsDataError("reservation_not_allocated", "That reservation no longer holds a numbered unit.", 409);
      }
      await tx.run(
        `INSERT INTO rooms_reservation_allocations
          (id, reservation_id, resource_unit_id, resource_type, starts_at, ends_at)
         VALUES (?, ?, ?, ?,
           ((?::DATE + ?::TIME) AT TIME ZONE 'America/Los_Angeles'),
           ((?::DATE + ?::TIME) AT TIME ZONE 'America/Los_Angeles'))`,
        [
          newId("ralc"),
          reservationId,
          finalUnitId,
          resourceType,
          date,
          parsed?.start ?? oldStart,
          date,
          parsed?.end ?? oldEnd,
        ],
      );
    }
    if (noteChanged) {
      if (rawInput.privateNote === null) {
        await tx.run("DELETE FROM rooms_private_notes WHERE reservation_id = ?", [reservationId]);
      } else {
        const encrypted = encryptRoomNote(String(rawInput.privateNote), reservationId);
        await tx.run(
          `INSERT INTO rooms_private_notes
            (reservation_id, encrypted_payload, encryption_iv,
             encryption_auth_tag, encryption_key_version, updated_by_user_id)
           VALUES (?, ?, ?, ?, ?, ?)
           ON CONFLICT (reservation_id) DO UPDATE SET
             encrypted_payload = EXCLUDED.encrypted_payload,
             encryption_iv = EXCLUDED.encryption_iv,
             encryption_auth_tag = EXCLUDED.encryption_auth_tag,
             encryption_key_version = EXCLUDED.encryption_key_version,
             updated_by_user_id = EXCLUDED.updated_by_user_id,
             updated_at = CURRENT_TIMESTAMP`,
          [
            reservationId,
            encrypted.ciphertext,
            encrypted.iv,
            encrypted.authTag,
            encrypted.keyVersion,
            actor.user.id,
          ],
        );
      }
    }
    if (!rowActuallyChanges && !noteChanged) return { notificationIds: [] as string[], releaseWindow: false };
    if (releaseWindow && isRoomsPriorityWorkflowEnabled()) {
      await queueRoomWaitlistAdvancement(tx, {
        date,
        start: oldStart,
        end: oldEnd,
        resourceType,
      });
    }
    await audit(tx, {
      actorUserId: actor.user.id,
      action: "coordinator_reservation_edited",
      resourceType: "reservation",
      resourceId: reservationId,
      before: {
        date,
        start: oldStart,
        end: oldEnd,
        unitId: oldUnitId,
        ownerUserId: oldOwnerUserId,
        purpose: row.purpose,
        hasDetails: Boolean(String(row.purpose_details ?? "").trim()),
        hasPrivateNote: Boolean(beforeNote),
      },
      after: {
        date,
        start: parsed?.start ?? oldStart,
        end: parsed?.end ?? oldEnd,
        unitId: finalUnitId,
        ownerUserId,
        purpose: finalPurpose,
        hasDetails: Boolean(String(finalDetails ?? "").trim()),
        hasPrivateNote: finalHasNote,
      },
      reason,
    });
    const notificationIds: string[] = [];
    if (rowActuallyChanges && (windowChanged || unitChanged || ownerChanged)) {
      const recipients = new Set<string>();
      if (ownerUserId) recipients.add(ownerUserId);
      if (ownerChanged && oldOwnerUserId) recipients.add(oldOwnerUserId);
      for (const userId of recipients) {
        notificationIds.push(await recordRoomNotification(tx, {
          userId,
          kind: "coordinator_reservation_edited",
          reservationId,
          lastMinute: roomsDecisionIsLastMinute(newStartInstant, new Date()),
          body: {
            reservationId,
            date,
            start: parsed?.start ?? oldStart,
            end: parsed?.end ?? oldEnd,
            resourceLabel,
          },
        }));
      }
    }
    return { notificationIds, releaseWindow };
  });
  await deliverRoomNotifications(db, outcome.notificationIds);
  if (outcome.releaseWindow && isRoomsPriorityWorkflowEnabled()) {
    try {
      await processRoomWaitlist(db);
    } catch {
      // The durable advancement job remains after a post-commit sweep failure.
    }
  }
  return getRoomsConsoleReservation(actor, reservationId, db);
}

async function holdConflicts(
  db: PartnerSql,
  type: RoomResourceType,
  unitId: string,
  date: string,
  start: string,
  end: string,
): Promise<Array<{ kind: "reservation" | "restoration_hold" | "waitlist_offer" | "manual_hold" | "inactive_unit"; start: string; end: string }>> {
  const conflicts: Array<{ kind: "reservation" | "restoration_hold" | "waitlist_offer" | "manual_hold" | "inactive_unit"; start: string; end: string }> = [];
  const unit = await db.get<Row>(
    `SELECT active FROM rooms_resource_units WHERE id = ? AND resource_type = ?`,
    [unitId, type],
  );
  if (!unit || !truthy(unit.active)) conflicts.push({ kind: "inactive_unit", start, end });
  const allocations = await db.all<Row>(
    `SELECT to_char(allocation.starts_at AT TIME ZONE 'America/Los_Angeles', 'HH24:MI') AS start_time,
            to_char(allocation.ends_at AT TIME ZONE 'America/Los_Angeles', 'HH24:MI') AS end_time
       FROM rooms_reservation_allocations allocation
      WHERE allocation.active AND allocation.resource_unit_id = ?
        AND allocation.starts_at < ((?::DATE + ?::TIME) AT TIME ZONE 'America/Los_Angeles')
        AND allocation.ends_at > ((?::DATE + ?::TIME) AT TIME ZONE 'America/Los_Angeles')
      ORDER BY allocation.starts_at
      LIMIT 50`,
    [unitId, date, end, date, start],
  );
  conflicts.push(...allocations.map((row) => ({ kind: "reservation" as const, start: String(row.start_time), end: String(row.end_time) })));
  const restorations = await db.all<Row>(
    `SELECT to_char(starts_at AT TIME ZONE 'America/Los_Angeles', 'HH24:MI') AS start_time,
            to_char(ends_at AT TIME ZONE 'America/Los_Angeles', 'HH24:MI') AS end_time
       FROM rooms_restoration_holds
      WHERE state = 'open' AND expires_at > CURRENT_TIMESTAMP
        AND resource_unit_id = ? AND resource_type = ? AND booking_date = ?::DATE
        AND starts_at < ((?::DATE + ?::TIME) AT TIME ZONE 'America/Los_Angeles')
        AND ends_at > ((?::DATE + ?::TIME) AT TIME ZONE 'America/Los_Angeles')
      LIMIT 50`,
    [unitId, type, date, date, end, date, start],
  );
  conflicts.push(...restorations.map((row) => ({ kind: "restoration_hold" as const, start: String(row.start_time), end: String(row.end_time) })));
  const offers = await db.all<Row>(
    `SELECT to_char(offer.starts_at AT TIME ZONE 'America/Los_Angeles', 'HH24:MI') AS start_time,
            to_char(offer.ends_at AT TIME ZONE 'America/Los_Angeles', 'HH24:MI') AS end_time
       FROM rooms_waitlist_offers offer
      WHERE offer.state = 'pending' AND offer.expires_at > CURRENT_TIMESTAMP
        AND offer.offered_unit_id = ? AND offer.resource_type = ? AND offer.booking_date = ?::DATE
        AND offer.starts_at < ((?::DATE + ?::TIME) AT TIME ZONE 'America/Los_Angeles')
        AND offer.ends_at > ((?::DATE + ?::TIME) AT TIME ZONE 'America/Los_Angeles')
      LIMIT 50`,
    [unitId, type, date, date, end, date, start],
  );
  conflicts.push(...offers.map((row) => ({ kind: "waitlist_offer" as const, start: String(row.start_time), end: String(row.end_time) })));
  const holds = await manualHoldBlocks(db, type, date, start, end);
  conflicts.push(...holds
    .filter((row) => String(row.resource_unit_id) === unitId)
    .map((row) => ({ kind: "manual_hold" as const, start: String(row.start), end: String(row.end) })));
  return conflicts;
}

function holdKind(value: unknown): RoomHoldKind {
  if (value === "maintenance" || value === "safety" || value === "coordinator_reserved") return value;
  throw new RoomsDataError("invalid_request", "Choose a valid hold kind.");
}

export async function createRoomsManualHold(
  actor: PartnerActor,
  rawInput: Row,
  db: PartnerSql = getPartnerDb(),
): Promise<RoomManualHoldDetail> {
  requireConsoleFeature();
  await authorizeManualHold(actor, db);
  const type = roomResourceType(rawInput.resourceType);
  if (!type) throw new RoomsDataError("invalid_request", "Choose a study room, whiteboard, or TV.");
  const unitId = text(rawInput.unitId, "Numbered unit", 120);
  const date = consoleDate(rawInput.date);
  const input = parseBookingInput({
    date,
    start: rawInput.start,
    end: rawInput.end,
    resourceType: type,
    purpose: "blocked",
  }, { privateNote: false, allowBlocked: true });
  const kind = holdKind(rawInput.kind);
  const label = text(rawInput.label, "Hold label", 160);
  const reason = requiredReason(rawInput.reason, "Hold reason", 500);
  const holdId = newId("rhld");
  await db.transaction(async (tx) => {
    await scheduleDayLock(tx, date);
    await advisoryLock(tx, `rooms-capacity:${date}:${type}`);
    const endInstant = await zonedInstant(tx, date, input.end);
    if (endInstant.getTime() <= Date.now()) {
      throw new RoomsDataError("hold_in_past", "A manual hold must end in the future.");
    }
    const open = await unitIsOpenForWindow(tx, {
      resourceType: type,
      unitId,
      date,
      start: input.start,
      end: input.end,
      lockHeld: true,
    });
    const conflicts = await holdConflicts(tx, type, unitId, date, input.start, input.end);
    if (!open || conflicts.length) {
      throw new RoomsDataError(
        "hold_conflict",
        "That unit is not available for the selected time.",
        409,
        { conflicts },
      );
    }
    await ensureScheduleIsOpen(tx, date, input.start, input.end);
    await tx.run(
      `INSERT INTO rooms_resource_holds
        (id, resource_type, resource_unit_id, booking_date, starts_at, ends_at,
         hold_kind, label, reason, created_by_user_id)
       VALUES (?, ?, ?, ?::DATE,
         ((?::DATE + ?::TIME) AT TIME ZONE 'America/Los_Angeles'),
         ((?::DATE + ?::TIME) AT TIME ZONE 'America/Los_Angeles'),
         ?, ?, ?, ?)`,
      [holdId, type, unitId, date, date, input.start, date, input.end, kind, label, reason, actor.user.id],
    );
    await audit(tx, {
      actorUserId: actor.user.id,
      action: "manual_hold_created",
      resourceType: "manual_hold",
      resourceId: holdId,
      after: { unitId, date, start: input.start, end: input.end, kind, label },
      reason,
    });
  });
  return getRoomsManualHold(actor, holdId, db);
}

export async function getRoomsManualHold(
  actor: PartnerActor,
  holdIdValue: string,
  db: PartnerSql = getPartnerDb(),
): Promise<RoomManualHoldDetail> {
  const capabilities = await authorizeManualHold(actor, db);
  void capabilities;
  const holdId = text(holdIdValue, "Manual hold", 80);
  return holdDetailFromRow(await holdDetailRow(db, holdId));
}

export async function listRoomsManualHolds(
  actor: PartnerActor,
  dateValue: string,
  db: PartnerSql = getPartnerDb(),
): Promise<RoomManualHold[]> {
  const capabilities = await authorizeManualHold(actor, db);
  void capabilities;
  const date = consoleDate(dateValue);
  return (await manualHoldsForDate(db, date)).map(holdProjection);
}

export async function endRoomsManualHold(
  actor: PartnerActor,
  holdIdValue: string,
  rawInput: Row,
  db: PartnerSql = getPartnerDb(),
): Promise<RoomManualHoldDetail> {
  const capabilities = await authorizeManualHold(actor, db);
  void capabilities;
  const holdId = text(holdIdValue, "Manual hold", 80);
  const endingReason = requiredReason(rawInput.endingReason, "Ending reason", 500);
  const outcome = await db.transaction(async (tx) => {
    await advisoryLock(tx, `rooms-manual-hold:${holdId}`);
    const hold = await tx.get<Row>(
      `SELECT hold.*, to_char(hold.booking_date, 'YYYY-MM-DD') AS booking_date_text,
              to_char(hold.starts_at AT TIME ZONE 'America/Los_Angeles', 'HH24:MI') AS start_time,
              to_char(hold.ends_at AT TIME ZONE 'America/Los_Angeles', 'HH24:MI') AS end_time
         FROM rooms_resource_holds hold WHERE hold.id = ? FOR UPDATE`,
      [holdId],
    );
    if (!hold) throw new RoomsDataError("not_found", "Manual hold not found.", 404);
    const date = String(hold.booking_date_text ?? hold.booking_date);
    await scheduleDayLock(tx, date);
    await advisoryLock(tx, `rooms-capacity:${date}:${String(hold.resource_type)}`);
    if (!truthy(hold.active)) return { changed: false };
    await tx.run(
      `UPDATE rooms_resource_holds
          SET active = FALSE, ended_at = CURRENT_TIMESTAMP,
              ended_by_user_id = ?, ending_reason = ?
        WHERE id = ? AND active`,
      [actor.user.id, endingReason, holdId],
    );
    if (isRoomsPriorityWorkflowEnabled()) {
      await queueRoomWaitlistAdvancement(tx, {
        date,
        start: String(hold.start_time),
        end: String(hold.end_time),
        resourceType: String(hold.resource_type) as RoomResourceType,
      });
    }
    await audit(tx, {
      actorUserId: actor.user.id,
      action: "manual_hold_ended",
      resourceType: "manual_hold",
      resourceId: holdId,
      before: { active: true },
      after: { active: false },
      reason: endingReason,
    });
    return { changed: true };
  });
  if (outcome.changed && isRoomsPriorityWorkflowEnabled()) {
    try {
      await processRoomWaitlist(db);
    } catch {
      // The durable advancement job remains available for the next sweep.
    }
  }
  return getRoomsManualHold(actor, holdId, db);
}

async function pushDeliveryRow(db: PartnerSql, notificationId: string): Promise<Row> {
  const row = await db.get<Row>(
    `SELECT delivery.*, notification.kind
       FROM rooms_notification_deliveries delivery
       JOIN rooms_notifications notification ON notification.id = delivery.notification_id
      WHERE delivery.notification_id = ? AND delivery.channel = 'push'`,
    [notificationId],
  );
  if (!row) throw new RoomsDataError("not_found", "Push delivery not found.", 404);
  return row;
}

export async function retryRoomsPushDelivery(
  actor: PartnerActor,
  notificationIdValue: string,
  db: PartnerSql = getPartnerDb(),
): Promise<{ notificationId: string; outcome: string; failureCode: string | null; retries: number }> {
  requireConsoleFeature();
  await authorizeConsole(actor, db);
  const notificationId = text(notificationIdValue, "Notification", 80);
  await db.transaction(async (tx) => {
    await advisoryLock(tx, `rooms-push-follow-up:${notificationId}`);
    const delivery = await tx.get<Row>(
      `SELECT * FROM rooms_notification_deliveries
        WHERE notification_id = ? AND channel = 'push' FOR UPDATE`,
      [notificationId],
    );
    if (!delivery) throw new RoomsDataError("not_found", "Push delivery not found.", 404);
    const resolved = await tx.get<Row>(
      `SELECT id FROM rooms_push_follow_ups
        WHERE notification_id = ? AND action = 'resolved' LIMIT 1`,
      [notificationId],
    );
    if (resolved) throw new RoomsDataError("already_resolved", "This push failure is already resolved.", 409);
    if (String(delivery.outcome) === "sent") {
      throw new RoomsDataError("already_delivered", "This notification was already delivered.", 409);
    }
    const recent = await tx.get<Row>(
      `SELECT id FROM rooms_push_follow_ups
        WHERE notification_id = ? AND action = 'retried'
          AND created_at > CURRENT_TIMESTAMP - INTERVAL '60 seconds'
        LIMIT 1`,
      [notificationId],
    );
    if (recent) throw new RoomsDataError("retry_too_soon", "Retry this push after 60 seconds.", 409);
    await tx.run(
      `INSERT INTO rooms_push_follow_ups (id, notification_id, action, actor_user_id)
       VALUES (?, ?, 'retried', ?)`,
      [newId("rpfu"), notificationId, actor.user.id],
    );
    await audit(tx, {
      actorUserId: actor.user.id,
      action: "push_follow_up_retried",
      resourceType: "notification",
      resourceId: notificationId,
      after: { notificationId, outcome: String(delivery.outcome) },
    });
  });
  await deliverRoomNotifications(db, [notificationId]);
  const delivery = await pushDeliveryRow(db, notificationId);
  const retries = await db.get<Row>(
    `SELECT COUNT(*)::INTEGER AS count FROM rooms_push_follow_ups
      WHERE notification_id = ? AND action = 'retried'`,
    [notificationId],
  );
  return {
    notificationId,
    outcome: String(delivery.outcome),
    failureCode: delivery.failure_code ? String(delivery.failure_code) : null,
    retries: countOf(retries),
  };
}

export async function resolveRoomsPushFailure(
  actor: PartnerActor,
  notificationIdValue: string,
  rawInput: Row,
  db: PartnerSql = getPartnerDb(),
): Promise<{ notificationId: string; resolved: true }> {
  requireConsoleFeature();
  await authorizeConsole(actor, db);
  const notificationId = text(notificationIdValue, "Notification", 80);
  const reason = requiredReason(rawInput.reason, "Resolution reason", 300);
  await db.transaction(async (tx) => {
    await advisoryLock(tx, `rooms-push-follow-up:${notificationId}`);
    const delivery = await tx.get<Row>(
      `SELECT * FROM rooms_notification_deliveries
        WHERE notification_id = ? AND channel = 'push' FOR UPDATE`,
      [notificationId],
    );
    if (!delivery) throw new RoomsDataError("not_found", "Push delivery not found.", 404);
    const resolved = await tx.get<Row>(
      `SELECT id FROM rooms_push_follow_ups
        WHERE notification_id = ? AND action = 'resolved' LIMIT 1`,
      [notificationId],
    );
    if (resolved) throw new RoomsDataError("already_resolved", "This push failure is already resolved.", 409);
    await tx.run(
      `INSERT INTO rooms_push_follow_ups
        (id, notification_id, action, reason, actor_user_id)
       VALUES (?, ?, 'resolved', ?, ?)`,
      [newId("rpfu"), notificationId, reason, actor.user.id],
    );
    await audit(tx, {
      actorUserId: actor.user.id,
      action: "push_follow_up_resolved",
      resourceType: "notification",
      resourceId: notificationId,
      after: { notificationId, resolved: true },
      reason,
    });
  });
  return { notificationId, resolved: true };
}

export async function revokeRoomsTransferAsCoordinator(
  actor: PartnerActor,
  offerIdValue: string,
  rawInput: Row,
  db: PartnerSql = getPartnerDb(),
): Promise<{ offerId: string; state: "revoked" }> {
  requireConsoleFeature();
  if (!isRoomsDayOfEnhancementsEnabled()) {
    throw new RoomsDataError("not_found", "Resource not found.", 404);
  }
  await authorizeConsole(actor, db);
  const offerId = text(offerIdValue, "Transfer offer", 80);
  const reason = requiredReason(rawInput.reason, "Revocation reason", 500);
  const outcome = await db.transaction(async (tx) => {
    await advisoryLock(tx, `rooms-transfer-offer:${offerId}`);
    const offer = await tx.get<Row>(
      `SELECT offer.*, reservation.version AS reservation_version,
              to_char(reservation.booking_date, 'YYYY-MM-DD') AS booking_date_text,
              to_char(offer.starts_at AT TIME ZONE 'America/Los_Angeles', 'HH24:MI') AS start_time,
              to_char(offer.ends_at AT TIME ZONE 'America/Los_Angeles', 'HH24:MI') AS end_time,
              allocation.resource_type
         FROM rooms_reservation_transfers offer
         JOIN rooms_reservations reservation ON reservation.id = offer.reservation_id
         LEFT JOIN rooms_reservation_allocations allocation
           ON allocation.reservation_id = reservation.id AND allocation.active
        WHERE offer.id = ? FOR UPDATE OF offer`,
      [offerId],
    );
    if (!offer) throw new RoomsDataError("not_found", "Transfer offer not found.", 404);
    const date = String(offer.booking_date_text ?? offer.booking_date);
    const resourceType = String(offer.resource_type ?? "room") as RoomResourceType;
    await scheduleDayLock(tx, date);
    await advisoryLock(tx, `rooms-capacity:${date}:${resourceType}`);
    if (String(offer.state) !== "pending") {
      throw new RoomsDataError("already_resolved", "That transfer offer is closed.", 409);
    }
    await tx.run(
      `UPDATE rooms_reservation_transfers
          SET state = 'revoked', responded_at = CURRENT_TIMESTAMP,
              responded_by_user_id = ?
        WHERE id = ? AND state = 'pending'`,
      [actor.user.id, offerId],
    );
    await audit(tx, {
      actorUserId: actor.user.id,
      action: "reservation_transfer_revoked_by_coordinator",
      resourceType: "reservation_transfer",
      resourceId: offerId,
      before: { state: "pending" },
      after: { state: "revoked", reservationId: String(offer.reservation_id) },
      reason,
    });
    const notificationId = await recordRoomNotification(tx, {
      userId: String(offer.offered_by_user_id),
      kind: "transfer_revoked",
      reservationId: String(offer.reservation_id),
      body: {
        reservationId: String(offer.reservation_id),
        date,
        start: String(offer.start_time ?? ""),
        end: String(offer.end_time ?? ""),
      },
    });
    return { notificationIds: [notificationId] };
  });
  await deliverRoomNotifications(db, outcome.notificationIds);
  return { offerId, state: "revoked" };
}

export async function processRoomsWaitlistNow(
  actor: PartnerActor,
  db: PartnerSql = getPartnerDb(),
): Promise<{ expired: number; offered: number }> {
  if (!isRoomsPriorityWorkflowEnabled()) {
    throw new RoomsDataError("not_found", "Resource not found.", 404);
  }
  requireRoomsModule(actor);
  await ensureRoomsSchema(db);
  await requireRoomManager(actor, db);
  await db.transaction((tx) => audit(tx, {
    actorUserId: actor.user.id,
    action: "waitlist_processed_by_coordinator",
    resourceType: "waitlist",
    after: { requested: true },
  }));
  const result = await processRoomWaitlist(db);
  await db.transaction((tx) => audit(tx, {
    actorUserId: actor.user.id,
    action: "waitlist_processed_by_coordinator",
    resourceType: "waitlist",
    after: { expired: result.expired, offered: result.offered },
  }));
  return { expired: result.expired, offered: result.offered };
}

async function summaryQueueAge(
  db: PartnerSql,
  feature: boolean,
  query: string,
  params: unknown[] = [],
) {
  if (!feature) return { pending: 0, oldestAgeMinutes: null };
  const result = await countAndOldest(db, query, params);
  return { pending: result.count, oldestAgeMinutes: result.oldestAgeMinutes };
}

export async function getRoomsConsoleSummary(
  actor: PartnerActor,
  daysValue: unknown = 30,
  db: PartnerSql = getPartnerDb(),
): Promise<RoomConsoleSummary> {
  requireConsoleFeature();
  const features = await authorizeConsole(actor, db);
  const parsedDays = Number(daysValue);
  const days = Number.isFinite(parsedDays) ? Math.max(1, Math.min(90, Math.trunc(parsedDays))) : 30;
  const windowParams = [String(days)];
  const queueAges = {
    access: await summaryQueueAge(db, true, `SELECT COUNT(*)::INTEGER AS count, MIN(requested_at) AS oldest_at FROM rooms_access_requests WHERE status = 'pending'`),
    overrides: await summaryQueueAge(db, features.priorityWorkflows, `SELECT COUNT(*)::INTEGER AS count, MIN(submitted_at) AS oldest_at FROM rooms_override_requests WHERE status IN ('pending', 'awaiting_owner')`),
    appeals: await summaryQueueAge(db, features.priorityWorkflows, `SELECT COUNT(*)::INTEGER AS count, MIN(created_at) AS oldest_at FROM rooms_override_appeals WHERE status = 'pending'`),
    waitlist: await summaryQueueAge(db, features.priorityWorkflows, `SELECT COUNT(*)::INTEGER AS count, MIN(requested_at) AS oldest_at FROM rooms_waitlist_entries WHERE status IN ('waiting', 'offered')`),
    transfers: await summaryQueueAge(db, features.dayOfEnhancements, `SELECT COUNT(*)::INTEGER AS count, MIN(offer.created_at) AS oldest_at FROM rooms_reservation_transfers offer JOIN rooms_reservations reservation ON reservation.id = offer.reservation_id WHERE offer.state = 'pending' AND offer.reservation_version_at_offer = reservation.version`),
    issues: await summaryQueueAge(db, features.dayOfEnhancements, `SELECT COUNT(*)::INTEGER AS count, MIN(created_at) AS oldest_at FROM rooms_resource_issue_reports WHERE status = 'open'`),
    pushFailures: await summaryQueueAge(db, true, `SELECT COUNT(*)::INTEGER AS count, MIN(notification.created_at) AS oldest_at FROM rooms_notification_deliveries delivery JOIN rooms_notifications notification ON notification.id = delivery.notification_id WHERE delivery.channel = 'push' AND (delivery.outcome IN ('failed', 'unavailable') OR (delivery.outcome = 'queued' AND delivery.attempted_at < CURRENT_TIMESTAMP - INTERVAL '10 minutes')) AND NOT EXISTS (SELECT 1 FROM rooms_push_follow_ups resolved WHERE resolved.notification_id = notification.id AND resolved.action = 'resolved')`),
    restorations: await summaryQueueAge(db, features.priorityWorkflows, `SELECT COUNT(*)::INTEGER AS count, MIN(created_at) AS oldest_at FROM rooms_restoration_holds WHERE state = 'open' AND expires_at > CURRENT_TIMESTAMP`),
    misuse: await summaryQueueAge(db, features.priorityWorkflows, `SELECT COUNT(*)::INTEGER AS count, MIN(starts_at) AS oldest_at FROM rooms_override_suspensions WHERE lifted_at IS NULL AND expired_at IS NULL`),
  };
  const outcomes = await db.all<Row>(
    `SELECT requester_priority_level,
            COALESCE(resolution, outcome) AS outcome,
            COUNT(*)::INTEGER AS count
       FROM rooms_override_decisions
      WHERE created_at >= CURRENT_TIMESTAMP - (? || ' days')::INTERVAL
      GROUP BY requester_priority_level, COALESCE(resolution, outcome)
      ORDER BY requester_priority_level, outcome`,
    windowParams,
  );
  const lastMinute = await db.get<Row>(
    `SELECT COUNT(DISTINCT COALESCE(reservation_id, request_id, id))::INTEGER AS count
       FROM rooms_notifications
      WHERE last_minute AND created_at >= CURRENT_TIMESTAMP - (? || ' days')::INTERVAL`,
    windowParams,
  );
  const openPush = await db.get<Row>(
    `SELECT COUNT(*)::INTEGER AS count
       FROM rooms_notification_deliveries delivery
      WHERE delivery.channel = 'push'
        AND (delivery.outcome IN ('failed', 'unavailable')
          OR (delivery.outcome = 'queued' AND delivery.attempted_at < CURRENT_TIMESTAMP - INTERVAL '10 minutes'))
        AND NOT EXISTS (
          SELECT 1 FROM rooms_push_follow_ups resolved
           WHERE resolved.notification_id = delivery.notification_id AND resolved.action = 'resolved'
        )`,
  );
  const followUps = await db.all<Row>(
    `SELECT action, COUNT(*)::INTEGER AS count
       FROM rooms_push_follow_ups
      WHERE created_at >= CURRENT_TIMESTAMP - (? || ' days')::INTERVAL
      GROUP BY action`,
    windowParams,
  );
  const followUpCounts = new Map(followUps.map((row) => [String(row.action), countOf(row)]));
  const restorationCounts = await db.get<Row>(
    `SELECT
       COUNT(*) FILTER (WHERE created_at >= CURRENT_TIMESTAMP - (? || ' days')::INTERVAL)::INTEGER AS holds_created,
       COUNT(*) FILTER (WHERE state = 'claimed' AND updated_at >= CURRENT_TIMESTAMP - (? || ' days')::INTERVAL)::INTEGER AS claimed,
       COUNT(*) FILTER (WHERE state = 'expired' AND updated_at >= CURRENT_TIMESTAMP - (? || ' days')::INTERVAL)::INTEGER AS expired
       FROM rooms_restoration_holds`,
    [String(days), String(days), String(days)],
  );
  const misuseCounts = await db.get<Row>(
    `SELECT
       COUNT(*) FILTER (WHERE lifted_at IS NULL AND expired_at IS NULL)::INTEGER AS active_count,
       COUNT(*) FILTER (WHERE created_at >= CURRENT_TIMESTAMP - (? || ' days')::INTERVAL)::INTEGER AS window_count
       FROM rooms_override_suspensions`,
    windowParams,
  );
  const editCount = await db.get<Row>(
    `SELECT COUNT(*)::INTEGER AS count FROM rooms_audit_events
      WHERE action = 'coordinator_reservation_edited'
        AND created_at >= CURRENT_TIMESTAMP - (? || ' days')::INTERVAL`,
    windowParams,
  );
  const holdCount = await db.get<Row>(
    `SELECT COUNT(*)::INTEGER AS count FROM rooms_audit_events
      WHERE action = 'manual_hold_created'
        AND created_at >= CURRENT_TIMESTAMP - (? || ' days')::INTERVAL`,
    windowParams,
  );
  const activeHolds = await db.get<Row>(
    "SELECT COUNT(*)::INTEGER AS count FROM rooms_resource_holds WHERE active",
  );
  return {
    windowDays: days,
    generatedAt: new Date().toISOString(),
    queueAges,
    outcomesByCategory: outcomes.map((row) => ({
      priorityLevel: Number(row.requester_priority_level) as RoomPriorityLevel,
      outcome: String(row.outcome),
      count: countOf(row),
    })),
    lastMinuteChanges: countOf(lastMinute),
    pushFailures: {
      open: countOf(openPush),
      retried: followUpCounts.get("retried") ?? 0,
      resolved: followUpCounts.get("resolved") ?? 0,
    },
    restorations: {
      holdsCreated: Number(restorationCounts?.holds_created ?? 0),
      claimed: Number(restorationCounts?.claimed ?? 0),
      expired: Number(restorationCounts?.expired ?? 0),
    },
    misuseFlags: {
      activeSuspensions: Number(misuseCounts?.active_count ?? 0),
      suspensionsInWindow: Number(misuseCounts?.window_count ?? 0),
    },
    coordinatorEdits: countOf(editCount),
    manualHoldsCreated: countOf(holdCount),
    activeManualHolds: countOf(activeHolds),
  };
}
