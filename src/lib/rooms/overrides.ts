import { getPartnerDb, type PartnerSql } from "@/lib/partner/db";
import { newId } from "@/lib/partner/crypto";
import type { PartnerActor } from "@/lib/partner/types";

import { getRoomCapabilities, requireRoomAdmin, requireRoomManager } from "./authorization";
import { isRoomsPriorityWorkflowEnabled } from "./flags";
import {
  advisoryLock,
  assignUnit,
  audit,
  dateOnly,
  ensureRoomsSchema,
  ensureScheduleIsOpen,
  featureTagsForUnits,
  insertReservation,
  iso,
  lockedReservation,
  manualHoldBlocks,
  requireRoomsApprovedMember,
  requireRoomsModule,
  scheduleDayLock,
  text,
  unitsForType,
  validDate,
  type Row,
} from "./internals";
import {
  deliverRoomNotifications,
  recordRoomNotification,
  type RoomNotificationKind,
} from "./notifications";
import { advanceRoomWaitlistForOpening } from "./waitlist";
import {
  parseRoomMinutes,
  publicPurpose,
  roomBookingError,
  roomEarlyEndError,
  roomPurpose,
  roomTime,
  upcomingRoomDates,
} from "./policy";
import {
  assertSafeOverrideReason,
  requireRoomPriorityLevel,
  roomPriorityCategory,
  roomPriorityLevel,
  roomRequesterPublicName,
  roomReservationIsDisplaceable,
  roomUnitIsEquivalent,
  roomsDecisionIsLastMinute,
  roomsRestorationExpiry,
} from "./priority";
import {
  RoomsDataError,
  type RoomOverrideResolution,
  type RoomPriorityLevel,
  type RoomPurpose,
  type RoomResourceType,
} from "./types";

/**
 * Section 4 — the Study Rooms priority override engine.
 *
 * Everything here sits behind the disabled `ROOMS_PRIORITY_WORKFLOWS_ENABLED`
 * child flag. The rules it enforces are the ones locked in
 * `docs/PLAN-ROOMS-UNIFICATION.md`: a server-derived ladder, a coordinator who
 * never benefits from their own decision, the least-disruptive resolution
 * applied in one transaction, and permanent evidence that never contains the
 * private operational reasons a member wrote.
 */

function requirePriorityWorkflowsFeature(): void {
  if (!isRoomsPriorityWorkflowEnabled()) {
    throw new RoomsDataError("not_found", "Resource not found.", 404);
  }
}

function tsz(value: unknown): Date {
  return value instanceof Date ? value : new Date(String(value));
}

function reasonText(
  value: unknown,
  label: string,
  { minimum = 10, maximum = 500 }: { minimum?: number; maximum?: number } = {},
): string {
  const result = text(value, label, maximum);
  if (result.length < minimum) {
    throw new RoomsDataError(
      "invalid_request",
      `${label} needs at least ${minimum} characters so a coordinator can act on it.`,
    );
  }
  return assertSafeOverrideReason(result, label);
}

function boolish(value: unknown): boolean {
  return value === true || value === "true" || value === 1 || value === "1";
}

/**
 * Nobody decides a matter they gain from. This is the `self_review_forbidden`
 * precedent from access review, widened to every party an override moves: the
 * requester, whoever filed it for them, and the owner of the reservation that
 * would be displaced.
 */
function assertNoBenefit(
  actorUserId: string,
  parties: { label: string; userId: string | null | undefined }[],
  message: string,
): void {
  const conflicted = parties.find((party) => party.userId && party.userId === actorUserId);
  if (conflicted) {
    throw new RoomsDataError("self_review_forbidden", message, 403, {
      benefit: conflicted.label,
    });
  }
}

/**
 * "Currently suspended" is one predicate: not lifted, not already closed out,
 * and inside its own window. A suspension that simply ran out is closed by
 * `closeElapsedSuspensions` so this test and the unique index never disagree.
 */
async function activeSuspension(db: PartnerSql, userId: string): Promise<Row | undefined> {
  return db.get<Row>(
    `SELECT id, reason, ends_at
       FROM rooms_override_suspensions
      WHERE user_id = ?
        AND lifted_at IS NULL
        AND expired_at IS NULL
        AND starts_at <= CURRENT_TIMESTAMP
        AND ends_at > CURRENT_TIMESTAMP
      ORDER BY ends_at DESC
      LIMIT 1`,
    [userId],
  );
}

/**
 * Stamp any suspension whose window has passed. Without this, one expired but
 * never-lifted row would leave the member free to submit while permanently
 * blocking every future suspension through the one-active-row index.
 */
async function closeElapsedSuspensions(db: PartnerSql, userId: string): Promise<void> {
  await db.run(
    `UPDATE rooms_override_suspensions
        SET expired_at = ends_at, updated_at = CURRENT_TIMESTAMP
      WHERE user_id = ?
        AND lifted_at IS NULL
        AND expired_at IS NULL
        AND ends_at <= CURRENT_TIMESTAMP`,
    [userId],
  );
}

async function assertNotSuspended(db: PartnerSql, userId: string, label: string): Promise<void> {
  const suspension = await activeSuspension(db, userId);
  if (suspension) {
    throw new RoomsDataError(
      "override_privileges_suspended",
      `${label} override-request privileges are suspended. Ordinary booking is still available.`,
      403,
      { until: iso(suspension.ends_at) },
    );
  }
}

async function unitIsFree(
  db: PartnerSql,
  unitId: string,
  date: string,
  start: string,
  end: string,
  excludeReservationIds: readonly string[],
): Promise<boolean> {
  const row = await db.get<Row>(
    `SELECT 1 AS taken
       FROM rooms_reservation_allocations allocation
      WHERE allocation.active
        AND allocation.resource_unit_id = ?
        AND allocation.starts_at < ((?::DATE + ?::TIME) AT TIME ZONE 'America/Los_Angeles')
        AND allocation.ends_at > ((?::DATE + ?::TIME) AT TIME ZONE 'America/Los_Angeles')
        AND allocation.reservation_id <> ALL(?::TEXT[])
      LIMIT 1`,
    [unitId, date, end, date, start, excludeReservationIds],
  );
  if (row) return false;
  const unit = await db.get<Row>(
    `SELECT resource_type FROM rooms_resource_units WHERE id = ?`,
    [unitId],
  );
  if (!unit) return true;
  const holds = await manualHoldBlocks(
    db,
    String(unit.resource_type) as RoomResourceType,
    date,
    start,
    end,
  );
  return !holds.some((hold) => String(hold.resource_unit_id) === unitId);
}

