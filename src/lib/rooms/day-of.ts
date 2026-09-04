import { getPartnerDb, type PartnerSql } from "@/lib/partner/db";
import { newId } from "@/lib/partner/crypto";
import type { PartnerActor } from "@/lib/partner/types";

import { getRoomCapabilities, requireRoomManager } from "./authorization";
import { isRoomsDayOfEnhancementsEnabled } from "./flags";
import {
  advisoryLock,
  audit,
  dateOnly,
  ensureRoomsSchema,
  ensureScheduleIsOpen,
  iso,
  lockedReservation,
  requireNoAccountTransferInProgress,
  requireRoomsApprovedMember,
  requireRoomsModule,
  scheduleDayLock,
  text,
  unitIsOpenForWindow,
  validDate,
  type Row,
} from "./internals";
import {
  deliverRoomNotifications,
  recordRoomNotification,
} from "./notifications";
import {
  lasVegasDate,
  parseRoomMinutes,
  publicPurpose,
  publicRoomName,
  roomBookingError,
  roomTime,
  upcomingRoomDates,
} from "./policy";
import { assertSafeOverrideReason } from "./priority";
import {
  ROOM_DEFAULT_REMINDER_LEAD_MINUTES,
  ROOM_REMINDER_LEAD_MINUTES,
  RoomsDataError,
  type RoomDayOfReservationState,
  type RoomIssueReportView,
  type RoomPurpose,
  type RoomReminderLeadMinutes,
  type RoomResourceType,
  type RoomTransferOfferState,
  type RoomTransferOfferView,
} from "./types";

/**
 * Section 5 — Study Rooms day-of reservation tools.
 *
 * Everything here sits behind the disabled `ROOMS_DAY_OF_ENHANCEMENTS_ENABLED`
 * child flag. Four locked boundaries shape the whole file:
 *
 *   1. A missing check-in is a fact a coordinator may read after 15 minutes and
 *      nothing else. No no-show history exists, no penalty is applied, and
 *      nothing is ever cancelled, released, or altered because somebody did not
 *      tap "I'm here".
 *   2. An extension moves only the END of a reservation, only while the SAME
 *      numbered unit stays open for the added window, and only under the same
 *      operating hours, service blocks, closures, restoration holds, and unit
 *      conflicts that ordinary booking obeys.
 *   3. An issue report never changes availability. It creates no hold, blocks
 *      no booking, and closes no resource; a coordinator who needs a resource
 *      closed still creates a separate manual hold.
 *   4. Nothing in a calendar export, a notification, or another member's view
 *      carries a full name, a coordinator reason, or somebody's free text. The
 *      purpose reaches an export only when the owner explicitly asks for it.
 *
 * Lock order matches Section 4 exactly. The override engine takes
 * `rooms-override-request` → `rooms-reservation` → `rooms-schedule` →
 * `rooms-capacity`; every mutation here starts at `rooms-reservation` (a
 * transfer response starts one level earlier at its own `rooms-transfer-offer`
 * scope, which no override transaction ever holds), so the two paths queue on
 * the reservation instead of deadlocking.
 */

function requireDayOfFeature(): void {
  if (!isRoomsDayOfEnhancementsEnabled()) {
    throw new RoomsDataError("not_found", "Resource not found.", 404);
  }
}

function tsz(value: unknown): Date {
  return value instanceof Date ? value : new Date(String(value));
}

function requireOwner(row: Row, actor: PartnerActor, action: string): void {
  if (!row.owner_user_id || String(row.owner_user_id) !== actor.user.id) {
    throw new RoomsDataError("forbidden", `You may ${action} only your own reservation.`, 403);
  }
}

function reservationDate(row: Row): string {
  return String(row.booking_date_text ?? dateOnly(row.booking_date));
}

/** `ensureScheduleIsOpen` as a predicate, for read-only projections. */
async function scheduleIsOpen(
  db: PartnerSql,
  date: string,
  start: string,
  end: string,
): Promise<boolean> {
  try {
    await ensureScheduleIsOpen(db, date, start, end);
    return true;
  } catch (error) {
    if (error instanceof RoomsDataError) return false;
    throw error;
  }
}

async function activeAllocation(db: PartnerSql, reservationId: string): Promise<Row> {
  const row = await db.get<Row>(
    `SELECT allocation.id, allocation.resource_unit_id, allocation.resource_type,
            unit.label AS unit_label
       FROM rooms_reservation_allocations allocation
       LEFT JOIN rooms_resource_units unit ON unit.id = allocation.resource_unit_id
      WHERE allocation.reservation_id = ? AND allocation.active
      ORDER BY allocation.resource_type, allocation.id
      LIMIT 1`,
    [reservationId],
  );
  if (!row) {
    throw new RoomsDataError(
      "reservation_not_allocated",
      "That reservation no longer holds a numbered unit.",
      409,
    );
  }
  return row;
}

/**
 * Every write that changes a reservation must name the version it read.
 *
 * This used to pass silently when the field was absent, which meant a client
 * that simply omitted it got a blind write — exactly the "displace the wrong
 * version of a reservation" failure the plan forbids. A missing version is now
 * a 400, not a shrug.
 */
function requireVersion(row: Row, expected: unknown): void {
  if (expected === undefined || expected === null || expected === "") {
    throw new RoomsDataError(
      "reservation_version_required",
      "Reload the reservation and try again: this change must name the version you read.",
      400,
    );
  }
  const requested = Number(expected);
  if (!Number.isInteger(requested) || requested !== Number(row.version)) {
    throw new RoomsDataError(
      "reservation_version_conflict",
      "That reservation changed while you were reading it. Reload and try again.",
      409,
      { currentVersion: Number(row.version) },
    );
  }
}

// ---------------------------------------------------------------------------
// 1. Optional "I'm here" check-in
// ---------------------------------------------------------------------------

/** Coordinators may read "not checked in" only after this much of the slot. */
export const ROOMS_CHECK_IN_GRACE_MS = 15 * 60 * 1000;

/**
 * Record the optional check-in. It is owner-only, idempotent, and by nature
 * happens after the reservation starts — the strict post-start boundary that
 * blocks every other mutation does not apply, because this writes a separate
 * fact and never touches the reservation row.
 */
export async function checkInToRoomReservation(
  actor: PartnerActor,
  reservationIdValue: unknown,
  db: PartnerSql = getPartnerDb(),
) {
  requireRoomsModule(actor);
  requireDayOfFeature();
  await ensureRoomsSchema(db);
  const reservationId = text(reservationIdValue, "Reservation", 80);
  return db.transaction(async (tx) => {
    await advisoryLock(tx, `rooms-reservation:${reservationId}`);
    const row = await lockedReservation(tx, reservationId);
    requireOwner(row, actor, "check in to");
    if (String(row.status) !== "confirmed") {
      throw new RoomsDataError("not_active", "This reservation is no longer active.", 409);
    }
    const existing = await tx.get<Row>(
      `SELECT id, checked_in_at FROM rooms_reservation_check_ins WHERE reservation_id = ?`,
      [reservationId],
    );
    if (existing) {
      return {
        id: String(existing.id),
        reservationId,
        checkedInAt: iso(existing.checked_in_at),
        changed: false,
      };
    }
    const now = new Date();
    const startsAt = tsz(row.starts_at);
    const endsAt = tsz(row.ends_at);
    if (now.getTime() < startsAt.getTime()) {
      throw new RoomsDataError(
        "check_in_not_open",
        "Check in once your reservation has started.",
        409,
        { startsAt: startsAt.toISOString() },
      );
    }
    if (now.getTime() >= endsAt.getTime()) {
      throw new RoomsDataError(
        "check_in_closed",
        "That reservation has already ended.",
        409,
      );
    }
    const id = newId("rchk");
    await tx.run(
      `INSERT INTO rooms_reservation_check_ins
        (id, reservation_id, member_user_id, booking_date)
       VALUES (?, ?, ?, ?::DATE)`,
      [id, reservationId, actor.user.id, reservationDate(row)],
    );
    await audit(tx, {
      actorUserId: actor.user.id,
      action: "reservation_checked_in",
      resourceType: "reservation_check_in",
      resourceId: id,
      after: { reservationId, date: reservationDate(row), start: String(row.start_time) },
    });
    return { id, reservationId, checkedInAt: now.toISOString(), changed: true };
  });
}