async function reservationAllocation(db: PartnerSql, reservationId: string): Promise<Row> {
  const row = await db.get<Row>(
    `SELECT id, resource_unit_id, resource_type
       FROM rooms_reservation_allocations
      WHERE reservation_id = ? AND active
      ORDER BY resource_type, id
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
 * Truly equivalent units: same resource type, and every feature the contested
 * unit carries is also on the candidate. Nearby times reuse the same equivalence
 * so an alternative is never a downgrade in disguise.
 */
async function equivalentFreeUnits(
  db: PartnerSql,
  input: {
    resourceType: RoomResourceType;
    contestedUnitId: string | null;
    date: string;
    start: string;
    end: string;
    excludeReservationIds: readonly string[];
  },
): Promise<Array<{ id: string; label: string; unitNumber: number }>> {
  const units = await unitsForType(db, input.resourceType);
  const features = await featureTagsForUnits(db, units.map((unit) => String(unit.id)));
  const contested = input.contestedUnitId ? features.get(input.contestedUnitId) ?? [] : [];
  const result: Array<{ id: string; label: string; unitNumber: number }> = [];
  for (const unit of units) {
    const unitId = String(unit.id);
    if (unitId === input.contestedUnitId) continue;
    if (!roomUnitIsEquivalent(contested, features.get(unitId) ?? [])) continue;
    const free = await unitIsFree(
      db,
      unitId,
      input.date,
      input.start,
      input.end,
      input.excludeReservationIds,
    );
    if (free) {
      result.push({
        id: unitId,
        label: String(unit.label),
        unitNumber: Number(unit.unit_number),
      });
    }
  }
  return result;
}

/**
 * The same duration at nearby times, walked outward in 30-minute steps inside
 * the operating day, keeping the equivalence rule. Shared by the pre-override
 * alternatives search and the post-displacement recovery projection so both
 * offer a displaced member the same real options.
 */
async function nearbyTimeOptions(
  db: PartnerSql,
  input: {
    resourceType: RoomResourceType;
    contestedUnitId: string | null;
    date: string;
    start: string;
    end: string;
  },
): Promise<Array<{ start: string; end: string; units: string[] }>> {
  const duration = parseRoomMinutes(input.end) - parseRoomMinutes(input.start);
  const offsets = [-120, -90, -60, -30, 30, 60, 90, 120];
  const nearbyTimes: Array<{ start: string; end: string; units: string[] }> = [];
  for (const offset of offsets) {
    const candidateStart = parseRoomMinutes(input.start) + offset;
    const candidateEnd = candidateStart + duration;
    if (candidateStart < 0 || candidateEnd > 24 * 60) continue;
    const startText = roomTime(candidateStart);
    const endText = roomTime(candidateEnd);
    if (roomBookingError(input.date, startText, endText)) continue;
    const units = await equivalentFreeUnits(db, {
      resourceType: input.resourceType,
      contestedUnitId: input.contestedUnitId,
      date: input.date,
      start: startText,
      end: endText,
      excludeReservationIds: [],
    });
    // The contested unit itself is a legitimate nearby-time answer.
    const contestedFree = input.contestedUnitId
      ? await unitIsFree(db, input.contestedUnitId, input.date, startText, endText, [])
      : false;
    const unitIds = [
      ...units.map((unit) => unit.id),
      ...(contestedFree && input.contestedUnitId ? [input.contestedUnitId] : []),
    ];
    if (unitIds.length > 0) {
      nearbyTimes.push({ start: startText, end: endText, units: unitIds });
    }
  }
  return nearbyTimes;
}

/**
 * Alternatives a member must be shown before the override form opens:
 * equivalent units at the same time, then the same duration at nearby times.
 */
export async function findRoomOverrideAlternatives(
  actor: PartnerActor,
  rawInput: Row,
  db: PartnerSql = getPartnerDb(),
) {
  requireRoomsModule(actor);
  requirePriorityWorkflowsFeature();
  await ensureRoomsSchema(db);
  const targetReservationId = text(rawInput.targetReservationId, "Reservation", 80);
  const reservation = await db.get<Row>(
    `SELECT reservation.id, reservation.status, reservation.purpose,
            reservation.owner_user_id,
            to_char(reservation.booking_date, 'YYYY-MM-DD') AS booking_date_text,
            to_char(reservation.starts_at AT TIME ZONE 'America/Los_Angeles', 'HH24:MI') AS start_time,
            to_char(reservation.ends_at AT TIME ZONE 'America/Los_Angeles', 'HH24:MI') AS end_time,
            reservation.version
       FROM rooms_reservations reservation
      WHERE reservation.id = ?`,
    [targetReservationId],
  );
  if (!reservation) throw new RoomsDataError("not_found", "Reservation not found.", 404);
  const date = String(reservation.booking_date_text);
  const start = String(reservation.start_time);
  const end = String(reservation.end_time);
  const allocation = await reservationAllocation(db, targetReservationId);
  const resourceType = allocation.resource_type as RoomResourceType;
  const contestedUnitId = String(allocation.resource_unit_id);

  const equivalentUnits = await equivalentFreeUnits(db, {
    resourceType,
    contestedUnitId,
    date,
    start,
    end,
    excludeReservationIds: [],
  });

  const nearbyTimes = await nearbyTimeOptions(db, {
    resourceType,
    contestedUnitId,
    date,
    start,
    end,
  });

  return {
    target: {
      id: targetReservationId,
      version: Number(reservation.version),
      date,
      start,
      end,
      resourceType,
      unitId: contestedUnitId,
      priorityCategory: roomPriorityCategory(reservation.purpose as RoomPurpose),
      displaceable: roomReservationIsDisplaceable({
        status: String(reservation.status),
        purpose: reservation.purpose as RoomPurpose,
        ownerUserId: reservation.owner_user_id ? String(reservation.owner_user_id) : null,
      }),
    },
    equivalentUnits,
    nearbyTimes,
  };
}

/**
 * Submit one override request. Members request for themselves; a coordinator
 * may file for another Rooms-approved member. The contested reservation stays
 * confirmed — only a coordinator decision moves it.
 */
export async function submitRoomOverrideRequest(
  actor: PartnerActor,
  rawInput: Row,
  db: PartnerSql = getPartnerDb(),
) {
  requireRoomsModule(actor);
  requirePriorityWorkflowsFeature();
  await ensureRoomsSchema(db);

  const targetReservationId = text(rawInput.targetReservationId, "Reservation", 80);
  const targetVersion = Number(rawInput.targetReservationVersion);
  if (!Number.isInteger(targetVersion) || targetVersion < 1) {
    throw new RoomsDataError(
      "invalid_request",
      "The reservation version is required so a stale request cannot displace the wrong booking.",
    );
  }
  const purpose = roomPurpose(rawInput.purpose);
  if (!purpose) throw new RoomsDataError("invalid_request", "Choose a purpose.");
  const priorityLevel = requireRoomPriorityLevel(purpose);
  const purposeDetails = text(rawInput.purposeDetails, "Purpose details", 240, false);
  if (purpose === "other" && !purposeDetails) {
    throw new RoomsDataError("invalid_request", "Purpose details are required.");
  }
  const operationalReason = reasonText(rawInput.operationalReason, "Operational reason");
  const slotReason = reasonText(rawInput.slotReason, "Reason this exact slot matters");
  if (!boolish(rawInput.alternativesChecked)) {
    throw new RoomsDataError(
      "alternatives_not_confirmed",
      "Confirm that the equivalent units and nearby times do not work.",
    );
  }
  const exceptionalNeed = boolish(rawInput.exceptionalNeed);
  const exceptionalJustification = exceptionalNeed
    ? reasonText(rawInput.exceptionalJustification, "Exceptional-need justification")
    : null;
  const preferredUnitId = rawInput.preferredUnitId
    ? text(rawInput.preferredUnitId, "Preferred numbered unit", 120)
    : null;

  const requestedForUserId = rawInput.requestedForUserId
    ? text(rawInput.requestedForUserId, "Member account", 80)
    : null;
  let requesterUserId = actor.user.id;
  let onBehalfOf = false;
  if (requestedForUserId && requestedForUserId !== actor.user.id) {
    const capabilities = await getRoomCapabilities(actor.user.id, db);
    if (!capabilities.canManage) {
      throw new RoomsDataError(
        "forbidden",
        "Only a Room Coordinator may request an override for another member.",
        403,
      );
    }
    await requireRoomsApprovedMember(db, requestedForUserId);
    requesterUserId = requestedForUserId;
    onBehalfOf = true;
  }

  await assertNotSuspended(db, actor.user.id, "Your");
  if (onBehalfOf) await assertNotSuspended(db, requesterUserId, "That member’s");

  return db.transaction(async (tx) => {
    await advisoryLock(tx, `rooms-reservation:${targetReservationId}`);
    const target = await lockedReservation(tx, targetReservationId);
    // Take the per-day lock too, so a second submission cannot commit between a
    // decision's competing-request comparison and that decision's own commit.
    await scheduleDayLock(tx, String(target.booking_date_text ?? dateOnly(target.booking_date)));
    const ownerUserId = target.owner_user_id ? String(target.owner_user_id) : null;
    if (!roomReservationIsDisplaceable({
      status: String(target.status),
      purpose: target.purpose as RoomPurpose,
      ownerUserId,
    })) {
      throw new RoomsDataError(
        "target_not_displaceable",
        "That reservation cannot be overridden. Services, closures, and maintenance holds are absolute.",
        409,
      );
    }
    if (Number(target.version) !== targetVersion) {
      throw new RoomsDataError(
        "reservation_version_conflict",
        "That reservation changed while you were reading it. Reload and try again.",
        409,
        { currentVersion: Number(target.version) },
      );
    }
    if (ownerUserId === requesterUserId) {
      throw new RoomsDataError(
        "own_reservation",
        "That reservation already belongs to this member.",
        409,
      );
    }
    const allocation = await reservationAllocation(tx, targetReservationId);
    const resourceType = allocation.resource_type as RoomResourceType;
    const date = String(target.booking_date_text ?? dateOnly(target.booking_date));
    const targetStart = String(target.start_time);
    const targetEnd = String(target.end_time);
    const targetPriority = requireRoomPriorityLevel(target.purpose as RoomPurpose);

    // A requester may need only part of the contested booking. Asking for the
    // narrower window is what lets a shortening satisfy them instead of a
    // cancellation, so the least-disruptive ladder has something to climb.
    const start = rawInput.requestedStart
      ? text(rawInput.requestedStart, "Requested start", 5)
      : targetStart;
    const end = rawInput.requestedEnd
      ? text(rawInput.requestedEnd, "Requested ending", 5)
      : targetEnd;
    const startMinutes = parseRoomMinutes(start);
    const endMinutes = parseRoomMinutes(end);
    if (
      !Number.isFinite(startMinutes) || !Number.isFinite(endMinutes) ||
      startMinutes < parseRoomMinutes(targetStart) ||
      endMinutes > parseRoomMinutes(targetEnd) ||
      startMinutes >= endMinutes
    ) {
      throw new RoomsDataError(
        "invalid_request",
        "The requested window must sit inside the contested reservation.",
      );
    }
    const windowProblem = roomBookingError(date, start, end);
    if (windowProblem) throw new RoomsDataError("invalid_time", windowProblem);

    const existing = await tx.get<Row>(
      `SELECT id FROM rooms_override_requests
        WHERE target_reservation_id = ? AND requester_user_id = ?
          AND status IN ('pending', 'awaiting_owner')`,
      [targetReservationId, requesterUserId],
    );
    if (existing) {
      throw new RoomsDataError(
        "request_already_open",
        "There is already an open override request for that reservation.",
        409,
        { requestId: String(existing.id) },
      );
    }

    const requestId = newId("rovr");
    await tx.run(
      `INSERT INTO rooms_override_requests
        (id, requester_user_id, submitted_by_user_id, on_behalf_of,
         target_reservation_id, target_reservation_version, target_priority_level,
         booking_date, starts_at, ends_at, resource_type, preferred_unit_id,
         purpose, purpose_details, priority_level, effective_priority_level,
         operational_reason, slot_reason, alternatives_checked,
         exceptional_need, exceptional_justification)
       VALUES (
         ?, ?, ?, ?, ?, ?, ?, ?::DATE,
         ((?::DATE + ?::TIME) AT TIME ZONE 'America/Los_Angeles'),
         ((?::DATE + ?::TIME) AT TIME ZONE 'America/Los_Angeles'),
         ?, ?, ?, ?, ?, ?, ?, ?, TRUE, ?, ?
       )`,
      [
        requestId,
        requesterUserId,
        actor.user.id,
        onBehalfOf,
        targetReservationId,
        targetVersion,
        targetPriority,
        date,
        date,
        start,
        date,
        end,
        resourceType,
        preferredUnitId,
        purpose,
        purposeDetails || null,
        priorityLevel,
        priorityLevel,
        operationalReason,
        slotReason,
        exceptionalNeed,
        exceptionalJustification,
      ],
    );
    // Ids, dates, and categories only. The two free-text reasons stay on the
    // request row, which no projection of another member ever reads.
    await audit(tx, {
      actorUserId: actor.user.id,
      action: "override_request_submitted",
      resourceType: "override_request",
      resourceId: requestId,
      after: {
        requesterUserId,
        onBehalfOf,
        targetReservationId,
        targetReservationVersion: targetVersion,
        date,
        start,
        end,
        resourceType,
        priorityLevel,
        targetPriorityLevel: targetPriority,
        exceptionalNeed,
      },
    });
    const notificationId = await recordRoomNotification(tx, {
      userId: requesterUserId,
      kind: "override_submitted",
      requestId,
      priorityCategory: roomPriorityCategory(purpose),
      body: { date, start, end, resourceType },
    });
    return {
      request: {
        id: requestId,
        status: "pending" as const,
        requesterUserId,
        onBehalfOf,
        priorityLevel,
        targetPriorityLevel: targetPriority,
        targetReservationId,
        targetReservationVersion: targetVersion,
        date,
        start,
        end,
        resourceType,
      },
      notificationIds: [notificationId],
    };
  }).then(async (result) => {
    await deliverRoomNotifications(db, result.notificationIds);
    return result.request;
  });
}

interface CompetingRequest {
  id: string;
  requesterUserId: string;
  priorityLevel: RoomPriorityLevel;
  submittedAt: string;
  status: string;
  exceptionalNeed: boolean;
}

async function competingRequests(
  db: PartnerSql,
  requestId: string,
): Promise<CompetingRequest[]> {
  const rows = await db.all<Row>(
    `SELECT other.id, other.requester_user_id, other.effective_priority_level,
            other.submitted_at, other.status, other.exceptional_need
       FROM rooms_override_requests other
       JOIN rooms_override_requests self ON self.id = ?
      WHERE other.id <> self.id
        AND other.status IN ('pending', 'awaiting_owner')
        AND other.booking_date = self.booking_date
        AND other.resource_type = self.resource_type
        AND other.starts_at < self.ends_at
        AND other.ends_at > self.starts_at
      ORDER BY other.effective_priority_level, other.submitted_at, other.id`,
    [requestId],
  );
  return rows.map((row) => ({
    id: String(row.id),
    requesterUserId: String(row.requester_user_id),
    priorityLevel: Number(row.effective_priority_level) as RoomPriorityLevel,
    submittedAt: iso(row.submitted_at),
    status: String(row.status),
    exceptionalNeed: row.exceptional_need === true,
  }));
}

async function requestWindowTimes(
  db: PartnerSql,
  requestId: string,
): Promise<{ start: string; end: string }> {
  const row = await db.get<Row>(
    `SELECT to_char(starts_at AT TIME ZONE 'America/Los_Angeles', 'HH24:MI') AS start_time,
            to_char(ends_at AT TIME ZONE 'America/Los_Angeles', 'HH24:MI') AS end_time
       FROM rooms_override_requests WHERE id = ?`,
    [requestId],
  );
  return { start: String(row?.start_time ?? ""), end: String(row?.end_time ?? "") };
}

/**
 * A coordinator who is themselves waiting on the same capacity is not a neutral
 * party: deciding a competitor's request advances their own. Treated exactly
 * like the other benefit conflicts.
 */
async function assertNoCompetingInterest(
  db: PartnerSql,
  actorUserId: string,
  requestId: string,
): Promise<void> {
  const conflict = await db.get<Row>(
    `SELECT other.id
       FROM rooms_override_requests other
       JOIN rooms_override_requests self ON self.id = ?
      WHERE other.id <> self.id
        AND other.status IN ('pending', 'awaiting_owner')
        AND (other.requester_user_id = ? OR other.submitted_by_user_id = ?)
        AND other.booking_date = self.booking_date
        AND other.resource_type = self.resource_type
        AND other.starts_at < self.ends_at
        AND other.ends_at > self.starts_at
      LIMIT 1`,
    [requestId, actorUserId, actorUserId],
  );
  if (conflict) {
    throw new RoomsDataError(
      "self_review_forbidden",
      "A coordinator with their own live request for this capacity cannot decide a competing one.",
      403,
      { benefit: "competing_requester", requestId: String(conflict.id) },
    );
  }
}

/**
 * Any outstanding replacement offer dies with the request it belonged to. Left
 * pending, it would still be acceptable after the request was declined or
 * resolved another way, and that acceptance would move a reservation for a
 * decision that no longer exists.
 */
async function supersedePendingOffers(
  db: PartnerSql,
  requestId: string,
  actorUserId: string,
): Promise<void> {
  const offers = await db.all<Row>(
    `SELECT id FROM rooms_override_replacement_offers
      WHERE request_id = ? AND state = 'pending' FOR UPDATE`,
    [requestId],
  );
  for (const offer of offers) {
    await db.run(
      `UPDATE rooms_override_replacement_offers
          SET state = 'superseded', responded_at = CURRENT_TIMESTAMP,
              responded_by_user_id = ?
        WHERE id = ? AND state = 'pending'`,
      [actorUserId, String(offer.id)],
    );
    await audit(db, {
      actorUserId,
      action: "override_replacement_superseded",
      resourceType: "override_request",
      resourceId: requestId,
      before: { offerId: String(offer.id), state: "pending" },
      after: { offerId: String(offer.id), state: "superseded" },
    });
  }
}

function parseResolution(value: unknown): RoomOverrideResolution {
  const allowed: RoomOverrideResolution[] = [
    "equivalent_move",
    "shortening",
    "cancellation",
    "replacement_offer",
  ];
  if (!allowed.includes(value as RoomOverrideResolution)) {
    throw new RoomsDataError(
      "invalid_request",
      "Choose an equivalent move, a shortening, a cancellation, or a replacement offer.",
    );
  }
  return value as RoomOverrideResolution;
}

/**
 * Decide one override request against every live competing request for the same
 * capacity, and apply the chosen resolution in this transaction.
 */
export async function decideRoomOverrideRequest(
  actor: PartnerActor,
  requestIdValue: unknown,
  rawInput: Row,
  db: PartnerSql = getPartnerDb(),
) {
  requireRoomsModule(actor);
  requirePriorityWorkflowsFeature();
  await ensureRoomsSchema(db);
  await requireRoomManager(actor, db);
  const requestId = text(requestIdValue, "Override request", 80);
  const outcome = rawInput.outcome === "approve" || rawInput.outcome === "decline"
    ? rawInput.outcome
    : null;
  if (!outcome) throw new RoomsDataError("invalid_request", "Choose approve or decline.");
  const decisionNote = text(rawInput.note, "Decision note", 500, false) || null;
  if (decisionNote) assertSafeOverrideReason(decisionNote, "Decision note");
  const resolution = outcome === "approve" ? parseResolution(rawInput.resolution) : null;
  const exceptionalNeed = boolish(rawInput.exceptionalNeed);
  const exceptionalJustification = exceptionalNeed
    ? reasonText(rawInput.exceptionalJustification, "Exceptional-need justification")
    : null;

  const applied = await db.transaction(async (tx) => {
    // Lock order — the request scope first, then its offers, then the
    // reservation, its day, and capacity. Answering a replacement offer takes
    // the same first lock, so the two paths queue instead of deadlocking.
    await advisoryLock(tx, `rooms-override-request:${requestId}`);
    const request = await tx.get<Row>(
      `SELECT * FROM rooms_override_requests WHERE id = ? FOR UPDATE`,
      [requestId],
    );
    if (!request) throw new RoomsDataError("not_found", "Override request not found.", 404);
    const status = String(request.status);
    if (status !== "pending" && status !== "awaiting_owner") {
      throw new RoomsDataError("already_decided", "That override request is already decided.", 409);
    }
    const requesterUserId = String(request.requester_user_id);
    const submittedByUserId = String(request.submitted_by_user_id);
    const targetReservationId = String(request.target_reservation_id);

    // Established lock order: the reservation, then its day, then capacity.
    await advisoryLock(tx, `rooms-reservation:${targetReservationId}`);
    const target = await lockedReservation(tx, targetReservationId);
    const date = String(target.booking_date_text ?? dateOnly(target.booking_date));
    await scheduleDayLock(tx, date);
    const resourceType = String(request.resource_type) as RoomResourceType;
    await advisoryLock(tx, `rooms-capacity:${date}:${resourceType}`);

    const targetOwnerUserId = target.owner_user_id ? String(target.owner_user_id) : null;
    assertNoBenefit(
      actor.user.id,
      [
        { label: "requester", userId: requesterUserId },
        { label: "submitter", userId: submittedByUserId },
        { label: "displaced_owner", userId: targetOwnerUserId },
      ],
      "A coordinator cannot decide an override they would benefit from.",
    );
    await assertNoCompetingInterest(tx, actor.user.id, requestId);

    if (Number(target.version) !== Number(request.target_reservation_version)) {
      throw new RoomsDataError(
        "reservation_version_conflict",
        "That reservation changed after the request was made. Nothing was displaced.",
        409,
        {
          requestedVersion: Number(request.target_reservation_version),
          currentVersion: Number(target.version),
        },
      );
    }
    if (!roomReservationIsDisplaceable({
      status: String(target.status),
      purpose: target.purpose as RoomPurpose,
      ownerUserId: targetOwnerUserId,
    })) {
      throw new RoomsDataError(
        "target_not_displaceable",
        "That reservation cannot be overridden.",
        409,
      );
    }

    const comparison = await competingRequests(tx, requestId);
    const requesterPriority = Number(request.effective_priority_level) as RoomPriorityLevel;
    const targetPriority = requireRoomPriorityLevel(target.purpose as RoomPurpose);
    const start = String(target.start_time);
    const end = String(target.end_time);
    // What the requester actually asked for, which may be part of the booking.
    const requestWindow = await requestWindowTimes(tx, requestId);
    const requestStart = requestWindow.start || start;
    const requestEnd = requestWindow.end || end;
    const startsAt = tsz(target.starts_at);
    const now = new Date();
    const lastMinute = roomsDecisionIsLastMinute(startsAt, now);
    const comparisonJson = {
      consideredRequestIds: comparison.map((item) => item.id),
      competing: comparison.map((item) => ({
        requestId: item.id,
        priorityLevel: item.priorityLevel,
        submittedAt: item.submittedAt,
        exceptionalNeed: item.exceptionalNeed,
      })),
      chosen: { requestId, priorityLevel: requesterPriority },
      targetPriorityLevel: targetPriority,
    };

    const decisionId = newId("rovd");
    const notificationIds: string[] = [];

    if (outcome === "decline") {
      await tx.run(
        `INSERT INTO rooms_override_decisions
          (id, request_id, decided_by_user_id, outcome, resolution,
           target_reservation_id, target_version_before,
           requester_priority_level, target_priority_level,
           equal_priority, exceptional_need, exceptional_justification,
           last_minute, comparison_json, decision_note)
         VALUES (?, ?, ?, 'declined', NULL, ?, ?, ?, ?, FALSE, FALSE, NULL, ?, ?::JSONB, ?)`,
        [
          decisionId,
          requestId,
          actor.user.id,
          targetReservationId,
          Number(target.version),
          requesterPriority,
          targetPriority,
          lastMinute,
          JSON.stringify(comparisonJson),
          decisionNote,
        ],
      );
      await supersedePendingOffers(tx, requestId, actor.user.id);
      await tx.run(
        `UPDATE rooms_override_requests
            SET status = 'declined', decided_at = CURRENT_TIMESTAMP, decided_by_user_id = ?
          WHERE id = ?`,
        [actor.user.id, requestId],
      );
      await audit(tx, {
        actorUserId: actor.user.id,
        action: "override_request_declined",
        resourceType: "override_request",
        resourceId: requestId,
        before: { status },
        after: {
          status: "declined",
          decisionId,
          requesterPriorityLevel: requesterPriority,
          targetPriorityLevel: targetPriority,
          consideredRequestIds: comparisonJson.consideredRequestIds,
          lastMinute,
        },
        reason: decisionNote,
      });
      notificationIds.push(await recordRoomNotification(tx, {
        userId: requesterUserId,
        kind: "override_declined",
        requestId,
        decisionId,
        lastMinute,
        body: { date, start, end, resourceType },
      }));
      return {
        decisionId,
        requestId,
        outcome: "declined" as const,
        resolution: null,
        lastMinute,
        comparedRequestIds: comparisonJson.consideredRequestIds,
        notificationIds,
      };
    }

    // "There is no cutoff. Overrides may occur up to the start time" — so once
    // the contested reservation is under way, nothing may move it. Declining a
    // stale request afterwards is housekeeping and stays allowed above.
    if (now.getTime() >= startsAt.getTime()) {
      throw new RoomsDataError(
        "override_window_closed",
        "That reservation has already started. It can no longer be moved, shortened, or cancelled.",
        409,
        { startsAt: startsAt.toISOString() },
      );
    }

    // Approve. Higher priority normally leads; equal priority needs an
    // exceptional need in writing; lower priority never displaces.
    if (requesterPriority > targetPriority) {
      throw new RoomsDataError(
        "lower_priority_cannot_displace",
        "A lower-priority request cannot displace this reservation.",
        409,
        { requesterPriorityLevel: requesterPriority, targetPriorityLevel: targetPriority },
      );
    }
    const equalPriority = requesterPriority === targetPriority;
    if (equalPriority && !(exceptionalNeed && exceptionalJustification)) {
      throw new RoomsDataError(
        "exceptional_need_required",
        "Displacing an equal-priority reservation requires an exceptional need and written justification.",
        400,
      );
    }
    const stronger = comparison.find((item) => item.priorityLevel < requesterPriority);
    if (stronger) {
      throw new RoomsDataError(
        "higher_priority_request_pending",
        "A higher-priority request for the same capacity is still waiting. Decide that one first.",
        409,
        { requestId: stronger.id, priorityLevel: stronger.priorityLevel },
      );
    }

    const allocation = await reservationAllocation(tx, targetReservationId);
    const contestedUnitId = String(allocation.resource_unit_id);
    const requesterDisplayName = await requireRoomsApprovedMember(tx, requesterUserId);
    const requestPurpose = String(request.corrected_purpose ?? request.purpose) as RoomPurpose;
    const requestPurposeDetails = request.purpose_details ? String(request.purpose_details) : null;

    // Least disruptive first, enforced by the server rather than left to the
    // coordinator's choice: a truly equivalent unit beats every other answer,
    // and a useful shortening beats cancelling somebody's booking outright.
    const equivalentCandidates = await equivalentFreeUnits(tx, {
      resourceType,
      contestedUnitId,
      date,
      start,
      end,
      excludeReservationIds: [targetReservationId],
    });
    if (resolution !== "equivalent_move" && equivalentCandidates.length > 0) {
      throw new RoomsDataError(
        "equivalent_move_available",
        "An equivalent unit is free at that time, so nobody needs to lose their booking.",
        409,
        { resolution, unitIds: equivalentCandidates.map((unit) => unit.id) },
      );
    }
    // A shortening is useful only when the requester wants a later window, the
    // displaced member keeps at least 30 minutes, and the requester's span is
    // itself bookable. When the requester needs the whole slot, it is useless
    // and cancellation is the honest answer.
    const retainedMinutes = parseRoomMinutes(requestStart) - parseRoomMinutes(start);
    const shorteningIsUseful = retainedMinutes >= 30 &&
      roomEarlyEndError(date, start, end, requestStart) === null &&
      roomBookingError(date, requestStart, requestEnd) === null;
    if (resolution === "cancellation" && shorteningIsUseful) {
      throw new RoomsDataError(
        "shortening_sufficient",
        "Shortening the existing reservation frees the requested window, so it must not be cancelled.",
        409,
        { shortenTo: requestStart },
      );
    }

    let createdReservationId: string | null = null;
    let winnerStart = requestStart;
    const winnerEnd = requestEnd;
    let winnerUnitId = contestedUnitId;
    let displacedNotificationKind: RoomNotificationKind = "override_displaced";

    if (resolution === "equivalent_move") {
      const requestedUnitId = rawInput.moveUnitId
        ? text(rawInput.moveUnitId, "Replacement unit", 120)
        : null;
      const chosen = requestedUnitId
        ? equivalentCandidates.find((unit) => unit.id === requestedUnitId)
        : equivalentCandidates[0];
      if (!chosen) {
        throw new RoomsDataError(
          "no_equivalent_unit",
          "No truly equivalent unit is free at that time.",
          409,
        );
      }
      // The prepare-allocation trigger re-derives times and activity, and the
      // per-unit GiST exclusion re-validates the move.
      await tx.run(
        `UPDATE rooms_reservation_allocations
            SET resource_unit_id = ?
          WHERE reservation_id = ? AND resource_type = ?`,
        [chosen.id, targetReservationId, resourceType],
      );
      await tx.run(
        `UPDATE rooms_reservations
            SET updated_at = CURRENT_TIMESTAMP, version = version + 1
          WHERE id = ?`,
        [targetReservationId],
      );
      displacedNotificationKind = "override_moved";
    } else if (resolution === "shortening") {
      // The reservation gives up exactly the requested window and keeps the
      // rest, so the shortened ending is the requester's start — never a time
      // the coordinator picks freely.
      if (!shorteningIsUseful) {
        throw new RoomsDataError(
          "shortening_not_useful",
          "Shortening cannot free the requested window while leaving a usable reservation.",
          409,
          { requestedStart: requestStart },
        );
      }
      await tx.run(
        `UPDATE rooms_reservations
            SET ends_at = ((booking_date + ?::TIME) AT TIME ZONE 'America/Los_Angeles'),
                updated_at = CURRENT_TIMESTAMP, version = version + 1
          WHERE id = ?`,
        [requestStart, targetReservationId],
      );
      winnerStart = requestStart;
      displacedNotificationKind = "override_shortened";
    } else if (resolution === "cancellation") {
      await tx.run(
        `UPDATE rooms_reservations
            SET status = 'cancelled', cancelled_at = CURRENT_TIMESTAMP,
                cancelled_by_user_id = ?, updated_at = CURRENT_TIMESTAMP,
                version = version + 1
          WHERE id = ?`,
        [actor.user.id, targetReservationId],
      );
    } else {
      // A non-equivalent replacement only becomes real when the owner accepts.
      // Nothing is displaced now, and a refusal or silence never vetoes a later
      // audited shortening or cancellation.
      const offeredUnitId = text(rawInput.replacementUnitId, "Replacement unit", 120);
      const offeredStart = text(rawInput.replacementStart, "Replacement start", 5);
      const offeredEnd = text(rawInput.replacementEnd, "Replacement ending", 5);
      const problem = roomBookingError(date, offeredStart, offeredEnd);
      if (problem) throw new RoomsDataError("invalid_time", problem, 409);
      const offeredUnit = await tx.get<Row>(
        `SELECT id, resource_type FROM rooms_resource_units WHERE id = ? AND active`,
        [offeredUnitId],
      );
      if (!offeredUnit) {
        throw new RoomsDataError("unit_not_found", "That replacement unit is not available.", 404);
      }
      // A reservation may only be allocated a unit of the type it asked for, so
      // catch a mismatched offer here rather than letting acceptance fail on the
      // allocation trigger later.
      if (String(offeredUnit.resource_type) !== resourceType) {
        throw new RoomsDataError(
          "replacement_type_mismatch",
          "A replacement must be the same kind of resource as the reservation it replaces.",
          409,
          { expected: resourceType, offered: String(offeredUnit.resource_type) },
        );
      }
      const free = await unitIsFree(
        tx,
        offeredUnitId,
        date,
        offeredStart,
        offeredEnd,
        [targetReservationId],
      );
      if (!free) {
        throw new RoomsDataError(
          "replacement_unavailable",
          "That replacement unit is already taken for the offered time.",
          409,
        );
      }
      await tx.run(
        `INSERT INTO rooms_override_decisions
          (id, request_id, decided_by_user_id, outcome, resolution,
           target_reservation_id, target_version_before,
           displaced_user_id, displaced_original_starts_at,
           displaced_original_ends_at, displaced_original_unit_id,
           requester_priority_level, target_priority_level,
           equal_priority, exceptional_need, exceptional_justification,
           last_minute, comparison_json, decision_note)
         VALUES (?, ?, ?, 'offered', 'replacement_offer', ?, ?, ?,
                 ((?::DATE + ?::TIME) AT TIME ZONE 'America/Los_Angeles'),
                 ((?::DATE + ?::TIME) AT TIME ZONE 'America/Los_Angeles'),
                 ?, ?, ?, ?, ?, ?, ?, ?::JSONB, ?)`,
        [
          decisionId,
          requestId,
          actor.user.id,
          targetReservationId,
          Number(target.version),
          targetOwnerUserId,
          date,
          start,
          date,
          end,
          contestedUnitId,
          requesterPriority,
          targetPriority,
          equalPriority,
          equalPriority ? true : exceptionalNeed,
          equalPriority ? exceptionalJustification : (exceptionalNeed ? exceptionalJustification : null),
          lastMinute,
          JSON.stringify(comparisonJson),
          decisionNote,
        ],
      );
      const offerId = newId("rofr");
      await tx.run(
        `INSERT INTO rooms_override_replacement_offers
          (id, request_id, decision_id, displaced_reservation_id, displaced_user_id,
           offered_unit_id, offered_resource_type, offered_starts_at, offered_ends_at)
         VALUES (?, ?, ?, ?, ?, ?, ?,
                 ((?::DATE + ?::TIME) AT TIME ZONE 'America/Los_Angeles'),
                 ((?::DATE + ?::TIME) AT TIME ZONE 'America/Los_Angeles'))`,
        [
          offerId,
          requestId,
          decisionId,
          targetReservationId,
          targetOwnerUserId,
          offeredUnitId,
          String(offeredUnit.resource_type),
          date,
          offeredStart,
          date,
          offeredEnd,
        ],
      );
      await tx.run(
        `UPDATE rooms_override_requests SET status = 'awaiting_owner' WHERE id = ?`,
        [requestId],
      );
      await audit(tx, {
        actorUserId: actor.user.id,
        action: "override_replacement_offered",
        resourceType: "override_request",
        resourceId: requestId,
        before: { status },
        after: {
          status: "awaiting_owner",
          decisionId,
          offerId,
          offeredUnitId,
          offeredStart,
          offeredEnd,
          consideredRequestIds: comparisonJson.consideredRequestIds,
          lastMinute,
        },
        reason: decisionNote,
      });
      if (targetOwnerUserId) {
        notificationIds.push(await recordRoomNotification(tx, {
          userId: targetOwnerUserId,
          kind: "replacement_offered",
          requestId,
          decisionId,
          reservationId: targetReservationId,
          priorityCategory: roomPriorityCategory(requestPurpose),
          requesterPublicName: roomRequesterPublicName(requesterDisplayName),
          lastMinute,
          body: {
            date,
            offeredStart,
            offeredEnd,
            offeredUnitId,
            resourceType: String(offeredUnit.resource_type),
          },
        }));
      }
      return {
        decisionId,
        requestId,
        outcome: "offered" as const,
        resolution,
        offerId,
        lastMinute,
        comparedRequestIds: comparisonJson.consideredRequestIds,
        notificationIds,
      };
    }

    // The winner's reservation is created in this same transaction, on a unit
    // proven free under the capacity lock. The exclusion constraints are the
    // backstop, never the first line of defence.
    const assignment = await assignUnit(
      tx,
      resourceType,
      date,
      winnerStart,
      winnerEnd,
      winnerUnitId,
      targetReservationId,
    );
    if (!assignment.unitId) {
      throw new RoomsDataError(
        "no_continuous_availability",
        "That slot is no longer free. Nothing was displaced.",
        409,
      );
    }
    winnerUnitId = assignment.unitId;
    await ensureScheduleIsOpen(tx, date, winnerStart, winnerEnd);
    createdReservationId = newId("rrsv");
    await insertReservation(tx, {
      id: createdReservationId,
      ownerUserId: requesterUserId,
      displayName: requesterDisplayName,
      date,
      start: winnerStart,
      end: winnerEnd,
      resourceTypes: [resourceType],
      preferredUnitId: request.preferred_unit_id ? String(request.preferred_unit_id) : null,
      purpose: requestPurpose,
      purposeDetails: requestPurposeDetails,
      source: "coordinator",
      actorUserId: actor.user.id,
      allocationIds: [{ type: resourceType, unitId: winnerUnitId }],
    });

    await tx.run(
      `INSERT INTO rooms_override_decisions
        (id, request_id, decided_by_user_id, outcome, resolution,
         target_reservation_id, target_version_before,
         displaced_user_id, displaced_original_starts_at,
         displaced_original_ends_at, displaced_original_unit_id,
         created_reservation_id,
         requester_priority_level, target_priority_level,
         equal_priority, exceptional_need, exceptional_justification,
         last_minute, comparison_json, decision_note)
       VALUES (?, ?, ?, 'approved', ?, ?, ?, ?,
               ((?::DATE + ?::TIME) AT TIME ZONE 'America/Los_Angeles'),
               ((?::DATE + ?::TIME) AT TIME ZONE 'America/Los_Angeles'),
               ?, ?, ?, ?, ?, ?, ?, ?, ?::JSONB, ?)`,
      [
        decisionId,
        requestId,
        actor.user.id,
        resolution,
        targetReservationId,
        Number(target.version),
        targetOwnerUserId,
        date,
        start,
        date,
        end,
        contestedUnitId,
        createdReservationId,
        requesterPriority,
        targetPriority,
        equalPriority,
        equalPriority ? true : exceptionalNeed,
        equalPriority ? exceptionalJustification : (exceptionalNeed ? exceptionalJustification : null),
        lastMinute,
        JSON.stringify(comparisonJson),
        decisionNote,
      ],
    );
    await supersedePendingOffers(tx, requestId, actor.user.id);
    await tx.run(
      `UPDATE rooms_override_requests
          SET status = 'approved', decided_at = CURRENT_TIMESTAMP, decided_by_user_id = ?
        WHERE id = ?`,
      [actor.user.id, requestId],
    );
    await audit(tx, {
      actorUserId: actor.user.id,
      action: "override_request_approved",
      resourceType: "override_request",
      resourceId: requestId,
      before: {
        status,
        targetReservationId,
        targetVersion: Number(target.version),
        targetUnitId: contestedUnitId,
        targetStart: start,
        targetEnd: end,
      },
      after: {
        status: "approved",
        decisionId,
        resolution,
        createdReservationId,
        winnerUnitId,
        winnerStart,
        winnerEnd,
        requesterPriorityLevel: requesterPriority,
        targetPriorityLevel: targetPriority,
        equalPriority,
        consideredRequestIds: comparisonJson.consideredRequestIds,
        lastMinute,
      },
      reason: decisionNote,
    });

    notificationIds.push(await recordRoomNotification(tx, {
      userId: requesterUserId,
      kind: "override_approved",
      requestId,
      decisionId,
      reservationId: createdReservationId,
      lastMinute,
      body: { date, start: winnerStart, end: winnerEnd, resourceType, unitId: winnerUnitId },
    }));
    if (targetOwnerUserId) {
      // The displaced member sees the priority category and an abbreviated
      // requester name. The private reasons never leave the request row.
      notificationIds.push(await recordRoomNotification(tx, {
        userId: targetOwnerUserId,
        kind: displacedNotificationKind,
        requestId,
        decisionId,
        reservationId: targetReservationId,
        priorityCategory: roomPriorityCategory(requestPurpose),
        requesterPublicName: roomRequesterPublicName(requesterDisplayName),
        lastMinute,
        body: {
          date,
          start,
          end,
          resourceType,
          resolution,
          // A shortened member needs to know what they still hold, not only
          // what the booking used to be. Times only — no reasons, no names.
          ...(resolution === "shortening"
            ? { retainedStart: start, retainedEnd: winnerStart }
            : {}),
        },
      }));
    }

    return {
      decisionId,
      requestId,
      outcome: "approved" as const,
      resolution,
      createdReservationId,
      winnerUnitId,
      winnerStart,
      winnerEnd,
      lastMinute,
      comparedRequestIds: comparisonJson.consideredRequestIds,
      notificationIds,
    };
  });

  await deliverRoomNotifications(db, applied.notificationIds);
  const { notificationIds, ...result } = applied;
  void notificationIds;
  return result;
}

/**
 * The displaced owner accepts or refuses a non-equivalent replacement. Refusal
 * only ends the offer; the coordinator may still shorten or cancel with audit.
 */
export async function respondToRoomReplacementOffer(
  actor: PartnerActor,
  offerIdValue: unknown,
  rawInput: Row,
  db: PartnerSql = getPartnerDb(),
) {
  requireRoomsModule(actor);
  requirePriorityWorkflowsFeature();
  await ensureRoomsSchema(db);
  const offerId = text(offerIdValue, "Replacement offer", 80);
  const accept = rawInput.response === "accept"
    ? true
    : rawInput.response === "refuse"
      ? false
      : null;
  if (accept === null) throw new RoomsDataError("invalid_request", "Choose accept or refuse.");

  const applied = await db.transaction(async (tx) => {
    // Lock order — the request before any of its offers, then the reservation,
    // its day, and capacity. A coordinator decision locks the request first and
    // retires the offers underneath it, so answering an offer must take the
    // same two in the same order or the two paths deadlock on each other.
    const unlockedOffer = await tx.get<Row>(
      `SELECT request_id FROM rooms_override_replacement_offers WHERE id = ?`,
      [offerId],
    );
    if (!unlockedOffer) throw new RoomsDataError("not_found", "Replacement offer not found.", 404);
    const requestId = String(unlockedOffer.request_id);
    await advisoryLock(tx, `rooms-override-request:${requestId}`);
    const offer = await tx.get<Row>(
      `SELECT * FROM rooms_override_replacement_offers WHERE id = ? FOR UPDATE`,
      [offerId],
    );
    if (!offer) throw new RoomsDataError("not_found", "Replacement offer not found.", 404);
    // Re-read under the lock: the unlocked probe above may have raced a
    // coordinator retiring this very offer.
    if (String(offer.state) !== "pending") {
      throw new RoomsDataError("already_resolved", "That replacement offer is already resolved.", 409);
    }
    if (String(offer.displaced_user_id) !== actor.user.id) {
      throw new RoomsDataError("forbidden", "Only the reservation owner may answer this offer.", 403);
    }
    const targetReservationId = String(offer.displaced_reservation_id);
    const notificationIds: string[] = [];

    if (!accept) {
      await tx.run(
        `UPDATE rooms_override_replacement_offers
            SET state = 'refused', responded_at = CURRENT_TIMESTAMP, responded_by_user_id = ?
          WHERE id = ?`,
        [actor.user.id, offerId],
      );
      await tx.run(
        `UPDATE rooms_override_requests SET status = 'pending' WHERE id = ? AND status = 'awaiting_owner'`,
        [requestId],
      );
      await audit(tx, {
        actorUserId: actor.user.id,
        action: "override_replacement_refused",
        resourceType: "override_request",
        resourceId: requestId,
        before: { offerId, state: "pending" },
        after: { offerId, state: "refused", requestStatus: "pending" },
      });
      return { offerId, state: "refused" as const, notificationIds };
    }

    const request = await tx.get<Row>(
      `SELECT * FROM rooms_override_requests WHERE id = ? FOR UPDATE`,
      [requestId],
    );
    if (!request) throw new RoomsDataError("not_found", "Override request not found.", 404);
    // The offer is only live while its request still waits on this answer. A
    // request that was declined or resolved another way must not be revived by
    // an acceptance that arrives late.
    if (String(request.status) !== "awaiting_owner") {
      throw new RoomsDataError(
        "already_decided",
        "That request was already resolved, so this offer no longer applies.",
        409,
      );
    }
    const decision = await tx.get<Row>(
      `SELECT * FROM rooms_override_decisions WHERE id = ?`,
      [String(offer.decision_id)],
    );
    if (!decision) throw new RoomsDataError("not_found", "Override decision not found.", 404);

    await advisoryLock(tx, `rooms-reservation:${targetReservationId}`);
    const target = await lockedReservation(tx, targetReservationId);
    const date = String(target.booking_date_text ?? dateOnly(target.booking_date));
    await scheduleDayLock(tx, date);
    const resourceType = String(request.resource_type) as RoomResourceType;
    await advisoryLock(tx, `rooms-capacity:${date}:${resourceType}`);

    if (Number(target.version) !== Number(decision.target_version_before)) {
      throw new RoomsDataError(
        "reservation_version_conflict",
        "That reservation changed after the offer was made. Nothing was moved.",
        409,
      );
    }
    // Time did not stand still while the owner considered the offer. The slot
    // must not have started, and a stronger claim submitted since the offer was
    // made must still win.
    const targetStartsAt = tsz(target.starts_at);
    const now = new Date();
    if (now.getTime() >= targetStartsAt.getTime()) {
      throw new RoomsDataError(
        "override_window_closed",
        "That reservation has already started, so it can no longer be moved.",
        409,
        { startsAt: targetStartsAt.toISOString() },
      );
    }
    const requesterPriority = Number(request.effective_priority_level) as RoomPriorityLevel;
    const stronger = (await competingRequests(tx, requestId))
      .find((item) => item.priorityLevel < requesterPriority);
    if (stronger) {
      throw new RoomsDataError(
        "higher_priority_request_pending",
        "A higher-priority request for the same capacity arrived after this offer. A coordinator must decide that one first.",
        409,
        { requestId: stronger.id, priorityLevel: stronger.priorityLevel },
      );
    }
    // Whether this counts as a last-minute change is judged now, not when the
    // offer was written.
    const lastMinute = roomsDecisionIsLastMinute(targetStartsAt, now);
    const offeredStart = String(await timeText(tx, offer.offered_starts_at));
    const offeredEnd = String(await timeText(tx, offer.offered_ends_at));
    const offeredUnitId = String(offer.offered_unit_id);
    const winnerStart = String(target.start_time);
    const winnerEnd = String(target.end_time);
    const allocation = await reservationAllocation(tx, targetReservationId);
    const contestedUnitId = String(allocation.resource_unit_id);

    const stillFree = await unitIsFree(
      tx,
      offeredUnitId,
      date,
      offeredStart,
      offeredEnd,
      [targetReservationId],
    );
    if (!stillFree) {
      throw new RoomsDataError(
        "replacement_unavailable",
        "That replacement is no longer free. Nothing was moved.",
        409,
      );
    }
    await ensureScheduleIsOpen(tx, date, offeredStart, offeredEnd);

    // The accepted window becomes the reservation's own window, so the
    // "never ends later than originally booked" invariant tracks the move
    // instead of fighting it.
    await tx.run(
      `UPDATE rooms_reservations
          SET starts_at = ((booking_date + ?::TIME) AT TIME ZONE 'America/Los_Angeles'),
              ends_at = ((booking_date + ?::TIME) AT TIME ZONE 'America/Los_Angeles'),
              original_ends_at = ((booking_date + ?::TIME) AT TIME ZONE 'America/Los_Angeles'),
              updated_at = CURRENT_TIMESTAMP, version = version + 1
        WHERE id = ?`,
      [offeredStart, offeredEnd, offeredEnd, targetReservationId],
    );
    await tx.run(
      `UPDATE rooms_reservation_allocations
          SET resource_unit_id = ?
        WHERE reservation_id = ? AND resource_type = ?`,
      [offeredUnitId, targetReservationId, resourceType],
    );
    await tx.run(
      `UPDATE rooms_override_replacement_offers
          SET state = 'accepted', responded_at = CURRENT_TIMESTAMP, responded_by_user_id = ?
        WHERE id = ?`,
      [actor.user.id, offerId],
    );

    const requesterUserId = String(request.requester_user_id);
    const requesterDisplayName = await requireRoomsApprovedMember(tx, requesterUserId);
    const requestPurpose = String(request.corrected_purpose ?? request.purpose) as RoomPurpose;
    const assignment = await assignUnit(
      tx,
      resourceType,
      date,
      winnerStart,
      winnerEnd,
      contestedUnitId,
      targetReservationId,
    );
    if (!assignment.unitId) {
      throw new RoomsDataError(
        "no_continuous_availability",
        "That slot is no longer free. Nothing was moved.",
        409,
      );
    }
    const createdReservationId = newId("rrsv");
    await insertReservation(tx, {
      id: createdReservationId,
      ownerUserId: requesterUserId,
      displayName: requesterDisplayName,
      date,
      start: winnerStart,
      end: winnerEnd,
      resourceTypes: [resourceType],
      preferredUnitId: null,
      purpose: requestPurpose,
      purposeDetails: request.purpose_details ? String(request.purpose_details) : null,
      source: "coordinator",
      actorUserId: String(decision.decided_by_user_id),
      allocationIds: [{ type: resourceType, unitId: assignment.unitId }],
    });

    // The applied decision is its own append-only row; the offered one stays as
    // the record of what was proposed.
    const appliedDecisionId = newId("rovd");
    await tx.run(
      `INSERT INTO rooms_override_decisions
        (id, request_id, decided_by_user_id, outcome, resolution,
         target_reservation_id, target_version_before,
         displaced_user_id, displaced_original_starts_at,
         displaced_original_ends_at, displaced_original_unit_id,
         created_reservation_id,
         requester_priority_level, target_priority_level,
         equal_priority, exceptional_need, exceptional_justification,
         last_minute, comparison_json, decision_note)
       SELECT ?, request_id, decided_by_user_id, 'approved', 'replacement_offer',
              target_reservation_id, ?, displaced_user_id,
              displaced_original_starts_at, displaced_original_ends_at,
              displaced_original_unit_id, ?,
              requester_priority_level, target_priority_level,
              equal_priority, exceptional_need, exceptional_justification,
              ?, comparison_json, decision_note
         FROM rooms_override_decisions WHERE id = ?`,
      [
        appliedDecisionId,
        Number(target.version),
        createdReservationId,
        lastMinute,
        String(offer.decision_id),
      ],
    );
    await tx.run(
      `UPDATE rooms_override_requests
          SET status = 'approved', decided_at = CURRENT_TIMESTAMP, decided_by_user_id = ?
        WHERE id = ?`,
      [String(decision.decided_by_user_id), requestId],
    );
    await audit(tx, {
      actorUserId: actor.user.id,
      action: "override_replacement_accepted",
      resourceType: "override_request",
      resourceId: requestId,
      before: { offerId, targetUnitId: contestedUnitId, targetStart: winnerStart, targetEnd: winnerEnd },
      after: {
        offerId,
        state: "accepted",
        decisionId: appliedDecisionId,
        movedToUnitId: offeredUnitId,
        movedStart: offeredStart,
        movedEnd: offeredEnd,
        createdReservationId,
      },
    });
    notificationIds.push(await recordRoomNotification(tx, {
      userId: requesterUserId,
      kind: "override_approved",
      requestId,
      decisionId: appliedDecisionId,
      reservationId: createdReservationId,
      lastMinute,
      body: { date, start: winnerStart, end: winnerEnd, resourceType },
    }));
    return {
      offerId,
      state: "accepted" as const,
      decisionId: appliedDecisionId,
      createdReservationId,
      notificationIds,
    };
  });

  await deliverRoomNotifications(db, applied.notificationIds);
  const { notificationIds, ...result } = applied;
  void notificationIds;
  return result;
}

async function timeText(db: PartnerSql, value: unknown): Promise<string> {
  const row = await db.get<Row>(
    `SELECT to_char(?::TIMESTAMPTZ AT TIME ZONE 'America/Los_Angeles', 'HH24:MI') AS value`,
    [value instanceof Date ? value.toISOString() : String(value)],
  );
  return String(row?.value ?? "");
}

/**
 * Correct a mistaken priority. Both classifications survive: the original stays
 * on the request, the correction is appended, and the requester is told.
 */
export async function reclassifyRoomOverridePriority(
  actor: PartnerActor,
  requestIdValue: unknown,
  rawInput: Row,
  db: PartnerSql = getPartnerDb(),
) {
  requireRoomsModule(actor);
  requirePriorityWorkflowsFeature();
  await ensureRoomsSchema(db);
  await requireRoomManager(actor, db);
  const requestId = text(requestIdValue, "Override request", 80);
  const correctedPurpose = roomPurpose(rawInput.correctedPurpose);
  if (!correctedPurpose) throw new RoomsDataError("invalid_request", "Choose a corrected purpose.");
  const correctedLevel = requireRoomPriorityLevel(correctedPurpose);
  const reason = reasonText(rawInput.reason, "Reclassification reason");

  const applied = await db.transaction(async (tx) => {
    const request = await tx.get<Row>(
      `SELECT * FROM rooms_override_requests WHERE id = ? FOR UPDATE`,
      [requestId],
    );
    if (!request) throw new RoomsDataError("not_found", "Override request not found.", 404);
    const status = String(request.status);
    if (status !== "pending" && status !== "awaiting_owner") {
      throw new RoomsDataError(
        "already_decided",
        "A decided override request can no longer be reclassified.",
        409,
      );
    }
    // Reclassifying changes who wins, so the owner of the reservation under
    // threat benefits from it just as directly as the requester does.
    const target = await tx.get<Row>(
      `SELECT owner_user_id, starts_at FROM rooms_reservations WHERE id = ?`,
      [String(request.target_reservation_id)],
    );
    assertNoBenefit(
      actor.user.id,
      [
        { label: "requester", userId: String(request.requester_user_id) },
        { label: "submitter", userId: String(request.submitted_by_user_id) },
        {
          label: "displaced_owner",
          userId: target?.owner_user_id ? String(target.owner_user_id) : null,
        },
      ],
      "A coordinator cannot reclassify an override they would benefit from.",
    );
    if (target && tsz(target.starts_at).getTime() <= Date.now()) {
      throw new RoomsDataError(
        "override_window_closed",
        "That reservation has already started, so its priority no longer changes anything.",
        409,
      );
    }
    const currentPurpose = String(request.corrected_purpose ?? request.purpose) as RoomPurpose;
    const currentLevel = Number(request.effective_priority_level);
    if (currentPurpose === correctedPurpose && currentLevel === correctedLevel) {
      throw new RoomsDataError(
        "no_change",
        "That is already the classification on this request.",
        409,
      );
    }
    const reclassificationId = newId("rrcl");
    await tx.run(
      `INSERT INTO rooms_priority_reclassifications
        (id, request_id, original_purpose, original_priority_level,
         corrected_purpose, corrected_priority_level, reason, corrected_by_user_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        reclassificationId,
        requestId,
        currentPurpose,
        currentLevel,
        correctedPurpose,
        correctedLevel,
        reason,
        actor.user.id,
      ],
    );
    await tx.run(
      `UPDATE rooms_override_requests
          SET corrected_purpose = ?, effective_priority_level = ?
        WHERE id = ?`,
      [correctedPurpose, correctedLevel, requestId],
    );
    await audit(tx, {
      actorUserId: actor.user.id,
      action: "override_priority_reclassified",
      resourceType: "override_request",
      resourceId: requestId,
      before: { purpose: currentPurpose, priorityLevel: currentLevel },
      after: {
        purpose: correctedPurpose,
        priorityLevel: correctedLevel,
        reclassificationId,
        originalPurpose: String(request.purpose),
        originalPriorityLevel: Number(request.priority_level),
      },
      reason,
    });
    const notificationIds = [await recordRoomNotification(tx, {
      userId: String(request.requester_user_id),
      kind: "priority_reclassified",
      requestId,
      priorityCategory: publicPurpose(correctedPurpose),
      body: {
        originalCategory: publicPurpose(String(request.purpose) as RoomPurpose),
        correctedCategory: publicPurpose(correctedPurpose),
      },
    })];
    return {
      requestId,
      reclassificationId,
      originalPriorityLevel: Number(request.priority_level),
      originalPurpose: String(request.purpose),
      effectivePriorityLevel: correctedLevel,
      correctedPurpose,
      notificationIds,
    };
  });

  await deliverRoomNotifications(db, applied.notificationIds);
  const { notificationIds, ...result } = applied;
  void notificationIds;
  return result;
}

/** File the one administrator appeal a decided request is allowed. */
export async function appealRoomOverrideDecision(
  actor: PartnerActor,
  requestIdValue: unknown,
  rawInput: Row,
  db: PartnerSql = getPartnerDb(),
) {
  requireRoomsModule(actor);
  requirePriorityWorkflowsFeature();
  await ensureRoomsSchema(db);
  const requestId = text(requestIdValue, "Override request", 80);
  const newInformation = reasonText(rawInput.newInformation, "New information");

  return db.transaction(async (tx) => {
    const request = await tx.get<Row>(
      `SELECT * FROM rooms_override_requests WHERE id = ? FOR UPDATE`,
      [requestId],
    );
    if (!request) throw new RoomsDataError("not_found", "Override request not found.", 404);
    const status = String(request.status);
    if (status !== "approved" && status !== "declined") {
      throw new RoomsDataError("not_decided", "Only a decided request can be appealed.", 409);
    }
    const decision = await tx.get<Row>(
      `SELECT * FROM rooms_override_decisions
        WHERE request_id = ? AND outcome IN ('approved', 'declined')
        ORDER BY created_at DESC, id DESC LIMIT 1`,
      [requestId],
    );
    if (!decision) throw new RoomsDataError("not_found", "Override decision not found.", 404);

    const displacedUserId = decision.displaced_user_id ? String(decision.displaced_user_id) : null;
    const allowed = [
      String(request.requester_user_id),
      String(request.submitted_by_user_id),
      ...(displacedUserId ? [displacedUserId] : []),
    ];
    if (!allowed.includes(actor.user.id)) {
      throw new RoomsDataError(
        "forbidden",
        "Only someone this decision affected may appeal it.",
        403,
      );
    }
    const existing = await tx.get<Row>(
      `SELECT id FROM rooms_override_appeals WHERE request_id = ?`,
      [requestId],
    );
    if (existing) {
      throw new RoomsDataError(
        "appeal_already_filed",
        "This request has already used its one appeal.",
        409,
        { appealId: String(existing.id) },
      );
    }
    const appealId = newId("rapl");
    await tx.run(
      `INSERT INTO rooms_override_appeals
        (id, request_id, decision_id, appellant_user_id, new_information)
       VALUES (?, ?, ?, ?, ?)`,
      [appealId, requestId, String(decision.id), actor.user.id, newInformation],
    );
    await audit(tx, {
      actorUserId: actor.user.id,
      action: "override_appeal_filed",
      resourceType: "override_appeal",
      resourceId: appealId,
      after: { requestId, decisionId: String(decision.id) },
    });
    return { id: appealId, requestId, status: "pending" as const };
  });
}