/**
 * The coordinator-only view, and only for the day that is actually running.
 *
 * Fifteen minutes after a slot starts, a reservation with no check-in reads
 * "not checked in" — and that is the entire consequence. The reservation is
 * returned exactly as it stands: still confirmed, still holding its unit, with
 * no penalty, no history, and no release.
 *
 * The date is pinned to the current Las Vegas day on purpose. Serving any date
 * would have turned a live operational aid into exactly the thing the plan
 * forbids: a coordinator could walk back through past Tuesdays and Saturdays
 * and reconstruct who never checked in. There is no no-show history, so this
 * surface must not be able to compute one either. Yesterday's absence is
 * unreadable here, and nothing else in the app records it.
 */
export async function listRoomCheckInStatus(
  actor: PartnerActor,
  dateValue: unknown,
  db: PartnerSql = getPartnerDb(),
) {
  requireRoomsModule(actor);
  requireDayOfFeature();
  await ensureRoomsSchema(db);
  await requireRoomManager(actor, db);
  const date = validDate(dateValue);
  const today = lasVegasDate();
  if (date !== today) {
    throw new RoomsDataError(
      "check_in_status_unavailable",
      "Check-in status is available only for today. Study Rooms keeps no attendance history.",
      400,
      { today },
    );
  }
  const rows = await db.all<Row>(
    `SELECT reservation.id, reservation.owner_user_id,
            COALESCE(profile.display_name, reservation.display_name_snapshot) AS display_name,
            to_char(reservation.booking_date, 'YYYY-MM-DD') AS booking_date_text,
            to_char(reservation.starts_at AT TIME ZONE 'America/Los_Angeles', 'HH24:MI') AS start_time,
            to_char(reservation.ends_at AT TIME ZONE 'America/Los_Angeles', 'HH24:MI') AS end_time,
            reservation.starts_at, reservation.purpose,
            unit.label AS unit_label, allocation.resource_type,
            check_in.checked_in_at
       FROM rooms_reservations reservation
       LEFT JOIN partner_profiles profile ON profile.id = reservation.owner_user_id
       LEFT JOIN rooms_reservation_allocations allocation
         ON allocation.reservation_id = reservation.id AND allocation.active
       LEFT JOIN rooms_resource_units unit ON unit.id = allocation.resource_unit_id
       LEFT JOIN rooms_reservation_check_ins check_in
         ON check_in.reservation_id = reservation.id
      WHERE reservation.booking_date = ?::DATE
        AND reservation.status = 'confirmed'
        AND reservation.owner_user_id IS NOT NULL
      ORDER BY reservation.starts_at, reservation.id`,
    [date],
  );
  const now = Date.now();
  return {
    date,
    reservations: rows.map((row) => {
      const startsAt = tsz(row.starts_at).getTime();
      const checkedInAt = row.checked_in_at ? iso(row.checked_in_at) : null;
      return {
        reservationId: String(row.id),
        displayName: String(row.display_name),
        start: String(row.start_time),
        end: String(row.end_time),
        unitLabel: row.unit_label ? String(row.unit_label) : "Study Rooms resource",
        purposeLabel: publicPurpose(row.purpose as RoomPurpose),
        checkedInAt,
        // The only derived state Section 5 creates. It is a display fact; no
        // code anywhere reads it to decide availability or to cancel anything.
        notCheckedIn: !checkedInAt && now >= startsAt + ROOMS_CHECK_IN_GRACE_MS,
      };
    }),
  };
}

// ---------------------------------------------------------------------------
// 2. Conflict-safe one-tap extension
// ---------------------------------------------------------------------------

export const ROOMS_EXTENSION_INCREMENT_MINUTES = 30;

/**
 * One tap, one half hour. A request may add exactly 30 minutes and nothing
 * else: a member who wants an hour taps twice, and the second tap re-runs every
 * availability check against the schedule as it stands after the first. A
 * single call for 120 minutes would have checked one long window once and
 * handed out an hour and a half the plan never authorised in one step.
 */
function parseAdditionalMinutes(value: unknown): number {
  if (value === undefined || value === null || value === "") {
    return ROOMS_EXTENSION_INCREMENT_MINUTES;
  }
  if (Number(value) !== ROOMS_EXTENSION_INCREMENT_MINUTES) {
    throw new RoomsDataError(
      "invalid_extension",
      "Extensions are made one 30-minute increment at a time.",
      400,
    );
  }
  return ROOMS_EXTENSION_INCREMENT_MINUTES;
}

/**
 * Extend a reservation by whole 30-minute increments.
 *
 * An in-progress reservation is exactly what this is for, so the strict
 * post-start boundary is deliberately relaxed here — but only in one direction:
 * the start never moves, and a reservation that has already ended cannot be
 * extended at all. Every ordinary scheduling boundary still applies to the
 * ADDED window, including the restoration holds another member is owed.
 */
export async function extendRoomReservation(
  actor: PartnerActor,
  reservationIdValue: unknown,
  rawInput: Row = {},
  db: PartnerSql = getPartnerDb(),
) {
  requireRoomsModule(actor);
  requireDayOfFeature();
  await ensureRoomsSchema(db);
  const reservationId = text(reservationIdValue, "Reservation", 80);
  const additionalMinutes = parseAdditionalMinutes(rawInput.additionalMinutes);
  return db.transaction(async (tx) => {
    await advisoryLock(tx, `rooms-reservation:${reservationId}`);
    const row = await lockedReservation(tx, reservationId);
    requireOwner(row, actor, "extend");
    if (String(row.status) !== "confirmed") {
      throw new RoomsDataError("not_active", "This reservation is no longer active.", 409);
    }
    requireVersion(row, rawInput.version);
    const now = new Date();
    if (now.getTime() >= tsz(row.ends_at).getTime()) {
      throw new RoomsDataError(
        "reservation_ended",
        "That reservation has already ended and can no longer be extended.",
        409,
      );
    }
    const date = reservationDate(row);
    const currentEnd = String(row.end_time);
    const nextEnd = roomTime(parseRoomMinutes(currentEnd) + additionalMinutes);
    // The ADDED window has to be bookable on its own terms: 30-minute
    // boundaries, inside 10:00–23:00, on an eligible date, clear of services.
    const windowProblem = roomBookingError(date, currentEnd, nextEnd);
    if (windowProblem) {
      throw new RoomsDataError("extension_unavailable", windowProblem, 409, { nextEnd });
    }
    await scheduleDayLock(tx, date);
    const allocation = await activeAllocation(tx, reservationId);
    const resourceType = String(allocation.resource_type) as RoomResourceType;
    const unitId = String(allocation.resource_unit_id);
    await advisoryLock(tx, `rooms-capacity:${date}:${resourceType}`);
    // Closures and coordinator holds.
    await ensureScheduleIsOpen(tx, date, currentEnd, nextEnd);
    // Authoritative: the day and capacity locks are held right above.
    const open = await unitIsOpenForWindow(tx, {
      resourceType,
      unitId,
      date,
      start: currentEnd,
      end: nextEnd,
      lockHeld: true,
      excludeReservationId: reservationId,
      restorationBeneficiaryUserId: actor.user.id,
    });
    if (!open) {
      throw new RoomsDataError(
        "extension_unavailable",
        "That unit is not available for the next half hour.",
        409,
        { nextEnd, unitId },
      );
    }
    const versionBefore = Number(row.version);
    // `original_ends_at` is the ceiling End Early measures against, and the
    // table requires it to stay at or after `ends_at`. An extension raises that
    // ceiling, so a member who later ends early can still release any of the
    // time they now hold. GREATEST keeps a previously shortened reservation's
    // longer original span intact.
    await tx.run(
      `UPDATE rooms_reservations
          SET ends_at = ((booking_date + ?::TIME) AT TIME ZONE 'America/Los_Angeles'),
              original_ends_at = GREATEST(
                original_ends_at,
                ((booking_date + ?::TIME) AT TIME ZONE 'America/Los_Angeles')
              ),
              updated_at = CURRENT_TIMESTAMP, version = version + 1
        WHERE id = ? AND version = ?`,
      [nextEnd, nextEnd, reservationId, versionBefore],
    );
    const extensionId = newId("rext");
    await tx.run(
      `INSERT INTO rooms_reservation_extensions
        (id, reservation_id, extended_by_user_id, resource_unit_id, resource_type,
         booking_date, previous_ends_at, new_ends_at, added_minutes, version_before)
       VALUES (
         ?, ?, ?, ?, ?, ?::DATE,
         ((?::DATE + ?::TIME) AT TIME ZONE 'America/Los_Angeles'),
         ((?::DATE + ?::TIME) AT TIME ZONE 'America/Los_Angeles'),
         ?, ?
       )`,
      [
        extensionId,
        reservationId,
        actor.user.id,
        unitId,
        resourceType,
        date,
        date,
        currentEnd,
        date,
        nextEnd,
        additionalMinutes,
        versionBefore,
      ],
    );
    await audit(tx, {
      actorUserId: actor.user.id,
      action: "reservation_extended",
      resourceType: "reservation",
      resourceId: reservationId,
      before: { end: currentEnd, version: versionBefore },
      after: {
        end: nextEnd,
        addedMinutes: additionalMinutes,
        unitId,
        extensionId,
        version: versionBefore + 1,
      },
    });
    return {
      id: reservationId,
      extensionId,
      status: "confirmed" as const,
      start: String(row.start_time),
      end: nextEnd,
      addedMinutes: additionalMinutes,
      unitId,
      version: versionBefore + 1,
    };
  });
}