/**
 * One administrator decides the appeal. A reversal only lands when it can be
 * applied without conflicting with anything booked since; otherwise the
 * original decision remains effective and the block is recorded.
 */
export async function decideRoomOverrideAppeal(
  actor: PartnerActor,
  appealIdValue: unknown,
  rawInput: Row,
  db: PartnerSql = getPartnerDb(),
) {
  requireRoomsModule(actor);
  requirePriorityWorkflowsFeature();
  await ensureRoomsSchema(db);
  await requireRoomAdmin(actor, db);
  const appealId = text(appealIdValue, "Appeal", 80);
  const outcome = rawInput.outcome === "uphold" || rawInput.outcome === "reverse"
    ? rawInput.outcome
    : null;
  if (!outcome) throw new RoomsDataError("invalid_request", "Choose uphold or reverse.");
  const note = text(rawInput.note, "Appeal note", 500, false) || null;
  if (note) assertSafeOverrideReason(note, "Appeal note");

  const applied = await db.transaction(async (tx) => {
    const appeal = await tx.get<Row>(
      `SELECT * FROM rooms_override_appeals WHERE id = ? FOR UPDATE`,
      [appealId],
    );
    if (!appeal) throw new RoomsDataError("not_found", "Appeal not found.", 404);
    if (String(appeal.status) !== "pending") {
      throw new RoomsDataError("already_decided", "That appeal is already decided.", 409);
    }
    const request = await tx.get<Row>(
      `SELECT * FROM rooms_override_requests WHERE id = ? FOR UPDATE`,
      [String(appeal.request_id)],
    );
    if (!request) throw new RoomsDataError("not_found", "Override request not found.", 404);
    const decision = await tx.get<Row>(
      `SELECT * FROM rooms_override_decisions WHERE id = ?`,
      [String(appeal.decision_id)],
    );
    if (!decision) throw new RoomsDataError("not_found", "Override decision not found.", 404);

    const displacedUserId = decision.displaced_user_id ? String(decision.displaced_user_id) : null;
    // A declined decision records no displaced owner, so resolve the reservation
    // that was protected as well — its owner gained from the decline and cannot
    // sit in judgement of the appeal against it.
    const protectedOwner = await tx.get<Row>(
      `SELECT owner_user_id FROM rooms_reservations WHERE id = ?`,
      [String(decision.target_reservation_id)],
    );
    assertNoBenefit(
      actor.user.id,
      [
        { label: "requester", userId: String(request.requester_user_id) },
        { label: "submitter", userId: String(request.submitted_by_user_id) },
        { label: "displaced_owner", userId: displacedUserId },
        {
          label: "target_owner",
          userId: protectedOwner?.owner_user_id ? String(protectedOwner.owner_user_id) : null,
        },
        { label: "appellant", userId: String(appeal.appellant_user_id) },
      ],
      "An administrator cannot decide an appeal they would benefit from.",
    );

    const notificationIds: string[] = [];
    const finish = async (
      status: "upheld" | "reversed" | "reversal_blocked",
      blockedCode: string | null,
    ) => {
      await tx.run(
        `UPDATE rooms_override_appeals
            SET status = ?, decided_by_user_id = ?, decided_at = CURRENT_TIMESTAMP,
                decision_note = ?, blocked_code = ?
          WHERE id = ?`,
        [status, actor.user.id, note, blockedCode, appealId],
      );
      await audit(tx, {
        actorUserId: actor.user.id,
        action: "override_appeal_decided",
        resourceType: "override_appeal",
        resourceId: appealId,
        before: { status: "pending" },
        after: {
          status,
          blockedCode,
          requestId: String(request.id),
          decisionId: String(decision.id),
        },
        reason: note,
      });
      notificationIds.push(await recordRoomNotification(tx, {
        userId: String(appeal.appellant_user_id),
        kind: "appeal_decided",
        requestId: String(request.id),
        decisionId: String(decision.id),
        body: { status, blockedCode },
      }));
      return { appealId, status, blockedCode, notificationIds };
    };

    if (outcome === "uphold") return finish("upheld", null);

    // A declined request has nothing to unwind; reversing it means deciding
    // again, which only a coordinator with the current capacity picture may do.
    if (String(decision.outcome) !== "approved" || !decision.created_reservation_id) {
      return finish("reversal_blocked", "decline_requires_new_decision");
    }
    const resolution = String(decision.resolution) as RoomOverrideResolution;
    if (resolution === "equivalent_move") {
      // Nobody lost time; there is nothing to restore beyond the unit swap,
      // which a coordinator edit handles without an engine reversal.
      return finish("reversal_blocked", "equivalent_move_not_reversible");
    }

    const winnerReservationId = String(decision.created_reservation_id);
    const targetReservationId = String(decision.target_reservation_id);
    await advisoryLock(tx, `rooms-reservation:${targetReservationId}`);
    await advisoryLock(tx, `rooms-reservation:${winnerReservationId}`);
    const winner = await lockedReservation(tx, winnerReservationId);
    if (String(winner.status) !== "confirmed") {
      return finish("reversal_blocked", "winner_reservation_already_gone");
    }
    const target = await lockedReservation(tx, targetReservationId);
    const date = String(target.booking_date_text ?? dateOnly(target.booking_date));
    await scheduleDayLock(tx, date);
    const resourceType = String(request.resource_type) as RoomResourceType;
    await advisoryLock(tx, `rooms-capacity:${date}:${resourceType}`);

    const originalUnitId = String(decision.displaced_original_unit_id ?? "");
    const originalStart = await timeText(tx, decision.displaced_original_starts_at);
    const originalEnd = await timeText(tx, decision.displaced_original_ends_at);
    if (!originalUnitId || !originalStart || !originalEnd) {
      return finish("reversal_blocked", "original_slot_unknown");
    }
    // Conflict-safe only: the original window must be free once the winner's
    // reservation is out of the way, ignoring the displaced reservation itself.
    const free = await unitIsFree(tx, originalUnitId, date, originalStart, originalEnd, [
      winnerReservationId,
      targetReservationId,
    ]);
    if (!free) return finish("reversal_blocked", "slot_no_longer_available");

    await tx.run(
      `UPDATE rooms_reservations
          SET status = 'cancelled', cancelled_at = CURRENT_TIMESTAMP,
              cancelled_by_user_id = ?, updated_at = CURRENT_TIMESTAMP,
              version = version + 1
        WHERE id = ?`,
      [actor.user.id, winnerReservationId],
    );
    // Restore the whole original geometry, not just the ending. An accepted
    // replacement moved the start, the end AND the unit, so putting back only
    // one of the three would leave the reservation somewhere it never was.
    await tx.run(
      `UPDATE rooms_reservations
          SET status = 'confirmed', cancelled_at = NULL, cancelled_by_user_id = NULL,
              starts_at = ((booking_date + ?::TIME) AT TIME ZONE 'America/Los_Angeles'),
              ends_at = ((booking_date + ?::TIME) AT TIME ZONE 'America/Los_Angeles'),
              original_ends_at = ((booking_date + ?::TIME) AT TIME ZONE 'America/Los_Angeles'),
              updated_at = CURRENT_TIMESTAMP, version = version + 1
        WHERE id = ?`,
      [originalStart, originalEnd, originalEnd, targetReservationId],
    );
    await tx.run(
      `UPDATE rooms_reservation_allocations
          SET resource_unit_id = ?
        WHERE reservation_id = ? AND resource_type = ?`,
      [originalUnitId, targetReservationId, resourceType],
    );
    if (displacedUserId) {
      notificationIds.push(await recordRoomNotification(tx, {
        userId: displacedUserId,
        kind: "appeal_decided",
        requestId: String(request.id),
        decisionId: String(decision.id),
        reservationId: targetReservationId,
        body: { status: "reversed", date, start: originalStart, end: originalEnd },
      }));
    }
    return finish("reversed", null);
  });

  await deliverRoomNotifications(db, applied.notificationIds);
  const { notificationIds, ...result } = applied;
  void notificationIds;
  return result;
}