// ---------------------------------------------------------------------------
// 3. Opt-in reminders
// ---------------------------------------------------------------------------

function parseLeadMinutes(value: unknown): RoomReminderLeadMinutes {
  if (value === undefined || value === null || value === "") {
    return ROOM_DEFAULT_REMINDER_LEAD_MINUTES;
  }
  const minutes = Number(value);
  if (!ROOM_REMINDER_LEAD_MINUTES.includes(minutes as RoomReminderLeadMinutes)) {
    throw new RoomsDataError(
      "invalid_request",
      "Choose 10, 15, 30, 60, or 120 minutes before the reservation.",
    );
  }
  return minutes as RoomReminderLeadMinutes;
}

/**
 * Store the owner's reminder preference. Opt-in, defaulting to 30 minutes
 * before the reservation. This writes ONLY the preference row: the reservation
 * itself — its window, its unit, its version — is never touched by a reminder.
 */
export async function setRoomReminderPreference(
  actor: PartnerActor,
  reservationIdValue: unknown,
  rawInput: Row = {},
  db: PartnerSql = getPartnerDb(),
) {
  requireRoomsModule(actor);
  requireDayOfFeature();
  await ensureRoomsSchema(db);
  const reservationId = text(reservationIdValue, "Reservation", 80);
  const enabled = rawInput.enabled === undefined ? true : rawInput.enabled === true
    || rawInput.enabled === "true" || rawInput.enabled === 1 || rawInput.enabled === "1";
  const leadMinutes = parseLeadMinutes(rawInput.leadMinutes);
  return db.transaction(async (tx) => {
    const row = await tx.get<Row>(
      `SELECT id, owner_user_id, status, starts_at,
              to_char(booking_date, 'YYYY-MM-DD') AS booking_date_text,
              to_char(starts_at AT TIME ZONE 'America/Los_Angeles', 'HH24:MI') AS start_time,
              version
         FROM rooms_reservations WHERE id = ?`,
      [reservationId],
    );
    if (!row) throw new RoomsDataError("not_found", "Reservation not found.", 404);
    requireOwner(row, actor, "set a reminder for");
    if (String(row.status) !== "confirmed") {
      throw new RoomsDataError("not_active", "This reservation is no longer active.", 409);
    }
    // This reads the reservation directly rather than through
    // `lockedReservation`, so the owner (the actor, per `requireOwner` above)
    // is checked here instead.
    await requireNoAccountTransferInProgress(tx, actor.user.id);
    const remindAt = new Date(tsz(row.starts_at).getTime() - leadMinutes * 60 * 1000);
    const existing = await tx.get<Row>(
      `SELECT id FROM rooms_reservation_reminders
        WHERE reservation_id = ? AND user_id = ? FOR UPDATE`,
      [reservationId, actor.user.id],
    );
    const id = existing ? String(existing.id) : newId("rrem");
    if (existing) {
      await tx.run(
        `UPDATE rooms_reservation_reminders
            SET enabled = ?, lead_minutes = ?, remind_at = ?::TIMESTAMPTZ,
                notified_at = NULL, notification_id = NULL
          WHERE id = ?`,
        [enabled, leadMinutes, remindAt.toISOString(), id],
      );
    } else {
      await tx.run(
        `INSERT INTO rooms_reservation_reminders
          (id, reservation_id, user_id, enabled, lead_minutes, remind_at)
         VALUES (?, ?, ?, ?, ?, ?::TIMESTAMPTZ)`,
        [id, reservationId, actor.user.id, enabled, leadMinutes, remindAt.toISOString()],
      );
    }
    await audit(tx, {
      actorUserId: actor.user.id,
      action: enabled ? "reservation_reminder_enabled" : "reservation_reminder_disabled",
      resourceType: "reservation_reminder",
      resourceId: id,
      after: { reservationId, enabled, leadMinutes },
    });
    return {
      id,
      reservationId,
      enabled,
      leadMinutes,
      remindAt: remindAt.toISOString(),
    };
  });
}

/**
 * The delivery seam. Section 6 replaces the push transport underneath
 * `deliverRoomNotifications`; this only decides who is due.
 *
 * A stale preference can never fire. The selection below is only a candidate
 * list: by the time each candidate is processed the reservation may have been
 * cancelled, transferred, or started, so every condition is re-tested inside
 * the per-reminder transaction with the reservation row locked. Delivery is
 * attempted after the commit and a failure is recorded, never raised — a
 * reminder that could not be sent must not disturb anything.
 *
 * No advisory account-transfer check runs in this loop, deliberately: it
 * would be one more query per due reminder in a batch of up to `limit`
 * (default 100, max 500) against the shared `max: 1` pool. A frozen owner's
 * reminder still cannot write: the migration 045 trigger refuses that
 * iteration's insert exactly as it did before this change, with the same raw
 * exception this task otherwise replaces. That is pre-existing behavior this
 * task leaves alone rather than papering over with a partial fix.
 */
export async function deliverDueRoomReminders(
  db: PartnerSql = getPartnerDb(),
  options: { now?: Date; limit?: number } = {},
): Promise<{ delivered: number; notificationIds: string[] }> {
  if (!isRoomsDayOfEnhancementsEnabled()) return { delivered: 0, notificationIds: [] };
  await ensureRoomsSchema(db);
  const now = options.now ?? new Date();
  const due = await db.all<Row>(
    `SELECT reminder.id, reminder.reservation_id, reminder.user_id,
            reminder.lead_minutes,
            to_char(reservation.booking_date, 'YYYY-MM-DD') AS booking_date_text,
            to_char(reservation.starts_at AT TIME ZONE 'America/Los_Angeles', 'HH24:MI') AS start_time,
            to_char(reservation.ends_at AT TIME ZONE 'America/Los_Angeles', 'HH24:MI') AS end_time,
            allocation.resource_type
       FROM rooms_reservation_reminders reminder
       JOIN rooms_reservations reservation ON reservation.id = reminder.reservation_id
       LEFT JOIN rooms_reservation_allocations allocation
         ON allocation.reservation_id = reservation.id AND allocation.active
      WHERE reminder.enabled
        AND reminder.notified_at IS NULL
        AND reminder.remind_at <= ?::TIMESTAMPTZ
        AND reservation.status = 'confirmed'
        AND reservation.starts_at > ?::TIMESTAMPTZ
        AND reservation.owner_user_id = reminder.user_id
      ORDER BY reminder.remind_at, reminder.id
      LIMIT ?`,
    [now.toISOString(), now.toISOString(), Math.max(1, Math.min(options.limit ?? 100, 500))],
  );
  const notificationIds: string[] = [];
  for (const row of due) {
    const reservationId = String(row.reservation_id);
    const notificationId = await db.transaction(async (tx) => {
      // Canonical order: the reservation advisory lock, then its row, THEN the
      // reminder row. Accepting a transfer switches the previous owner's
      // reminder off while holding the reservation locks, so taking the
      // reminder row first here would be the opposite order and could deadlock.
      await advisoryLock(tx, `rooms-reservation:${reservationId}`);
      const reservation = await tx.get<Row>(
        `SELECT id, status, owner_user_id, starts_at
           FROM rooms_reservations WHERE id = ? FOR UPDATE`,
        [reservationId],
      );
      // Re-test everything the candidate query asserted. A cancellation that
      // committed after the select lands here, and nothing is sent.
      if (!reservation) return null;
      if (String(reservation.status) !== "confirmed") return null;
      if (String(reservation.owner_user_id ?? "") !== String(row.user_id)) return null;
      if (tsz(reservation.starts_at).getTime() <= now.getTime()) return null;
      const locked = await tx.get<Row>(
        `SELECT id FROM rooms_reservation_reminders
          WHERE id = ? AND enabled AND notified_at IS NULL FOR UPDATE`,
        [String(row.id)],
      );
      if (!locked) return null;
      const id = await recordRoomNotification(tx, {
        userId: String(row.user_id),
        kind: "reservation_reminder",
        reservationId: String(row.reservation_id),
        body: {
          date: String(row.booking_date_text),
          start: String(row.start_time),
          end: String(row.end_time),
          resourceType: row.resource_type ? String(row.resource_type) : null,
          leadMinutes: Number(row.lead_minutes),
        },
      });
      await tx.run(
        `UPDATE rooms_reservation_reminders
            SET notified_at = CURRENT_TIMESTAMP, notification_id = ?
          WHERE id = ?`,
        [id, String(row.id)],
      );
      return id;
    });
    if (notificationId) notificationIds.push(notificationId);
  }
  await deliverRoomNotifications(db, notificationIds);
  return { delivered: notificationIds.length, notificationIds };
}

// ---------------------------------------------------------------------------
// 4. Privacy-safe Add to Calendar
// ---------------------------------------------------------------------------

function icsEscape(value: string): string {
  return value
    .replace(/\\/g, "\\\\")
    .replace(/;/g, "\\;")
    .replace(/,/g, "\\,")
    // A lone carriage return has to fold into the same escape as a newline, or
    // it would end the property line early and corrupt the file.
    .replace(/\r\n|\r|\n/g, "\\n");
}

/**
 * RFC 5545 counts OCTETS, not characters, so a line folds on its UTF-8 byte
 * length. Characters are accumulated whole, which keeps a multi-byte character
 * (a name with an accent, a typographic dash) from being cut in half at the
 * fold — the one way a folded line can become an unreadable file.
 */
function icsFold(line: string): string {
  const encoder = new TextEncoder();
  if (encoder.encode(line).length <= 74) return line;
  const parts: string[] = [];
  let current = "";
  let currentBytes = 0;
  for (const character of line) {
    const size = encoder.encode(character).length;
    const budget = parts.length === 0 ? 74 : 73;
    if (currentBytes + size > budget) {
      parts.push(parts.length === 0 ? current : ` ${current}`);
      current = "";
      currentBytes = 0;
    }
    current += character;
    currentBytes += size;
  }
  if (current) parts.push(parts.length === 0 ? current : ` ${current}`);
  return parts.join("\r\n");
}

/**
 * Build the owner's own .ics file.
 *
 * The export carries time and resource, and — only when the member explicitly
 * asks — the safe purpose LABEL. It never carries another member's name, the
 * owner's own name, a coordinator reason, the free-text purpose details the
 * member typed, an attendee list, or anything from the override queue.
 */
export async function buildRoomCalendarExport(
  actor: PartnerActor,
  reservationIdValue: unknown,
  rawInput: Row = {},
  db: PartnerSql = getPartnerDb(),
) {
  requireRoomsModule(actor);
  requireDayOfFeature();
  await ensureRoomsSchema(db);
  const reservationId = text(reservationIdValue, "Reservation", 80);
  const includePurpose = rawInput.includePurpose === true
    || rawInput.includePurpose === "true"
    || rawInput.includePurpose === 1
    || rawInput.includePurpose === "1";
  const row = await db.get<Row>(
    `SELECT reservation.id, reservation.owner_user_id, reservation.status,
            reservation.purpose,
            to_char(reservation.booking_date, 'YYYY-MM-DD') AS booking_date_text,
            to_char(reservation.starts_at AT TIME ZONE 'UTC', 'YYYYMMDD"T"HH24MISS"Z"') AS dtstart,
            to_char(reservation.ends_at AT TIME ZONE 'UTC', 'YYYYMMDD"T"HH24MISS"Z"') AS dtend,
            unit.label AS unit_label
       FROM rooms_reservations reservation
       LEFT JOIN rooms_reservation_allocations allocation
         ON allocation.reservation_id = reservation.id AND allocation.active
       LEFT JOIN rooms_resource_units unit ON unit.id = allocation.resource_unit_id
      WHERE reservation.id = ?`,
    [reservationId],
  );
  if (!row) throw new RoomsDataError("not_found", "Reservation not found.", 404);
  // Owner-only, deliberately: an export is a private artefact even though its
  // contents are already privacy-safe.
  requireOwner(row, actor, "export");
  if (String(row.status) !== "confirmed") {
    throw new RoomsDataError("not_active", "This reservation is no longer active.", 409);
  }
  const unitLabel = row.unit_label ? String(row.unit_label) : "Study Rooms resource";
  const purposeLabel = publicPurpose(row.purpose as RoomPurpose);
  const summary = includePurpose
    ? `Study Rooms reservation (${purposeLabel})`
    : "Study Rooms reservation";
  const stamp = new Date().toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//LV Zion//Study Rooms//EN",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    "BEGIN:VEVENT",
    `UID:${icsEscape(reservationId)}@lvzion`,
    `DTSTAMP:${stamp}`,
    `DTSTART:${String(row.dtstart)}`,
    `DTEND:${String(row.dtend)}`,
    `SUMMARY:${icsEscape(summary)}`,
    `LOCATION:${icsEscape(`LV Zion Study Rooms · ${unitLabel}`)}`,
    "END:VEVENT",
    "END:VCALENDAR",
  ];
  await db.transaction(async (tx) => {
    await requireNoAccountTransferInProgress(tx, actor.user.id);
    await tx.run(
      `INSERT INTO rooms_calendar_exports (id, reservation_id, user_id, include_purpose)
       VALUES (?, ?, ?, ?)`,
      [newId("rcal"), reservationId, actor.user.id, includePurpose],
    );
    await audit(tx, {
      actorUserId: actor.user.id,
      action: "reservation_calendar_exported",
      resourceType: "reservation",
      resourceId: reservationId,
      after: { includePurpose },
    });
  });
  return {
    filename: `lv-zion-study-rooms-${String(row.booking_date_text)}.ics`,
    contentType: "text/calendar; charset=utf-8",
    includePurpose,
    body: `${lines.map(icsFold).join("\r\n")}\r\n`,
  };
}

// ---------------------------------------------------------------------------
// 5. Reservation transfer
// ---------------------------------------------------------------------------

/**
 * Offer a reservation to another Rooms-approved member.
 *
 * Offering changes nothing at all: the reservation stays confirmed, in the
 * owner's name, on the same unit. Only an acceptance moves it, and the owner may
 * revoke the offer until then. An already-started reservation cannot be offered
 * — that follows Section 4's strict post-start boundary, because a transfer
 * rewrites who the booking belongs to.
 */