/** Administrators only. Ordinary booking is never affected. */
export async function suspendRoomOverridePrivileges(
  actor: PartnerActor,
  rawInput: Row,
  db: PartnerSql = getPartnerDb(),
) {
  requireRoomsModule(actor);
  requirePriorityWorkflowsFeature();
  await ensureRoomsSchema(db);
  await requireRoomAdmin(actor, db);
  const userId = text(rawInput.userId, "Member account", 80);
  const reason = reasonText(rawInput.reason, "Suspension reason");
  const endsAt = new Date(String(rawInput.endsAt ?? ""));
  if (Number.isNaN(endsAt.getTime()) || endsAt.getTime() <= Date.now()) {
    throw new RoomsDataError("invalid_request", "Choose an end time in the future.");
  }
  if (userId === actor.user.id) {
    throw new RoomsDataError(
      "self_review_forbidden",
      "An administrator cannot suspend their own override privileges.",
      403,
    );
  }
  return db.transaction(async (tx) => {
    await advisoryLock(tx, `rooms-override-suspension:${userId}`);
    // Close out anything that already ran its course, so a past suspension can
    // never block a new one.
    await closeElapsedSuspensions(tx, userId);
    const existing = await tx.get<Row>(
      `SELECT id FROM rooms_override_suspensions
        WHERE user_id = ? AND lifted_at IS NULL AND expired_at IS NULL`,
      [userId],
    );
    if (existing) {
      throw new RoomsDataError(
        "already_suspended",
        "That member's override privileges are already suspended.",
        409,
        { suspensionId: String(existing.id) },
      );
    }
    const suspensionId = newId("rsus");
    await tx.run(
      `INSERT INTO rooms_override_suspensions
        (id, user_id, reason, ends_at, created_by_user_id)
       VALUES (?, ?, ?, ?::TIMESTAMPTZ, ?)`,
      [suspensionId, userId, reason, endsAt.toISOString(), actor.user.id],
    );
    await audit(tx, {
      actorUserId: actor.user.id,
      action: "override_privileges_suspended",
      resourceType: "override_suspension",
      resourceId: suspensionId,
      after: { userId, endsAt: endsAt.toISOString() },
      reason,
    });
    return { id: suspensionId, userId, endsAt: endsAt.toISOString() };
  });
}