export async function offerRoomReservationTransfer(
  actor: PartnerActor,
  reservationIdValue: unknown,
  rawInput: Row = {},
  db: PartnerSql = getPartnerDb(),
) {
  requireRoomsModule(actor);
  requireDayOfFeature();
  await ensureRoomsSchema(db);
  const reservationId = text(reservationIdValue, "Reservation", 80);
  const offeredToUserId = rawInput.offeredToUserId
    ? text(rawInput.offeredToUserId, "Member account", 80)
    : null;
  const outcome = await db.transaction(async (tx) => {
    await advisoryLock(tx, `rooms-reservation:${reservationId}`);
    const row = await lockedReservation(tx, reservationId);
    requireOwner(row, actor, "offer");
    if (String(row.status) !== "confirmed") {
      throw new RoomsDataError("not_active", "This reservation is no longer active.", 409);
    }
    requireVersion(row, rawInput.version);
    const startsAt = tsz(row.starts_at);
    if (Date.now() >= startsAt.getTime()) {
      throw new RoomsDataError(
        "transfer_window_closed",
        "That reservation has already started and can no longer be transferred.",
        409,
        { startsAt: startsAt.toISOString() },
      );
    }
    if (offeredToUserId) {
      if (offeredToUserId === actor.user.id) {
        throw new RoomsDataError(
          "invalid_request",
          "Choose a different member to receive the reservation.",
        );
      }
      // One generic answer for "no such account", "inactive account", and "not
      // approved for Rooms". Distinguishable replies would turn this endpoint
      // into a membership oracle any member could walk through the directory
      // with.
      try {
        await requireRoomsApprovedMember(tx, offeredToUserId);
      } catch {
        throw new RoomsDataError(
          "transfer_recipient_invalid",
          "That member cannot receive a Study Rooms reservation.",
          400,
        );
      }
    }
    const existing = await tx.get<Row>(
      `SELECT id, reservation_version_at_offer FROM rooms_reservation_transfers
        WHERE reservation_id = ? AND state = 'pending' FOR UPDATE`,
      [reservationId],
    );
    if (existing) {
      // A pending offer made against an older version of this reservation can
      // never be accepted — the acceptance re-checks the version and refuses.
      // Left alone it would sit in the unique pending index forever and block
      // every future offer, so it is superseded here rather than blocking a
      // live one. An offer still matching the current version is a real open
      // offer and is protected.
      if (Number(existing.reservation_version_at_offer) === Number(row.version)) {
        throw new RoomsDataError(
          "transfer_already_offered",
          "There is already an open transfer offer for that reservation.",
          409,
          { offerId: String(existing.id) },
        );
      }
      await tx.run(
        `UPDATE rooms_reservation_transfers
            SET state = 'superseded', responded_at = CURRENT_TIMESTAMP,
                responded_by_user_id = ?
          WHERE id = ? AND state = 'pending'`,
        [actor.user.id, String(existing.id)],
      );
      await audit(tx, {
        actorUserId: actor.user.id,
        action: "reservation_transfer_superseded",
        resourceType: "reservation_transfer",
        resourceId: String(existing.id),
        before: {
          state: "pending",
          reservationVersion: Number(existing.reservation_version_at_offer),
        },
        after: { state: "superseded", reservationVersion: Number(row.version) },
      });
    }
    const offerId = newId("rtrf");
    const date = reservationDate(row);
    await tx.run(
      `INSERT INTO rooms_reservation_transfers
        (id, reservation_id, offered_by_user_id, offered_to_user_id,
         reservation_version_at_offer, booking_date, starts_at, ends_at)
       VALUES (
         ?, ?, ?, ?, ?, ?::DATE,
         ((?::DATE + ?::TIME) AT TIME ZONE 'America/Los_Angeles'),
         ((?::DATE + ?::TIME) AT TIME ZONE 'America/Los_Angeles')
       )`,
      [
        offerId,
        reservationId,
        actor.user.id,
        offeredToUserId,
        Number(row.version),
        date,
        date,
        String(row.start_time),
        date,
        String(row.end_time),
      ],
    );
    await audit(tx, {
      actorUserId: actor.user.id,
      action: "reservation_transfer_offered",
      resourceType: "reservation_transfer",
      resourceId: offerId,
      after: {
        reservationId,
        offeredToUserId,
        reservationVersion: Number(row.version),
        date,
        start: String(row.start_time),
        end: String(row.end_time),
      },
    });
    const notificationIds: string[] = [];
    if (offeredToUserId) {
      notificationIds.push(await recordRoomNotification(tx, {
        userId: offeredToUserId,
        kind: "transfer_offered",
        reservationId,
        body: { date, start: String(row.start_time), end: String(row.end_time) },
      }));
    }
    return {
      offer: {
        id: offerId,
        reservationId,
        state: "pending" as const,
        offeredToUserId,
        date,
        start: String(row.start_time),
        end: String(row.end_time),
      },
      notificationIds,
    };
  });
  await deliverRoomNotifications(db, outcome.notificationIds);
  return outcome.offer;
}

/** The owner withdraws the offer. Only possible while it is still pending. */
export async function revokeRoomReservationTransfer(
  actor: PartnerActor,
  offerIdValue: unknown,
  db: PartnerSql = getPartnerDb(),
) {
  requireRoomsModule(actor);
  requireDayOfFeature();
  await ensureRoomsSchema(db);
  const offerId = text(offerIdValue, "Transfer offer", 80);
  const outcome = await db.transaction(async (tx) => {
    await advisoryLock(tx, `rooms-transfer-offer:${offerId}`);
    const offer = await tx.get<Row>(
      `SELECT * FROM rooms_reservation_transfers WHERE id = ? FOR UPDATE`,
      [offerId],
    );
    if (!offer) throw new RoomsDataError("not_found", "Transfer offer not found.", 404);
    if (String(offer.offered_by_user_id) !== actor.user.id) {
      throw new RoomsDataError("forbidden", "That transfer offer belongs to someone else.", 403);
    }
    if (String(offer.state) !== "pending") {
      throw new RoomsDataError("already_resolved", "That transfer offer is closed.", 409, {
        state: String(offer.state),
      });
    }
    // The recipient, not the actor revoking their own offer, is the party
    // this update names that nothing else here has checked.
    if (offer.offered_to_user_id) {
      await requireNoAccountTransferInProgress(tx, String(offer.offered_to_user_id));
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
      action: "reservation_transfer_revoked",
      resourceType: "reservation_transfer",
      resourceId: offerId,
      before: { state: "pending" },
      after: { state: "revoked", reservationId: String(offer.reservation_id) },
    });
    const notificationIds: string[] = [];
    if (offer.offered_to_user_id) {
      notificationIds.push(await recordRoomNotification(tx, {
        userId: String(offer.offered_to_user_id),
        kind: "transfer_revoked",
        reservationId: String(offer.reservation_id),
        body: { date: dateOnly(offer.booking_date) },
      }));
    }
    return { id: offerId, state: "revoked" as const, notificationIds };
  });
  await deliverRoomNotifications(db, outcome.notificationIds);
  return { id: outcome.id, state: outcome.state };
}

/**
 * Accept a transfer. This is the only thing that moves ownership.
 *
 * Approval is re-derived from the module grant inside the transaction, never
 * taken from the accepting member's session. The reservation is re-locked and
 * its version re-checked against the version the offer was made on, so a
 * concurrent cancellation, override decision, extension, or early ending makes
 * the acceptance fail rather than land on a booking that has since changed.
 */