export async function liftRoomOverrideSuspension(
  actor: PartnerActor,
  suspensionIdValue: unknown,
  rawInput: Row,
  db: PartnerSql = getPartnerDb(),
) {
  requireRoomsModule(actor);
  requirePriorityWorkflowsFeature();
  await ensureRoomsSchema(db);
  await requireRoomAdmin(actor, db);
  const suspensionId = text(suspensionIdValue, "Suspension", 80);
  const reason = text(rawInput.reason, "Lifting reason", 500, false) || null;
  return db.transaction(async (tx) => {
    const suspension = await tx.get<Row>(
      `SELECT id, user_id, lifted_at, expired_at
         FROM rooms_override_suspensions WHERE id = ? FOR UPDATE`,
      [suspensionId],
    );
    if (!suspension) throw new RoomsDataError("not_found", "Suspension not found.", 404);
    if (suspension.lifted_at || suspension.expired_at) return { id: suspensionId, lifted: true };
    await tx.run(
      `UPDATE rooms_override_suspensions
          SET lifted_at = CURRENT_TIMESTAMP, lifted_by_user_id = ?, lifting_reason = ?,
              updated_at = CURRENT_TIMESTAMP
        WHERE id = ? AND lifted_at IS NULL AND expired_at IS NULL`,
      [actor.user.id, reason, suspensionId],
    );
    await audit(tx, {
      actorUserId: actor.user.id,
      action: "override_privileges_restored",
      resourceType: "override_suspension",
      resourceId: suspensionId,
      before: { userId: String(suspension.user_id), suspended: true },
      after: { userId: String(suspension.user_id), suspended: false },
      reason,
    });
    return { id: suspensionId, lifted: true };
  });
}

/**
 * Called inside `cancelRoomReservation`'s booking mutation transaction. When
 * the reservation just cancelled is one an override created, the displaced
 * member is owed the slot back for 15 minutes or until it starts, whichever is
 * first; keeping the hold in the same transaction preserves precedence.
 */
export async function recordOverrideRestorationHold(
  tx: PartnerSql,
  input: { reservationId: string; actorUserId: string },
): Promise<{ holdId: string; notificationIds: string[] } | null> {
  if (!isRoomsPriorityWorkflowEnabled()) return null;
  // The hold takes capacity away from ordinary booking, so it is written under
  // the same per-day lock every availability decision uses.
  await advisoryLock(tx, `rooms-reservation:${input.reservationId}`);
  const decision = await tx.get<Row>(
    `SELECT * FROM rooms_override_decisions
      WHERE created_reservation_id = ?
      ORDER BY created_at DESC, id DESC LIMIT 1`,
    [input.reservationId],
  );
  if (!decision || !decision.displaced_user_id) return null;
  const resolution = String(decision.resolution ?? "");
  // An equivalent move cost the displaced member nothing, so there is nothing
  // to give back.
  if (resolution === "equivalent_move") return null;
  const winner = await tx.get<Row>(
    `SELECT to_char(booking_date, 'YYYY-MM-DD') AS booking_date_text,
            starts_at, ends_at,
            to_char(starts_at AT TIME ZONE 'America/Los_Angeles', 'HH24:MI') AS start_time,
            to_char(ends_at AT TIME ZONE 'America/Los_Angeles', 'HH24:MI') AS end_time
       FROM rooms_reservations WHERE id = ?`,
    [input.reservationId],
  );
  if (!winner) return null;
  await scheduleDayLock(tx, String(winner.booking_date_text));
  const startsAt = tsz(winner.starts_at);
  const now = new Date();
  if (startsAt.getTime() <= now.getTime()) return null;

  const existing = await tx.get<Row>(
    `SELECT id FROM rooms_restoration_holds
      WHERE source_reservation_id = ? AND state = 'open'`,
    [input.reservationId],
  );
  if (existing) return null;

  const target = await tx.get<Row>(
    `SELECT purpose, purpose_details FROM rooms_reservations WHERE id = ?`,
    [String(decision.target_reservation_id)],
  );
  const purpose = (target?.purpose ?? "other") as RoomPurpose;
  if (roomPriorityLevel(purpose) === null) return null;
  const allocation = await tx.get<Row>(
    `SELECT resource_unit_id, resource_type
       FROM rooms_reservation_allocations
      WHERE reservation_id = ? ORDER BY id LIMIT 1`,
    [input.reservationId],
  );
  const expiresAt = roomsRestorationExpiry(startsAt, now);
  const holdId = newId("rhld");
  await tx.run(
    `INSERT INTO rooms_restoration_holds
      (id, request_id, decision_id, source_reservation_id, displaced_user_id,
       booking_date, starts_at, ends_at, resource_type, resource_unit_id,
       purpose, purpose_details, expires_at)
     VALUES (?, ?, ?, ?, ?, ?::DATE, ?::TIMESTAMPTZ, ?::TIMESTAMPTZ, ?, ?, ?, ?, ?::TIMESTAMPTZ)`,
    [
      holdId,
      String(decision.request_id),
      String(decision.id),
      input.reservationId,
      String(decision.displaced_user_id),
      String(winner.booking_date_text),
      startsAt.toISOString(),
      tsz(winner.ends_at).toISOString(),
      String(allocation?.resource_type ?? "room"),
      allocation ? String(allocation.resource_unit_id) : null,
      purpose,
      target?.purpose_details ? String(target.purpose_details) : null,
      expiresAt.toISOString(),
    ],
  );
  await audit(tx, {
    actorUserId: input.actorUserId,
    action: "restoration_hold_created",
    resourceType: "restoration_hold",
    resourceId: holdId,
    after: {
      displacedUserId: String(decision.displaced_user_id),
      sourceReservationId: input.reservationId,
      decisionId: String(decision.id),
      expiresAt: expiresAt.toISOString(),
    },
  });
  const notificationIds = [await recordRoomNotification(tx, {
    userId: String(decision.displaced_user_id),
    kind: "restoration_offered",
    requestId: String(decision.request_id),
    decisionId: String(decision.id),
    restorationHoldId: holdId,
    priorityCategory: roomPriorityCategory(purpose),
    body: {
      date: String(winner.booking_date_text),
      start: String(winner.start_time),
      end: String(winner.end_time),
      expiresAt: expiresAt.toISOString(),
    },
  })];
  return { holdId, notificationIds };
}

function holdState(row: Row, now: Date): string {
  const state = String(row.state);
  if (state !== "open") return state;
  return tsz(row.expires_at).getTime() <= now.getTime() ? "expired" : "open";
}

/** Expire restoration windows from the scheduler sweep, then release capacity to the waitlist. */
export async function expireDueRoomRestorationHolds(
  db: PartnerSql = getPartnerDb(),
  now = new Date(),
): Promise<{ expired: number }> {
  if (!isRoomsPriorityWorkflowEnabled()) return { expired: 0 };
  await ensureRoomsSchema(db);
  const rows = await db.all<Row>(
    `SELECT id FROM rooms_restoration_holds
      WHERE state = 'open' AND expires_at <= ?::TIMESTAMPTZ
      ORDER BY expires_at, id`,
    [now.toISOString()],
  );
  let expired = 0;
  for (const row of rows) {
    const result = await db.transaction(async (tx) => {
      const hold = await tx.get<Row>(
        `SELECT id, booking_date, resource_type,
                to_char(booking_date, 'YYYY-MM-DD') AS booking_date_text,
                to_char(starts_at AT TIME ZONE 'America/Los_Angeles', 'HH24:MI') AS start_time,
                to_char(ends_at AT TIME ZONE 'America/Los_Angeles', 'HH24:MI') AS end_time
           FROM rooms_restoration_holds
          WHERE id = ? AND state = 'open' AND expires_at <= ?::TIMESTAMPTZ
          FOR UPDATE`,
        [String(row.id), now.toISOString()],
      );
      if (!hold) return null;
      await scheduleDayLock(tx, String(hold.booking_date_text ?? hold.booking_date));
      await advisoryLock(tx, `rooms-capacity:${String(hold.booking_date_text ?? hold.booking_date)}:${String(hold.resource_type)}`);
      await tx.run(
        `UPDATE rooms_restoration_holds SET state = 'expired' WHERE id = ? AND state = 'open'`,
        [String(hold.id)],
      );
      await audit(tx, {
        action: "restoration_hold_expired",
        resourceType: "restoration_hold",
        resourceId: String(hold.id),
        after: { state: "expired" },
      });
      const next = await advanceRoomWaitlistForOpening(tx, {
        date: String(hold.booking_date_text ?? hold.booking_date),
        start: String(hold.start_time),
        end: String(hold.end_time),
        resourceType: String(hold.resource_type) as RoomResourceType,
        openingAt: now,
      });
      return {
        notificationIds: next?.notificationIds ?? [],
      };
    });
    if (!result) continue;
    expired += 1;
    // The hold expiry and first ordinary offer committed together. Push is
    // deliberately best-effort and therefore happens only after that commit.
    await deliverRoomNotifications(db, result.notificationIds);
  }
  return { expired };
}

/** The displaced member's own restoration holds, with live expiry applied. */
export async function listRoomRestorationHolds(
  actor: PartnerActor,
  db: PartnerSql = getPartnerDb(),
) {
  requireRoomsModule(actor);
  requirePriorityWorkflowsFeature();
  await ensureRoomsSchema(db);
  const rows = await db.all<Row>(
    `SELECT hold.*,
            to_char(hold.booking_date, 'YYYY-MM-DD') AS booking_date_text,
            to_char(hold.starts_at AT TIME ZONE 'America/Los_Angeles', 'HH24:MI') AS start_time,
            to_char(hold.ends_at AT TIME ZONE 'America/Los_Angeles', 'HH24:MI') AS end_time,
            unit.label AS unit_label
       FROM rooms_restoration_holds hold
       LEFT JOIN rooms_resource_units unit ON unit.id = hold.resource_unit_id
      WHERE hold.displaced_user_id = ?
      ORDER BY hold.created_at DESC, hold.id DESC`,
    [actor.user.id],
  );
  const now = new Date();
  return {
    holds: rows.map((row) => ({
      id: String(row.id),
      state: holdState(row, now),
      date: String(row.booking_date_text),
      start: String(row.start_time),
      end: String(row.end_time),
      resourceType: String(row.resource_type) as RoomResourceType,
      unitId: row.resource_unit_id ? String(row.resource_unit_id) : null,
      unitLabel: row.unit_label ? String(row.unit_label) : null,
      purpose: String(row.purpose) as RoomPurpose,
      purposeLabel: publicPurpose(String(row.purpose) as RoomPurpose),
      expiresAt: iso(row.expires_at),
      claimedReservationId: row.claimed_reservation_id ? String(row.claimed_reservation_id) : null,
    })),
  };
}