export async function acceptRoomReservationTransfer(
  actor: PartnerActor,
  offerIdValue: unknown,
  db: PartnerSql = getPartnerDb(),
) {
  requireRoomsModule(actor);
  requireDayOfFeature();
  await ensureRoomsSchema(db);
  const offerId = text(offerIdValue, "Transfer offer", 80);
  const outcome = await db.transaction(async (tx) => {
    // Offer scope first, then the reservation — a suffix of the Section 4 lock
    // order, and no override transaction ever holds this first lock.
    await advisoryLock(tx, `rooms-transfer-offer:${offerId}`);
    const offer = await tx.get<Row>(
      `SELECT * FROM rooms_reservation_transfers WHERE id = ? FOR UPDATE`,
      [offerId],
    );
    if (!offer) throw new RoomsDataError("not_found", "Transfer offer not found.", 404);
    if (String(offer.state) !== "pending") {
      throw new RoomsDataError("already_resolved", "That transfer offer is closed.", 409, {
        state: String(offer.state),
      });
    }
    if (String(offer.offered_by_user_id) === actor.user.id) {
      throw new RoomsDataError(
        "own_offer",
        "That reservation is already yours.",
        409,
      );
    }
    if (offer.offered_to_user_id && String(offer.offered_to_user_id) !== actor.user.id) {
      throw new RoomsDataError("forbidden", "That transfer offer is for another member.", 403);
    }
    // Database-derived approval. `actor.modules.rooms` opened the route; it is
    // not what decides whether this member may own a reservation.
    const displayName = await requireRoomsApprovedMember(tx, actor.user.id);

    const reservationId = String(offer.reservation_id);
    await advisoryLock(tx, `rooms-reservation:${reservationId}`);
    const row = await lockedReservation(tx, reservationId);
    if (String(row.status) !== "confirmed") {
      throw new RoomsDataError(
        "transfer_unavailable",
        "That reservation is no longer active, so it cannot be transferred.",
        409,
      );
    }
    if (Number(row.version) !== Number(offer.reservation_version_at_offer)) {
      throw new RoomsDataError(
        "reservation_version_conflict",
        "That reservation changed after the offer was made. Nothing was transferred.",
        409,
        {
          offeredVersion: Number(offer.reservation_version_at_offer),
          currentVersion: Number(row.version),
        },
      );
    }
    const startsAt = tsz(row.starts_at);
    if (Date.now() >= startsAt.getTime()) {
      throw new RoomsDataError(
        "transfer_window_closed",
        "That reservation has already started and can no longer be transferred.",
        409,
        { startsAt: startsAt.toISOString() },
      );
    }
    const previousOwnerUserId = row.owner_user_id ? String(row.owner_user_id) : null;
    await tx.run(
      `UPDATE rooms_reservations
          SET owner_user_id = ?, display_name_snapshot = ?,
              updated_at = CURRENT_TIMESTAMP, version = version + 1
        WHERE id = ? AND version = ?`,
      [actor.user.id, displayName, reservationId, Number(row.version)],
    );
    await tx.run(
      `UPDATE rooms_reservation_transfers
          SET state = 'accepted', accepted_by_user_id = ?,
              responded_at = CURRENT_TIMESTAMP, responded_by_user_id = ?
        WHERE id = ? AND state = 'pending'`,
      [actor.user.id, actor.user.id, offerId],
    );
    // The former owner's reminder no longer belongs to a reservation they own.
    // The due sweep already refuses it, and switching it off keeps the row
    // honest rather than silently ignored.
    await tx.run(
      `UPDATE rooms_reservation_reminders
          SET enabled = FALSE
        WHERE reservation_id = ? AND user_id <> ?`,
      [reservationId, actor.user.id],
    );
    await audit(tx, {
      actorUserId: actor.user.id,
      action: "reservation_transfer_accepted",
      resourceType: "reservation_transfer",
      resourceId: offerId,
      before: { ownerUserId: previousOwnerUserId, version: Number(row.version) },
      after: {
        ownerUserId: actor.user.id,
        reservationId,
        version: Number(row.version) + 1,
      },
    });
    const notificationIds: string[] = [];
    if (previousOwnerUserId) {
      notificationIds.push(await recordRoomNotification(tx, {
        userId: previousOwnerUserId,
        kind: "transfer_accepted",
        reservationId,
        // The abbreviated name is all the previous owner receives.
        requesterPublicName: publicRoomName(displayName),
        body: {
          date: reservationDate(row),
          start: String(row.start_time),
          end: String(row.end_time),
        },
      }));
    }
    return {
      id: offerId,
      state: "accepted" as const,
      reservationId,
      date: reservationDate(row),
      start: String(row.start_time),
      end: String(row.end_time),
      version: Number(row.version) + 1,
      notificationIds,
    };
  });
  await deliverRoomNotifications(db, outcome.notificationIds);
  const { notificationIds, ...result } = outcome;
  void notificationIds;
  return result;
}

/** One /rooms render must never read an unbounded table. */
const ROOMS_DAY_OF_LIST_LIMIT = 50;
const ROOMS_DAY_OF_RECENT_DAYS = 30;
/** The coordinator issue queue keeps every open report plus a recent tail. */
const ROOMS_DAY_OF_ISSUE_LIMIT = 100;
const ROOMS_DAY_OF_ISSUE_RECENT_DAYS = 90;

/**
 * Offers this member made, plus offers they could accept.
 *
 * A recipient sees the date, window, resource, and safe purpose label, with the
 * offering member's abbreviated name — the same detail a signed-in shared board
 * already shows. No private note, no purpose details, no coordinator reason.
 *
 * The inbox carries only offers that could actually be accepted right now. An
 * offer whose reservation has since been extended, shortened, cancelled, or
 * started can only ever 409, so leaving it on the page would be an Accept
 * button that is guaranteed to fail; those are filtered out here and superseded
 * the next time their owner offers the reservation again.
 */
export async function listRoomTransferOffers(
  actor: PartnerActor,
  db: PartnerSql = getPartnerDb(),
): Promise<{ mine: RoomTransferOfferView[]; open: RoomTransferOfferView[] }> {
  requireRoomsModule(actor);
  requireDayOfFeature();
  await ensureRoomsSchema(db);
  const rows = await db.all<Row>(
    `SELECT offer.id, offer.reservation_id, offer.state, offer.offered_by_user_id,
            offer.offered_to_user_id, offer.reservation_version_at_offer,
            to_char(offer.booking_date, 'YYYY-MM-DD') AS booking_date_text,
            to_char(offer.starts_at AT TIME ZONE 'America/Los_Angeles', 'HH24:MI') AS start_time,
            to_char(offer.ends_at AT TIME ZONE 'America/Los_Angeles', 'HH24:MI') AS end_time,
            reservation.purpose, reservation.status AS reservation_status,
            reservation.version AS reservation_version,
            (reservation.starts_at <= CURRENT_TIMESTAMP) AS reservation_started,
            allocation.resource_type, unit.label AS unit_label,
            COALESCE(profile.display_name, reservation.display_name_snapshot) AS offered_by_name
       FROM rooms_reservation_transfers offer
       JOIN rooms_reservations reservation ON reservation.id = offer.reservation_id
       LEFT JOIN partner_profiles profile ON profile.id = offer.offered_by_user_id
       LEFT JOIN rooms_reservation_allocations allocation
         ON allocation.reservation_id = reservation.id AND allocation.active
       LEFT JOIN rooms_resource_units unit ON unit.id = allocation.resource_unit_id
      WHERE offer.created_at >= CURRENT_TIMESTAMP - (? || ' days')::INTERVAL
        AND (
          offer.offered_by_user_id = ?
          OR offer.offered_to_user_id = ?
          OR (offer.state = 'pending' AND offer.offered_to_user_id IS NULL)
        )
      ORDER BY offer.created_at DESC, offer.id DESC
      LIMIT ?`,
    [
      String(ROOMS_DAY_OF_RECENT_DAYS),
      actor.user.id,
      actor.user.id,
      ROOMS_DAY_OF_LIST_LIMIT,
    ],
  );
  const view = (row: Row): RoomTransferOfferView => ({
    id: String(row.id),
    reservationId: String(row.reservation_id),
    state: String(row.state) as RoomTransferOfferState,
    date: String(row.booking_date_text),
    start: String(row.start_time),
    end: String(row.end_time),
    resourceType: (row.resource_type ? String(row.resource_type) : "room") as RoomResourceType,
    unitLabel: row.unit_label ? String(row.unit_label) : "Study Rooms resource",
    purposeLabel: publicPurpose(row.purpose as RoomPurpose),
    offeredByPublicName: publicRoomName(row.offered_by_name),
    directed: Boolean(row.offered_to_user_id),
    mine: String(row.offered_by_user_id) === actor.user.id,
  });
  /** Could this offer still be accepted if somebody tapped Accept right now? */
  function acceptable(row: Row): boolean {
    return String(row.state) === "pending"
      && String(row.reservation_status) === "confirmed"
      && row.reservation_started !== true
      && Number(row.reservation_version_at_offer) === Number(row.reservation_version);
  }
  const mine: RoomTransferOfferView[] = [];
  const open: RoomTransferOfferView[] = [];
  for (const row of rows) {
    const entry = view(row);
    if (entry.mine) {
      // The owner's own list keeps a stale pending row out too, so the card
      // offers "Offer transfer" again instead of a Withdraw for a dead offer.
      if (entry.state === "pending" && !acceptable(row)) continue;
      mine.push(entry);
      continue;
    }
    if (acceptable(row)) open.push(entry);
  }
  return { mine, open };
}