/** Claim a restoration hold within its window. */
export async function claimRoomRestorationHold(
  actor: PartnerActor,
  holdIdValue: unknown,
  db: PartnerSql = getPartnerDb(),
) {
  requireRoomsModule(actor);
  requirePriorityWorkflowsFeature();
  await ensureRoomsSchema(db);
  const holdId = text(holdIdValue, "Restoration hold", 80);
  const outcome = await db.transaction(async (tx) => {
    const hold = await tx.get<Row>(
      `SELECT hold.*,
              to_char(hold.booking_date, 'YYYY-MM-DD') AS booking_date_text,
              to_char(hold.starts_at AT TIME ZONE 'America/Los_Angeles', 'HH24:MI') AS start_time,
              to_char(hold.ends_at AT TIME ZONE 'America/Los_Angeles', 'HH24:MI') AS end_time
         FROM rooms_restoration_holds hold WHERE hold.id = ? FOR UPDATE`,
      [holdId],
    );
    if (!hold) throw new RoomsDataError("not_found", "Restoration offer not found.", 404);
    if (String(hold.displaced_user_id) !== actor.user.id) {
      throw new RoomsDataError("forbidden", "That restoration offer belongs to someone else.", 403);
    }
    if (String(hold.state) !== "open") {
      throw new RoomsDataError("already_resolved", "That restoration offer is closed.", 409);
    }
    const now = new Date();
    if (tsz(hold.expires_at).getTime() <= now.getTime()) {
      const date = String(hold.booking_date_text);
      const start = String(hold.start_time);
      const end = String(hold.end_time);
      const resourceType = String(hold.resource_type) as RoomResourceType;
      await scheduleDayLock(tx, date);
      await advisoryLock(tx, `rooms-capacity:${date}:${resourceType}`);
      await tx.run(
        `UPDATE rooms_restoration_holds SET state = 'expired' WHERE id = ? AND state = 'open'`,
        [holdId],
      );
      await audit(tx, {
        actorUserId: actor.user.id,
        action: "restoration_hold_expired",
        resourceType: "restoration_hold",
        resourceId: holdId,
        before: { state: "open" },
        after: { state: "expired" },
      });
      const next = await advanceRoomWaitlistForOpening(tx, {
        date,
        start,
        end,
        resourceType,
        openingAt: now,
      });
      return { expired: true as const, notificationIds: next?.notificationIds ?? [] };
    }
    const date = String(hold.booking_date_text);
    const start = String(hold.start_time);
    const end = String(hold.end_time);
    const resourceType = String(hold.resource_type) as RoomResourceType;
    await scheduleDayLock(tx, date);
    await advisoryLock(tx, `rooms-capacity:${date}:${resourceType}`);
    await ensureScheduleIsOpen(tx, date, start, end);
    const assignment = await assignUnit(
      tx,
      resourceType,
      date,
      start,
      end,
      hold.resource_unit_id ? String(hold.resource_unit_id) : null,
      null,
      // The member's own hold is what they are cashing in, so it must not read
      // as an obstacle to their own claim.
      { restorationBeneficiaryUserId: actor.user.id },
    );
    if (!assignment.unitId) {
      throw new RoomsDataError(
        "restoration_unavailable",
        "That slot is no longer free.",
        409,
      );
    }
    const reservationId = newId("rrsv");
    await insertReservation(tx, {
      id: reservationId,
      ownerUserId: actor.user.id,
      displayName: actor.user.displayName,
      date,
      start,
      end,
      resourceTypes: [resourceType],
      preferredUnitId: hold.resource_unit_id ? String(hold.resource_unit_id) : null,
      purpose: String(hold.purpose) as RoomPurpose,
      purposeDetails: hold.purpose_details ? String(hold.purpose_details) : null,
      source: "member",
      actorUserId: actor.user.id,
      allocationIds: [{ type: resourceType, unitId: assignment.unitId }],
    });
    await tx.run(
      `UPDATE rooms_restoration_holds
          SET state = 'claimed', claimed_reservation_id = ?, claimed_at = CURRENT_TIMESTAMP
        WHERE id = ? AND state = 'open'`,
      [reservationId, holdId],
    );
    await audit(tx, {
      actorUserId: actor.user.id,
      action: "restoration_hold_claimed",
      resourceType: "restoration_hold",
      resourceId: holdId,
      before: { state: "open" },
      after: { state: "claimed", reservationId, unitId: assignment.unitId },
    });
    return {
      expired: false as const,
      notificationIds: [] as string[],
      id: holdId,
      state: "claimed" as const,
      reservationId,
      unitId: assignment.unitId,
      date,
      start,
      end,
    };
  });
  await deliverRoomNotifications(db, outcome.notificationIds);
  if (outcome.expired) {
    throw new RoomsDataError("restoration_expired", "That restoration offer has expired.", 409);
  }
  const { expired, ...claim } = outcome;
  void expired;
  return claim;
}

/**
 * Recovery for a displaced member: equivalent resources and nearby times for
 * what they lost, with their original purpose prefilled. No private reasons and
 * no requester identity beyond the abbreviated name already sent.
 */
export async function getRoomOverrideRecovery(
  actor: PartnerActor,
  db: PartnerSql = getPartnerDb(),
) {
  requireRoomsModule(actor);
  requirePriorityWorkflowsFeature();
  await ensureRoomsSchema(db);
  const rows = await db.all<Row>(
    `SELECT decision.id, decision.request_id, decision.resolution,
            decision.created_at, decision.last_minute,
            decision.target_reservation_id,
            to_char(decision.displaced_original_starts_at AT TIME ZONE 'America/Los_Angeles', 'YYYY-MM-DD') AS booking_date_text,
            to_char(decision.displaced_original_starts_at AT TIME ZONE 'America/Los_Angeles', 'HH24:MI') AS start_time,
            to_char(decision.displaced_original_ends_at AT TIME ZONE 'America/Los_Angeles', 'HH24:MI') AS end_time,
            decision.displaced_original_unit_id,
            reservation.purpose, reservation.purpose_details,
            request.resource_type
       FROM rooms_override_decisions decision
       JOIN rooms_override_requests request ON request.id = decision.request_id
       LEFT JOIN rooms_reservations reservation
         ON reservation.id = decision.target_reservation_id
      WHERE decision.displaced_user_id = ?
        AND decision.outcome = 'approved'
        AND decision.resolution <> 'equivalent_move'
      ORDER BY decision.created_at DESC, decision.id DESC
      LIMIT 5`,
    [actor.user.id],
  );
  const eligible = new Set(upcomingRoomDates());
  const displacements = [];
  for (const row of rows) {
    const date = String(row.booking_date_text ?? "");
    const start = String(row.start_time ?? "");
    const end = String(row.end_time ?? "");
    if (!eligible.has(date)) continue;
    const resourceType = String(row.resource_type) as RoomResourceType;
    const alternatives = await equivalentFreeUnits(db, {
      resourceType,
      contestedUnitId: row.displaced_original_unit_id
        ? String(row.displaced_original_unit_id)
        : null,
      date,
      start,
      end,
      excludeReservationIds: [],
    });
    const nearbyTimes = await nearbyTimeOptions(db, {
      resourceType,
      contestedUnitId: row.displaced_original_unit_id
        ? String(row.displaced_original_unit_id)
        : null,
      date,
      start,
      end,
    });
    const purpose = (row.purpose ?? "other") as RoomPurpose;
    displacements.push({
      decisionId: String(row.id),
      requestId: String(row.request_id),
      resolution: String(row.resolution) as RoomOverrideResolution,
      date,
      start,
      end,
      resourceType,
      lastMinute: row.last_minute === true,
      // Prefilled so recovery is one tap, not a re-typed form.
      prefill: {
        resourceType,
        purpose,
        purposeLabel: publicPurpose(purpose),
        purposeDetails: row.purpose_details ? String(row.purpose_details) : "",
      },
      equivalentUnits: alternatives,
      nearbyTimes,
    });
  }
  return { displacements };
}

/**
 * The coordinator queue. Coordinators are the only people who read the private
 * operational reasons, because they cannot decide without them.
 */
export async function listRoomOverrideQueue(
  actor: PartnerActor,
  db: PartnerSql = getPartnerDb(),
) {
  requireRoomsModule(actor);
  requirePriorityWorkflowsFeature();
  await ensureRoomsSchema(db);
  await requireRoomManager(actor, db);
  const rows = await db.all<Row>(
    `SELECT request.*,
            to_char(request.booking_date, 'YYYY-MM-DD') AS booking_date_text,
            to_char(request.starts_at AT TIME ZONE 'America/Los_Angeles', 'HH24:MI') AS start_time,
            to_char(request.ends_at AT TIME ZONE 'America/Los_Angeles', 'HH24:MI') AS end_time,
            requester.display_name AS requester_display_name,
            owner.display_name AS owner_display_name,
            target.owner_user_id AS target_owner_user_id,
            target.purpose AS target_purpose,
            target.version AS target_current_version
       FROM rooms_override_requests request
       JOIN partner_profiles requester ON requester.id = request.requester_user_id
       JOIN rooms_reservations target ON target.id = request.target_reservation_id
       LEFT JOIN partner_profiles owner ON owner.id = target.owner_user_id
      WHERE request.status IN ('pending', 'awaiting_owner')
      ORDER BY request.effective_priority_level, request.submitted_at, request.id`,
  );
  const failures = await db.all<Row>(
    `SELECT notification.id, notification.user_id, notification.kind,
            notification.request_id, notification.last_minute,
            delivery.outcome, delivery.failure_code, delivery.attempted_at
       FROM rooms_notification_deliveries delivery
       JOIN rooms_notifications notification ON notification.id = delivery.notification_id
      WHERE delivery.channel = 'push'
        AND delivery.outcome IN ('failed', 'queued', 'unavailable')
      ORDER BY delivery.attempted_at DESC
      LIMIT 50`,
  );
  return {
    requests: rows.map((row) => ({
      id: String(row.id),
      status: String(row.status),
      requesterUserId: String(row.requester_user_id),
      requesterDisplayName: String(row.requester_display_name),
      onBehalfOf: row.on_behalf_of === true,
      submittedByUserId: String(row.submitted_by_user_id),
      date: String(row.booking_date_text),
      start: String(row.start_time),
      end: String(row.end_time),
      resourceType: String(row.resource_type) as RoomResourceType,
      purpose: String(row.purpose) as RoomPurpose,
      correctedPurpose: row.corrected_purpose ? String(row.corrected_purpose) : null,
      priorityLevel: Number(row.priority_level) as RoomPriorityLevel,
      effectivePriorityLevel: Number(row.effective_priority_level) as RoomPriorityLevel,
      targetReservationId: String(row.target_reservation_id),
      targetReservationVersion: Number(row.target_reservation_version),
      targetCurrentVersion: Number(row.target_current_version),
      staleTargetVersion: Number(row.target_current_version) !== Number(row.target_reservation_version),
      targetPriorityLevel: roomPriorityLevel(row.target_purpose as RoomPurpose),
      displacedUserId: row.target_owner_user_id ? String(row.target_owner_user_id) : null,
      displacedDisplayName: row.owner_display_name ? String(row.owner_display_name) : null,
      exceptionalNeed: row.exceptional_need === true,
      // Coordinator-only. Never enters a member projection, a push payload, an
      // audit body, or a URL.
      operationalReason: String(row.operational_reason),
      slotReason: String(row.slot_reason),
      exceptionalJustification: row.exceptional_justification
        ? String(row.exceptional_justification)
        : null,
      submittedAt: iso(row.submitted_at),
    })),
    pushFailures: failures.map((row) => ({
      notificationId: String(row.id),
      userId: String(row.user_id),
      kind: String(row.kind),
      requestId: row.request_id ? String(row.request_id) : null,
      lastMinute: row.last_minute === true,
      outcome: String(row.outcome),
      failureCode: row.failure_code ? String(row.failure_code) : null,
      attemptedAt: iso(row.attempted_at),
    })),
  };
}

/** Coordinator-visible permanent record for one request. */
export async function getRoomOverrideRecord(
  actor: PartnerActor,
  requestIdValue: unknown,
  db: PartnerSql = getPartnerDb(),
) {
  requireRoomsModule(actor);
  requirePriorityWorkflowsFeature();
  await ensureRoomsSchema(db);
  await requireRoomManager(actor, db);
  const requestId = text(requestIdValue, "Override request", 80);
  const request = await db.get<Row>(
    `SELECT * FROM rooms_override_requests WHERE id = ?`,
    [requestId],
  );
  if (!request) throw new RoomsDataError("not_found", "Override request not found.", 404);
  const decisions = await db.all<Row>(
    `SELECT * FROM rooms_override_decisions WHERE request_id = ? ORDER BY created_at, id`,
    [requestId],
  );
  const reclassifications = await db.all<Row>(
    `SELECT * FROM rooms_priority_reclassifications
      WHERE request_id = ? ORDER BY created_at, id`,
    [requestId],
  );
  const appeal = await db.get<Row>(
    `SELECT * FROM rooms_override_appeals WHERE request_id = ?`,
    [requestId],
  );
  return {
    request: {
      id: requestId,
      status: String(request.status),
      priorityLevel: Number(request.priority_level) as RoomPriorityLevel,
      effectivePriorityLevel: Number(request.effective_priority_level) as RoomPriorityLevel,
      purpose: String(request.purpose) as RoomPurpose,
      correctedPurpose: request.corrected_purpose ? String(request.corrected_purpose) : null,
    },
    decisions: decisions.map((row) => ({
      id: String(row.id),
      outcome: String(row.outcome),
      resolution: row.resolution ? String(row.resolution) : null,
      decidedByUserId: String(row.decided_by_user_id),
      lastMinute: row.last_minute === true,
      equalPriority: row.equal_priority === true,
      comparison: row.comparison_json as Record<string, unknown>,
      createdAt: iso(row.created_at),
    })),
    // Both classifications survive a correction, in order.
    reclassifications: reclassifications.map((row) => ({
      id: String(row.id),
      originalPurpose: String(row.original_purpose),
      originalPriorityLevel: Number(row.original_priority_level) as RoomPriorityLevel,
      correctedPurpose: String(row.corrected_purpose),
      correctedPriorityLevel: Number(row.corrected_priority_level) as RoomPriorityLevel,
      correctedByUserId: String(row.corrected_by_user_id),
      createdAt: iso(row.created_at),
    })),
    appeal: appeal
      ? {
          id: String(appeal.id),
          status: String(appeal.status),
          blockedCode: appeal.blocked_code ? String(appeal.blocked_code) : null,
          appellantUserId: String(appeal.appellant_user_id),
        }
      : null,
  };
}

/** Kept for symmetry with the rest of the module's naming. */
export const getRoomOverrideAlternatives = findRoomOverrideAlternatives;
export { validDate as validRoomDate };