// ---------------------------------------------------------------------------
// 6. Text-only resource issue reporting
// ---------------------------------------------------------------------------

/**
 * Report a problem with a resource, in words only.
 *
 * This writes one row and an audit entry. It creates no hold, changes no
 * allocation, blocks no booking, and marks no unit inactive — the resource stays
 * exactly as bookable as it was a second earlier. Closing a broken resource
 * remains a deliberate, separate coordinator hold.
 */
export async function reportRoomResourceIssue(
  actor: PartnerActor,
  rawInput: Row,
  db: PartnerSql = getPartnerDb(),
) {
  requireRoomsModule(actor);
  requireDayOfFeature();
  await ensureRoomsSchema(db);
  const resourceUnitId = text(rawInput.resourceUnitId, "Numbered unit", 120);
  const reportText = text(rawInput.reportText, "Problem description", 500);
  if (reportText.length < 10) {
    throw new RoomsDataError(
      "invalid_request",
      "Problem description needs at least 10 characters so a coordinator can act on it.",
    );
  }
  // The same screen the override reasons use, church vocabulary and all.
  assertSafeOverrideReason(reportText, "Problem description");
  const reservationId = rawInput.reservationId
    ? text(rawInput.reservationId, "Reservation", 80)
    : null;
  return db.transaction(async (tx) => {
    const unit = await tx.get<Row>(
      `SELECT id, resource_type FROM rooms_resource_units WHERE id = ?`,
      [resourceUnitId],
    );
    if (!unit) throw new RoomsDataError("not_found", "That numbered unit was not found.", 404);
    if (reservationId) {
      const reservation = await tx.get<Row>(
        `SELECT id, owner_user_id FROM rooms_reservations WHERE id = ?`,
        [reservationId],
      );
      if (!reservation) throw new RoomsDataError("not_found", "Reservation not found.", 404);
      if (String(reservation.owner_user_id ?? "") !== actor.user.id) {
        throw new RoomsDataError(
          "forbidden",
          "You may attach a report only to your own reservation.",
          403,
        );
      }
    }
    await requireNoAccountTransferInProgress(tx, actor.user.id);
    const id = newId("riss");
    await tx.run(
      `INSERT INTO rooms_resource_issue_reports
        (id, resource_unit_id, resource_type, reported_by_user_id,
         reservation_id, report_text)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [
        id,
        resourceUnitId,
        String(unit.resource_type),
        actor.user.id,
        reservationId,
        reportText,
      ],
    );
    // Ids and the unit only. The member's words stay on the report row.
    await audit(tx, {
      actorUserId: actor.user.id,
      action: "resource_issue_reported",
      resourceType: "resource_issue_report",
      resourceId: id,
      after: {
        resourceUnitId,
        resourceType: String(unit.resource_type),
        reservationId,
      },
    });
    return {
      id,
      resourceUnitId,
      resourceType: String(unit.resource_type) as RoomResourceType,
      status: "open" as const,
    };
  });
}

/**
 * A coordinator acknowledges a report. That is a status change and an audit
 * record, and nothing else: no hold, no cancellation, no availability change.
 */
export async function acknowledgeRoomResourceIssue(
  actor: PartnerActor,
  reportIdValue: unknown,
  rawInput: Row = {},
  db: PartnerSql = getPartnerDb(),
) {
  requireRoomsModule(actor);
  requireDayOfFeature();
  await ensureRoomsSchema(db);
  await requireRoomManager(actor, db);
  const reportId = text(reportIdValue, "Issue report", 80);
  const note = text(rawInput.note, "Acknowledgement note", 500, false) || null;
  if (note) assertSafeOverrideReason(note, "Acknowledgement note");
  const outcome = await db.transaction(async (tx) => {
    const report = await tx.get<Row>(
      `SELECT * FROM rooms_resource_issue_reports WHERE id = ? FOR UPDATE`,
      [reportId],
    );
    if (!report) throw new RoomsDataError("not_found", "Issue report not found.", 404);
    if (String(report.status) !== "open") {
      return { id: reportId, status: "acknowledged" as const, changed: false, reporterUserId: null };
    }
    // The reporter, not the coordinator acknowledging it, is who this row
    // still names.
    await requireNoAccountTransferInProgress(tx, String(report.reported_by_user_id));
    await tx.run(
      `UPDATE rooms_resource_issue_reports
          SET status = 'acknowledged', acknowledged_by_user_id = ?,
              acknowledged_at = CURRENT_TIMESTAMP, acknowledgement_note = ?
        WHERE id = ? AND status = 'open'`,
      [actor.user.id, note, reportId],
    );
    await audit(tx, {
      actorUserId: actor.user.id,
      action: "resource_issue_acknowledged",
      resourceType: "resource_issue_report",
      resourceId: reportId,
      before: { status: "open" },
      after: {
        status: "acknowledged",
        resourceUnitId: String(report.resource_unit_id),
        // Whether a note was written is useful; the note itself is not. Free
        // text stays on the report row, exactly as migration 041 promises —
        // copying it here would put a coordinator's words into the permanent
        // audit stream that other operational readers walk.
        noteRecorded: Boolean(note),
      },
    });
    return {
      id: reportId,
      status: "acknowledged" as const,
      changed: true,
      reporterUserId: String(report.reported_by_user_id),
    };
  });
  if (outcome.changed && outcome.reporterUserId) {
    const notificationIds = await db.transaction(async (tx) => [
      await recordRoomNotification(tx, {
        userId: outcome.reporterUserId as string,
        kind: "issue_acknowledged",
        body: { reportId },
      }),
    ]);
    await deliverRoomNotifications(db, notificationIds);
  }
  return { id: outcome.id, status: outcome.status, changed: outcome.changed };
}

/**
 * Members read back only their own reports. Coordinators read the queue,
 * including the reporter's name and the report text they must act on.
 *
 * Both branches are bounded. The coordinator queue keeps every still-open
 * report plus a recent window of closed ones; the whole table is never read,
 * because this runs on the `/rooms` render path against a `max: 1` pool.
 */
export async function listRoomResourceIssues(
  actor: PartnerActor,
  db: PartnerSql = getPartnerDb(),
): Promise<{ canManage: boolean; reports: RoomIssueReportView[] }> {
  requireRoomsModule(actor);
  requireDayOfFeature();
  await ensureRoomsSchema(db);
  const capabilities = await getRoomCapabilities(actor.user.id, db);
  const rows = capabilities.canManage
    ? await db.all<Row>(
      `SELECT report.*, unit.label AS unit_label,
              profile.display_name AS reporter_name
         FROM rooms_resource_issue_reports report
         LEFT JOIN rooms_resource_units unit ON unit.id = report.resource_unit_id
         LEFT JOIN partner_profiles profile ON profile.id = report.reported_by_user_id
        WHERE report.status = 'open'
           OR report.created_at >= CURRENT_TIMESTAMP - (? || ' days')::INTERVAL
        ORDER BY CASE report.status WHEN 'open' THEN 0 ELSE 1 END,
                 report.created_at DESC, report.id DESC
        LIMIT ?`,
      [String(ROOMS_DAY_OF_ISSUE_RECENT_DAYS), ROOMS_DAY_OF_ISSUE_LIMIT],
    )
    : await db.all<Row>(
      `SELECT report.*, unit.label AS unit_label,
              NULL::TEXT AS reporter_name
         FROM rooms_resource_issue_reports report
         LEFT JOIN rooms_resource_units unit ON unit.id = report.resource_unit_id
        WHERE report.reported_by_user_id = ?
          AND report.created_at >= CURRENT_TIMESTAMP - (? || ' days')::INTERVAL
        ORDER BY report.created_at DESC, report.id DESC
        LIMIT ?`,
      [actor.user.id, String(ROOMS_DAY_OF_ISSUE_RECENT_DAYS), ROOMS_DAY_OF_LIST_LIMIT],
    );
  return {
    canManage: capabilities.canManage,
    reports: rows.map((row) => ({
      id: String(row.id),
      resourceUnitId: String(row.resource_unit_id),
      resourceType: String(row.resource_type) as RoomResourceType,
      unitLabel: row.unit_label ? String(row.unit_label) : "Study Rooms resource",
      status: String(row.status) as "open" | "acknowledged",
      reportedAt: iso(row.created_at),
      acknowledgedAt: row.acknowledged_at ? iso(row.acknowledged_at) : null,
      reportText: String(row.report_text),
      ...(capabilities.canManage
        ? {
          reporterPublicName: publicRoomName(row.reporter_name),
          ...(row.acknowledgement_note
            ? { acknowledgementNote: String(row.acknowledgement_note) }
            : {}),
        }
        : {}),
    })),
  };
}

// ---------------------------------------------------------------------------
// The member's day-of projection
// ---------------------------------------------------------------------------

/**
 * Everything the member scheduler needs to draw the day-of tools for the
 * reservations they own. Owner-scoped throughout: no other member's row, name,
 * or purpose detail enters it.
 *
 * Reads run one after another on purpose. The shared pool is `max: 1`, so a
 * `Promise.all` here would serialize anyway and burn each read's deadline
 * waiting in line.
 */
export async function getRoomsDayOfProjection(
  actor: PartnerActor,
  db: PartnerSql = getPartnerDb(),
) {
  requireRoomsModule(actor);
  requireDayOfFeature();
  await ensureRoomsSchema(db);
  const dates = upcomingRoomDates();
  const rows = await db.all<Row>(
    `SELECT reservation.id, reservation.status, reservation.purpose,
            reservation.version, reservation.starts_at, reservation.ends_at,
            to_char(reservation.booking_date, 'YYYY-MM-DD') AS booking_date_text,
            to_char(reservation.starts_at AT TIME ZONE 'America/Los_Angeles', 'HH24:MI') AS start_time,
            to_char(reservation.ends_at AT TIME ZONE 'America/Los_Angeles', 'HH24:MI') AS end_time,
            allocation.resource_unit_id, allocation.resource_type,
            unit.label AS unit_label,
            check_in.checked_in_at,
            reminder.enabled AS reminder_enabled,
            reminder.lead_minutes, reminder.remind_at,
            offer.id AS offer_id, offer.state AS offer_state,
            offer.offered_to_user_id IS NOT NULL AS offer_directed
       FROM rooms_reservations reservation
       LEFT JOIN rooms_reservation_allocations allocation
         ON allocation.reservation_id = reservation.id AND allocation.active
       LEFT JOIN rooms_resource_units unit ON unit.id = allocation.resource_unit_id
       LEFT JOIN rooms_reservation_check_ins check_in
         ON check_in.reservation_id = reservation.id
       LEFT JOIN rooms_reservation_reminders reminder
         ON reminder.reservation_id = reservation.id AND reminder.user_id = reservation.owner_user_id
       LEFT JOIN rooms_reservation_transfers offer
         ON offer.reservation_id = reservation.id AND offer.state = 'pending'
         -- A pending offer made against an older version can never be
         -- accepted, so the card must not show a Withdraw for it. Offering
         -- again supersedes it.
        AND offer.reservation_version_at_offer = reservation.version
      WHERE reservation.owner_user_id = ?
        AND reservation.status = 'confirmed'
        AND reservation.booking_date = ANY(?::DATE[])
      ORDER BY reservation.starts_at, reservation.id`,
    [actor.user.id, dates],
  );
  const now = Date.now();
  const reservations: RoomDayOfReservationState[] = [];
  for (const row of rows) {
    const date = String(row.booking_date_text);
    const start = String(row.start_time);
    const end = String(row.end_time);
    const startsAt = tsz(row.starts_at).getTime();
    const endsAt = tsz(row.ends_at).getTime();
    const resourceType = (row.resource_type ? String(row.resource_type) : "room") as RoomResourceType;
    const unitId = row.resource_unit_id ? String(row.resource_unit_id) : null;
    const nextEnd = roomTime(parseRoomMinutes(end) + ROOMS_EXTENSION_INCREMENT_MINUTES);

    let extensionReason: string | null = null;
    let extensionAvailable = false;
    if (now >= endsAt) {
      extensionReason = "That reservation has already ended.";
    } else if (!unitId) {
      extensionReason = "That reservation no longer holds a numbered unit.";
    } else {
      const windowProblem = roomBookingError(date, end, nextEnd);
      if (windowProblem) {
        extensionReason = windowProblem;
      } else if (!await scheduleIsOpen(db, date, end, nextEnd)) {
        extensionReason = "The next half hour is unavailable.";
      } else if (!await unitIsOpenForWindow(db, {
        resourceType,
        unitId,
        date,
        start: end,
        end: nextEnd,
        // Advisory only: this is a projection, not a mutation. The extension
        // itself re-asks the same question under the day and capacity locks.
        lockHeld: false,
        excludeReservationId: String(row.id),
        restorationBeneficiaryUserId: actor.user.id,
      })) {
        extensionReason = "That unit is not available for the next half hour.";
      } else {
        extensionAvailable = true;
      }
    }

    reservations.push({
      reservationId: String(row.id),
      date,
      start,
      end,
      resourceType,
      unitId,
      unitLabel: row.unit_label ? String(row.unit_label) : "Study Rooms resource",
      version: Number(row.version),
      checkedInAt: row.checked_in_at ? iso(row.checked_in_at) : null,
      checkInAvailable: now >= startsAt && now < endsAt,
      reminder: row.remind_at
        ? {
          enabled: row.reminder_enabled === true,
          leadMinutes: Number(row.lead_minutes) as RoomReminderLeadMinutes,
          remindAt: iso(row.remind_at),
        }
        : null,
      extension: {
        available: extensionAvailable,
        nextEnd: extensionAvailable ? nextEnd : null,
        reason: extensionReason,
      },
      transferOffer: row.offer_id
        ? {
          id: String(row.offer_id),
          state: String(row.offer_state) as RoomTransferOfferState,
          // Whether the offer names somebody, never who. The UI only needs to
          // draw "Withdraw transfer"; the recipient's identity is not its
          // business and does not belong in a client payload.
          directed: row.offer_directed === true,
        }
        : null,
    });
  }
  const offers = await listRoomTransferOffers(actor, db);
  const issues = await listRoomResourceIssues(actor, db);
  return {
    enabled: true as const,
    defaultReminderLeadMinutes: ROOM_DEFAULT_REMINDER_LEAD_MINUTES,
    reminderLeadOptions: [...ROOM_REMINDER_LEAD_MINUTES],
    reservations,
    transferOffers: offers,
    issueReports: issues.reports,
  };
}

export type RoomsDayOfProjection = Awaited<ReturnType<typeof getRoomsDayOfProjection>>;
