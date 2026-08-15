import { getPartnerDb, type PartnerSql } from "@/lib/partner/db";
import { newId } from "@/lib/partner/crypto";
import type { PartnerActor } from "@/lib/partner/types";

import {
  isRoomsPriorityWorkflowEnabled,
  isStudyRoomsEnabled,
} from "./flags";
import {
  advisoryLock,
  assignUnit,
  audit,
  ensureRoomsSchema,
  ensureScheduleIsOpen,
  insertReservation,
  iso,
  requireRoomsApprovedMember,
  scheduleDayLock,
  text,
  validDate,
  type Row,
} from "./internals";
import {
  deliverRoomNotifications,
  recordRoomNotification,
} from "./notifications";
import { requireRoomPriorityLevel, roomPriorityCategory } from "./priority";
import {
  roomBookingError,
  roomPurpose,
  roomResourceType,
  upcomingRoomDates,
} from "./policy";
import {
  RoomsDataError,
  type RoomPurpose,
  type RoomResourceType,
  type RoomWaitlistEntryStatus,
  type RoomWaitlistEntryView,
  type RoomWaitlistOfferState,
  type RoomWaitlistOfferView,
} from "./types";

const WAITLIST_OFFER_WINDOW_MS = 15 * 60 * 1000;
const WAITLIST_LIMIT = 100;

export type RoomWaitlistRelease = {
  date: string;
  start: string;
  end: string;
  resourceType: RoomResourceType;
};

function requireWaitlistFeature(): void {
  if (!isRoomsPriorityWorkflowEnabled()) {
    throw new RoomsDataError("not_found", "Resource not found.", 404);
  }
}

function parseResource(value: unknown): RoomResourceType {
  const resource = roomResourceType(value);
  if (!resource) {
    throw new RoomsDataError("invalid_request", "Choose a study room, whiteboard, or TV.");
  }
  return resource;
}

function parseWaitlistInput(input: Row): {
  date: string;
  start: string;
  end: string;
  resourceType: RoomResourceType;
  preferredUnitId: string | null;
  purpose: Exclude<RoomPurpose, "blocked">;
  purposeDetails: string | null;
  priorityLevel: 1 | 2 | 3 | 4;
} {
  const date = validDate(input.date);
  if (!upcomingRoomDates().includes(date)) {
    throw new RoomsDataError("invalid_date", "Choose the upcoming Tuesday or Saturday.");
  }
  const start = text(input.start, "Starting time", 5);
  const end = text(input.end, "Ending time", 5);
  const problem = roomBookingError(date, start, end);
  if (problem) throw new RoomsDataError("invalid_time", problem);
  const resourceType = parseResource(input.resourceType);
  const purpose = roomPurpose(input.purpose);
  if (!purpose || purpose === "blocked") {
    throw new RoomsDataError("priority_ineligible", "Choose a member purpose for the waitlist.");
  }
  const purposeDetails = text(input.purposeDetails, "Purpose details", 240, false) || null;
  if (purpose === "other" && !purposeDetails) {
    throw new RoomsDataError("invalid_request", "Purpose details are required for Other.");
  }
  const preferredUnitId = input.preferredUnitId === undefined
    || input.preferredUnitId === null
    || input.preferredUnitId === ""
    ? null
    : text(input.preferredUnitId, "Preferred numbered unit", 120);
  return {
    date,
    start,
    end,
    resourceType,
    preferredUnitId,
    purpose,
    purposeDetails,
    priorityLevel: requireRoomPriorityLevel(purpose),
  };
}

function timestamp(value: unknown): Date {
  const date = new Date(String(value));
  if (Number.isNaN(date.getTime())) throw new Error("Invalid Study Rooms timestamp.");
  return date;
}

function offerExpiry(startsAt: Date, now: Date): Date {
  const fifteenMinutes = new Date(now.getTime() + WAITLIST_OFFER_WINDOW_MS);
  return fifteenMinutes.getTime() < startsAt.getTime() ? fifteenMinutes : startsAt;
}

export async function queueRoomWaitlistAdvancement(
  tx: PartnerSql,
  input: RoomWaitlistRelease,
): Promise<string> {
  const id = newId("rwlj");
  await tx.run(
    `INSERT INTO rooms_waitlist_advancement_jobs
      (id, booking_date, starts_at, ends_at, resource_type)
     VALUES (?, ?::DATE,
       ((?::DATE + ?::TIME) AT TIME ZONE 'America/Los_Angeles'),
       ((?::DATE + ?::TIME) AT TIME ZONE 'America/Los_Angeles'), ?)`,
    [id, input.date, input.date, input.start, input.date, input.end, input.resourceType],
  );
  return id;
}

async function completeRoomWaitlistAdvancement(
  tx: PartnerSql,
  input: RoomWaitlistRelease,
  jobId?: string,
): Promise<void> {
  await tx.run(
    `UPDATE rooms_waitlist_advancement_jobs
        SET state = 'completed', completed_at = CURRENT_TIMESTAMP,
            last_error_code = NULL
      WHERE state = 'pending'
        AND (?::TEXT IS NULL OR id = ?)
        AND booking_date = ?::DATE
        AND resource_type = ?
        AND starts_at = ((?::DATE + ?::TIME) AT TIME ZONE 'America/Los_Angeles')
        AND ends_at = ((?::DATE + ?::TIME) AT TIME ZONE 'America/Los_Angeles')`,
    [jobId ?? null, jobId ?? null, input.date, input.resourceType, input.date, input.start, input.date, input.end],
  );
}

async function recordRoomWaitlistJobFailure(
  db: PartnerSql,
  jobId: string,
  error: unknown,
): Promise<void> {
  const code = error instanceof RoomsDataError ? error.code : "advancement_failed";
  try {
    await db.transaction((tx) => tx.run(
      `UPDATE rooms_waitlist_advancement_jobs
          SET attempt_count = attempt_count + 1,
              last_attempt_at = CURRENT_TIMESTAMP,
              last_error_code = ?
        WHERE id = ? AND state = 'pending'`,
      [String(code).slice(0, 80), jobId],
    ));
  } catch {
    // The original pending row remains the durable retry evidence. A database
    // outage must not turn a committed booking/cancellation into a failed action.
  }
}

function entryView(row: Row): RoomWaitlistEntryView {
  const offer = row.offer_id
    ? offerView(row)
    : null;
  return {
    id: String(row.id),
    date: String(row.booking_date_text ?? row.booking_date),
    start: String(row.start_time),
    end: String(row.end_time),
    resourceType: String(row.resource_type) as RoomResourceType,
    preferredUnitId: row.preferred_unit_id ? String(row.preferred_unit_id) : null,
    purpose: String(row.purpose) as RoomPurpose,
    purposeLabel: roomPriorityCategory(String(row.purpose) as RoomPurpose),
    priorityLevel: Number(row.priority_level) as 1 | 2 | 3 | 4,
    status: String(row.status) as RoomWaitlistEntryStatus,
    requestedAt: iso(row.requested_at),
    offer,
  };
}

function offerView(row: Row): RoomWaitlistOfferView {
  return {
    id: String(row.offer_id ?? row.id),
    entryId: String(row.entry_id),
    date: String(row.offer_booking_date_text ?? row.booking_date_text ?? row.booking_date),
    start: String(row.offer_start_time ?? row.start_time),
    end: String(row.offer_end_time ?? row.end_time),
    resourceType: String(row.offer_resource_type ?? row.resource_type) as RoomResourceType,
    unitLabel: row.unit_label ? String(row.unit_label) : null,
    expiresAt: iso(row.expires_at),
    state: String(row.offer_state ?? row.state) as RoomWaitlistOfferState,
  };
}

async function listEntriesForUser(
  db: PartnerSql,
  userId: string,
  entryId?: string,
): Promise<Row[]> {
  return db.all<Row>(
    `SELECT entry.id, entry.user_id, entry.booking_date,
            to_char(entry.booking_date, 'YYYY-MM-DD') AS booking_date_text,
            to_char(entry.starts_at AT TIME ZONE 'America/Los_Angeles', 'HH24:MI') AS start_time,
            to_char(entry.ends_at AT TIME ZONE 'America/Los_Angeles', 'HH24:MI') AS end_time,
            entry.resource_type, entry.preferred_unit_id, entry.purpose,
            entry.priority_level, entry.status, entry.requested_at,
            offer.id AS offer_id, offer.entry_id,
            offer.booking_date AS offer_booking_date,
            to_char(offer.starts_at AT TIME ZONE 'America/Los_Angeles', 'HH24:MI') AS offer_start_time,
            to_char(offer.ends_at AT TIME ZONE 'America/Los_Angeles', 'HH24:MI') AS offer_end_time,
            offer.resource_type AS offer_resource_type, offer.expires_at,
            offer.state AS offer_state, unit.label AS unit_label
       FROM rooms_waitlist_entries entry
       LEFT JOIN rooms_waitlist_offers offer
         ON offer.entry_id = entry.id
        AND offer.state = 'pending'
       LEFT JOIN rooms_resource_units unit ON unit.id = offer.offered_unit_id
      WHERE entry.user_id = ?
        AND (?::TEXT IS NULL OR entry.id = ?)
      ORDER BY entry.status IN ('waiting', 'offered') DESC,
               entry.requested_at DESC, entry.id DESC`,
    [userId, entryId ?? null, entryId ?? null],
  );
}

/** Join the priority/FIFO queue for one exact resource window. */
export async function joinRoomWaitlist(
  actor: PartnerActor,
  rawInput: Row,
  db: PartnerSql = getPartnerDb(),
) {
  requireWaitlistFeature();
  if (!isStudyRoomsEnabled()) throw new RoomsDataError("not_found", "Resource not found.", 404);
  await ensureRoomsSchema(db);
  await requireRoomsApprovedMember(db, actor.user.id);
  const input = parseWaitlistInput(rawInput);
  const result = await db.transaction(async (tx) => {
    await advisoryLock(tx, `rooms-waitlist:${actor.user.id}:${input.date}:${input.resourceType}:${input.start}:${input.end}`);
    await scheduleDayLock(tx, input.date);
    await advisoryLock(tx, `rooms-capacity:${input.date}:${input.resourceType}`);
    await ensureScheduleIsOpen(tx, input.date, input.start, input.end);
    if (input.preferredUnitId) {
      const preferred = await tx.get<Row>(
        `SELECT id
           FROM rooms_resource_units
          WHERE id = ? AND resource_type = ? AND active
          LIMIT 1`,
        [input.preferredUnitId, input.resourceType],
      );
      if (!preferred) {
        throw new RoomsDataError(
          "invalid_request",
          "Choose an active numbered unit for the selected resource.",
        );
      }
    }
    const available = await assignUnit(
      tx,
      input.resourceType,
      input.date,
      input.start,
      input.end,
      input.preferredUnitId,
      null,
    );
    if (available.unitId) {
      throw new RoomsDataError(
        "waitlist_capacity_available",
        "That span is open now. Reserve it instead of joining the waitlist.",
        409,
      );
    }
    const existing = await tx.get<Row>(
      `SELECT id, status FROM rooms_waitlist_entries
        WHERE user_id = ? AND booking_date = ?::DATE AND resource_type = ?
          AND starts_at = ((?::DATE + ?::TIME) AT TIME ZONE 'America/Los_Angeles')
          AND ends_at = ((?::DATE + ?::TIME) AT TIME ZONE 'America/Los_Angeles')
          AND status IN ('waiting', 'offered')
        LIMIT 1`,
      [actor.user.id, input.date, input.resourceType, input.date, input.start, input.date, input.end],
    );
    if (existing) {
      throw new RoomsDataError("waitlist_already_joined", "You are already on this waitlist.", 409);
    }
    const entryId = newId("rwl");
    await tx.run(
      `INSERT INTO rooms_waitlist_entries
        (id, user_id, booking_date, starts_at, ends_at, resource_type,
         preferred_unit_id, purpose, purpose_details, priority_level)
       VALUES (?, ?, ?::DATE,
         ((?::DATE + ?::TIME) AT TIME ZONE 'America/Los_Angeles'),
         ((?::DATE + ?::TIME) AT TIME ZONE 'America/Los_Angeles'),
         ?, ?, ?, ?, ?)`,
      [
        entryId,
        actor.user.id,
        input.date,
        input.date,
        input.start,
        input.date,
        input.end,
        input.resourceType,
        input.preferredUnitId,
        input.purpose,
        input.purposeDetails,
        input.priorityLevel,
      ],
    );
    await audit(tx, {
      actorUserId: actor.user.id,
      action: "waitlist_joined",
      resourceType: "waitlist_entry",
      resourceId: entryId,
      after: {
        date: input.date,
        start: input.start,
        end: input.end,
        resourceType: input.resourceType,
        priorityLevel: input.priorityLevel,
      },
    });
    const row = await tx.get<Row>(
      `SELECT entry.*, to_char(entry.booking_date, 'YYYY-MM-DD') AS booking_date_text,
              to_char(entry.starts_at AT TIME ZONE 'America/Los_Angeles', 'HH24:MI') AS start_time,
              to_char(entry.ends_at AT TIME ZONE 'America/Los_Angeles', 'HH24:MI') AS end_time
         FROM rooms_waitlist_entries entry WHERE entry.id = ?`,
      [entryId],
    );
    if (!row) throw new Error("Study Rooms waitlist entry was not created.");
    return { entry: entryView(row), changed: true };
  });
  // A member joining can be the first eligible candidate for an already-open
  // durable release. Failure here never rolls back the join; the pending job is
  // the retry evidence the minute sweep will process.
  try {
    await processRoomWaitlist(db, { limit: WAITLIST_LIMIT });
  } catch {
    // Keep the successful waitlist join visible in-app.
  }
  return result;
}

export async function listRoomWaitlist(
  actor: PartnerActor,
  db: PartnerSql = getPartnerDb(),
) {
  requireWaitlistFeature();
  await ensureRoomsSchema(db);
  await requireRoomsApprovedMember(db, actor.user.id);
  const rows = await listEntriesForUser(db, actor.user.id);
  return { entries: rows.slice(0, WAITLIST_LIMIT).map(entryView) };
}

/**
 * Create one offer for an opening. Callers must be inside a transaction; the
 * helper acquires the same day/capacity locks as booking and is safe to call
 * after a cancellation, early ending, or an expired restoration hold.
 */
export async function advanceRoomWaitlistForOpening(
  tx: PartnerSql,
  input: RoomWaitlistRelease & { openingAt?: Date; jobId?: string },
): Promise<{ offerId: string; notificationIds: string[] } | null> {
  if (!isRoomsPriorityWorkflowEnabled()) return null;
  const now = new Date();
  const openingAt = input.openingAt ?? now;
  const startsAtRow = await tx.get<Row>(
    `SELECT ((?::DATE + ?::TIME) AT TIME ZONE 'America/Los_Angeles') AS starts_at`,
    [input.date, input.start],
  );
  const startsAt = timestamp(startsAtRow?.starts_at);
  const jobId = input.jobId ?? await queueRoomWaitlistAdvancement(tx, input);
  if (startsAt.getTime() <= now.getTime()) {
    await completeRoomWaitlistAdvancement(tx, input, jobId);
    return null;
  }
  await scheduleDayLock(tx, input.date);
  await advisoryLock(tx, `rooms-capacity:${input.date}:${input.resourceType}`);
  await ensureScheduleIsOpen(tx, input.date, input.start, input.end);

  const restoration = await tx.get<Row>(
    `SELECT id FROM rooms_restoration_holds
      WHERE state = 'open' AND expires_at > CURRENT_TIMESTAMP
        AND booking_date = ?::DATE AND resource_type = ?
        AND starts_at < ((?::DATE + ?::TIME) AT TIME ZONE 'America/Los_Angeles')
        AND ends_at > ((?::DATE + ?::TIME) AT TIME ZONE 'America/Los_Angeles')
      LIMIT 1`,
    [input.date, input.resourceType, input.date, input.end, input.date, input.start],
  );
  if (restoration) return null;
  const pending = await tx.get<Row>(
    `SELECT id FROM rooms_waitlist_offers
      WHERE state = 'pending' AND booking_date = ?::DATE AND resource_type = ?
        AND starts_at = ((?::DATE + ?::TIME) AT TIME ZONE 'America/Los_Angeles')
        AND ends_at = ((?::DATE + ?::TIME) AT TIME ZONE 'America/Los_Angeles')
      LIMIT 1`,
    [input.date, input.resourceType, input.date, input.start, input.date, input.end],
  );
  if (pending) {
    // Keep this release evidence pending. A second unit can have opened while
    // the first offer is waiting; the next claim/pass/expiry sweep will use
    // this row to create the next offer rather than silently stranding it.
    return null;
  }

  const candidates = await tx.all<Row>(
    `SELECT entry.*
       FROM rooms_waitlist_entries entry
      WHERE entry.booking_date = ?::DATE
        AND entry.resource_type = ?
        AND entry.starts_at = ((?::DATE + ?::TIME) AT TIME ZONE 'America/Los_Angeles')
        AND entry.ends_at = ((?::DATE + ?::TIME) AT TIME ZONE 'America/Los_Angeles')
        AND entry.status = 'waiting'
        AND NOT EXISTS (
          SELECT 1 FROM rooms_waitlist_offers resolved
           WHERE resolved.entry_id = entry.id
             AND resolved.state IN ('passed', 'expired')
             AND COALESCE(resolved.responded_at, resolved.created_at) >= ?::TIMESTAMPTZ
        )
      ORDER BY entry.priority_level, entry.requested_at, entry.id
      LIMIT ?`,
    [input.date, input.resourceType, input.date, input.start, input.date, input.end, openingAt.toISOString(), WAITLIST_LIMIT],
  );
  for (const candidate of candidates) {
    const candidateId = String(candidate.id);
    const locked = await tx.get<Row>(
      `SELECT * FROM rooms_waitlist_entries WHERE id = ? AND status = 'waiting' FOR UPDATE`,
      [candidateId],
    );
    if (!locked) continue;
    const assignment = await assignUnit(
      tx,
      input.resourceType,
      input.date,
      input.start,
      input.end,
      locked.preferred_unit_id ? String(locked.preferred_unit_id) : null,
      null,
    );
    if (!assignment.unitId) continue;
    const offerId = newId("rwlo");
    const expiresAt = offerExpiry(startsAt, now);
    await tx.run(
      `INSERT INTO rooms_waitlist_offers
        (id, entry_id, booking_date, starts_at, ends_at, resource_type,
         offered_unit_id, offered_at, expires_at)
       VALUES (?, ?, ?::DATE,
         ((?::DATE + ?::TIME) AT TIME ZONE 'America/Los_Angeles'),
         ((?::DATE + ?::TIME) AT TIME ZONE 'America/Los_Angeles'),
         ?, ?, ?::TIMESTAMPTZ, ?::TIMESTAMPTZ)`,
      [
        offerId,
        candidateId,
        input.date,
        input.date,
        input.start,
        input.date,
        input.end,
        input.resourceType,
        assignment.unitId,
        now.toISOString(),
        expiresAt.toISOString(),
      ],
    );
    await tx.run(
      `UPDATE rooms_waitlist_entries SET status = 'offered' WHERE id = ? AND status = 'waiting'`,
      [candidateId],
    );
    await audit(tx, {
      action: "waitlist_offer_created",
      resourceType: "waitlist_offer",
      resourceId: offerId,
      after: {
        entryId: candidateId,
        date: input.date,
        start: input.start,
        end: input.end,
        resourceType: input.resourceType,
        expiresAt: expiresAt.toISOString(),
      },
    });
    const notificationId = await recordRoomNotification(tx, {
      userId: String(locked.user_id),
      kind: "waitlist_offer",
      waitlistEntryId: candidateId,
      waitlistOfferId: offerId,
      priorityCategory: roomPriorityCategory(String(locked.purpose) as RoomPurpose),
      body: {
        date: input.date,
        start: input.start,
        end: input.end,
        resourceType: input.resourceType,
        expiresAt: expiresAt.toISOString(),
      },
    });
    await completeRoomWaitlistAdvancement(tx, input, jobId);
    return { offerId, notificationIds: [notificationId] };
  }
  await completeRoomWaitlistAdvancement(tx, input, jobId);
  return null;
}

async function expireOneOffer(
  tx: PartnerSql,
  offer: Row,
  now: Date,
): Promise<{ date: string; start: string; end: string; resourceType: RoomResourceType; notificationIds: string[] } | null> {
  const offerId = String(offer.id);
  const locked = await tx.get<Row>(
    `SELECT offer.*, entry.user_id, entry.status AS entry_status,
            to_char(offer.booking_date, 'YYYY-MM-DD') AS booking_date_text,
            to_char(offer.starts_at AT TIME ZONE 'America/Los_Angeles', 'HH24:MI') AS start_time,
            to_char(offer.ends_at AT TIME ZONE 'America/Los_Angeles', 'HH24:MI') AS end_time,
            to_char(offer.expires_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS expires_at_text
       FROM rooms_waitlist_offers offer
       JOIN rooms_waitlist_entries entry ON entry.id = offer.entry_id
      WHERE offer.id = ? AND offer.state = 'pending'
      FOR UPDATE OF offer`,
    [offerId],
  );
  if (!locked) return null;
  const date = String(locked.booking_date_text);
  const start = String(locked.start_time);
  const end = String(locked.end_time);
  const resourceType = String(locked.resource_type) as RoomResourceType;
  await scheduleDayLock(tx, date);
  await advisoryLock(tx, `rooms-capacity:${date}:${resourceType}`);
  await tx.run(
    `UPDATE rooms_waitlist_offers
        SET state = ?, responded_at = ?::TIMESTAMPTZ
      WHERE id = ? AND state = 'pending'`,
    ["expired", now.toISOString(), offerId],
  );
  const startsAt = timestamp(locked.starts_at);
  const entryState = startsAt.getTime() <= now.getTime() ? "expired" : "waiting";
  await tx.run(
    `UPDATE rooms_waitlist_entries
        SET status = ?, resolved_at = CASE WHEN ? = 'expired' THEN CURRENT_TIMESTAMP ELSE NULL END
      WHERE id = ? AND status = 'offered'`,
    [entryState, entryState, String(locked.entry_id)],
  );
  await audit(tx, {
    actorUserId: String(locked.user_id),
    action: "waitlist_offer_expired",
    resourceType: "waitlist_offer",
    resourceId: offerId,
    after: { entryId: String(locked.entry_id), state: entryState },
  });
  return { date, start, end, resourceType, notificationIds: [] };
}

/** Expire due offers and advance each newly-open capacity in queue order. */
export async function processRoomWaitlist(
  db: PartnerSql = getPartnerDb(),
  options: { now?: Date; limit?: number } = {},
) {
  if (!isRoomsPriorityWorkflowEnabled()) return { expired: 0, offered: 0, notificationIds: [] as string[] };
  await ensureRoomsSchema(db);
  const now = options.now ?? new Date();
  const rows = await db.all<Row>(
    `SELECT id FROM rooms_waitlist_offers
      WHERE state = 'pending' AND (expires_at <= ?::TIMESTAMPTZ OR starts_at <= ?::TIMESTAMPTZ)
      ORDER BY expires_at, id LIMIT ?`,
    [now.toISOString(), now.toISOString(), Math.max(1, Math.min(options.limit ?? WAITLIST_LIMIT, 500))],
  );
  let expired = 0;
  let offered = 0;
  const notificationIds: string[] = [];
  for (const row of rows) {
    const opened = await db.transaction(async (tx) => {
      const release = await expireOneOffer(tx, row, now);
      if (!release) return null;
      expired += 1;
      const next = release.date && release.start && release.end
        ? await advanceRoomWaitlistForOpening(tx, {
            ...release,
            openingAt: now,
          })
        : null;
      return next;
    });
    if (opened) {
      offered += 1;
      notificationIds.push(...opened.notificationIds);
    }
  }

  // Releases that could not advance immediately (a restoration hold, another
  // pending offer, or a transient failure) stay here until the next sweep or a
  // member resolves the current offer. Each attempt is serialized with the same
  // day/capacity locks as booking and offer claims.
  const jobs = await db.all<Row>(
    `SELECT id, booking_date,
            to_char(booking_date, 'YYYY-MM-DD') AS booking_date_text,
            to_char(starts_at AT TIME ZONE 'America/Los_Angeles', 'HH24:MI') AS start_time,
            to_char(ends_at AT TIME ZONE 'America/Los_Angeles', 'HH24:MI') AS end_time,
            resource_type
       FROM rooms_waitlist_advancement_jobs
      WHERE state = 'pending'
      ORDER BY created_at, id
      LIMIT ?`,
    [Math.max(1, Math.min(options.limit ?? WAITLIST_LIMIT, 500))],
  );
  for (const job of jobs) {
    try {
      const opened = await db.transaction(async (tx) => {
        const lockedJob = await tx.get<Row>(
          `SELECT id FROM rooms_waitlist_advancement_jobs
            WHERE id = ? AND state = 'pending' FOR UPDATE`,
          [String(job.id)],
        );
        if (!lockedJob) return null;
        const next = await advanceRoomWaitlistForOpening(tx, {
          date: String(job.booking_date_text ?? job.booking_date),
          start: String(job.start_time),
          end: String(job.end_time),
          resourceType: String(job.resource_type) as RoomResourceType,
          openingAt: options.now ?? new Date(),
          jobId: String(job.id),
        });
        await tx.run(
          `UPDATE rooms_waitlist_advancement_jobs
              SET attempt_count = attempt_count + 1,
                  last_attempt_at = CURRENT_TIMESTAMP
            WHERE id = ? AND state = 'pending'`,
          [String(job.id)],
        );
        return next;
      });
      if (opened) {
        offered += 1;
        notificationIds.push(...opened.notificationIds);
      }
    } catch (error) {
      await recordRoomWaitlistJobFailure(db, String(job.id), error);
    }
  }
  await deliverRoomNotifications(db, notificationIds);
  return { expired, offered, notificationIds };
}

/** Withdraw an entry; if it held an offer, immediately advance the opening. */
export async function withdrawRoomWaitlist(
  actor: PartnerActor,
  entryIdValue: unknown,
  db: PartnerSql = getPartnerDb(),
) {
  requireWaitlistFeature();
  await ensureRoomsSchema(db);
  await requireRoomsApprovedMember(db, actor.user.id);
  const entryId = text(entryIdValue, "Waitlist entry", 80);
  const result = await db.transaction(async (tx) => {
    const entry = await tx.get<Row>(
      `SELECT entry.*,
              to_char(entry.booking_date, 'YYYY-MM-DD') AS booking_date_text,
              to_char(entry.starts_at AT TIME ZONE 'America/Los_Angeles', 'HH24:MI') AS start_time,
              to_char(entry.ends_at AT TIME ZONE 'America/Los_Angeles', 'HH24:MI') AS end_time
         FROM rooms_waitlist_entries entry WHERE entry.id = ? FOR UPDATE`,
      [entryId],
    );
    if (!entry) throw new RoomsDataError("not_found", "Waitlist entry not found.", 404);
    if (String(entry.user_id) !== actor.user.id) throw new RoomsDataError("forbidden", "That waitlist entry belongs to someone else.", 403);
    if (!["waiting", "offered"].includes(String(entry.status))) {
      return { status: String(entry.status) as RoomWaitlistEntryStatus, changed: false, notificationIds: [] as string[] };
    }
    const offer = await tx.get<Row>(
      `SELECT * FROM rooms_waitlist_offers WHERE entry_id = ? AND state = 'pending' FOR UPDATE`,
      [entryId],
    );
    if (offer) {
      await tx.run(
        `UPDATE rooms_waitlist_offers SET state = 'withdrawn', responded_at = CURRENT_TIMESTAMP WHERE id = ?`,
        [String(offer.id)],
      );
    }
    await tx.run(
      `UPDATE rooms_waitlist_entries
          SET status = 'withdrawn', resolved_at = CURRENT_TIMESTAMP
        WHERE id = ? AND status IN ('waiting', 'offered')`,
      [entryId],
    );
    await audit(tx, {
      actorUserId: actor.user.id,
      action: "waitlist_withdrawn",
      resourceType: "waitlist_entry",
      resourceId: entryId,
      after: { status: "withdrawn" },
    });
    const next = offer
      ? await advanceRoomWaitlistForOpening(tx, {
          date: String(entry.booking_date_text ?? entry.booking_date),
          start: String(entry.start_time),
          end: String(entry.end_time),
          resourceType: String(entry.resource_type) as RoomResourceType,
          openingAt: new Date(),
        })
      : null;
    return {
      status: "withdrawn" as const,
      changed: true,
      notificationIds: next?.notificationIds ?? [],
    };
  });
  await deliverRoomNotifications(db, result.notificationIds);
  try {
    await processRoomWaitlist(db, { limit: WAITLIST_LIMIT });
  } catch {
    // A pending advancement job preserves a later opening if this sweep fails.
  }
  return { status: result.status, changed: result.changed };
}

/** Decline an offer while remaining in the queue for a later opening. */
export async function passRoomWaitlistOffer(
  actor: PartnerActor,
  offerIdValue: unknown,
  db: PartnerSql = getPartnerDb(),
) {
  requireWaitlistFeature();
  await ensureRoomsSchema(db);
  await requireRoomsApprovedMember(db, actor.user.id);
  const offerId = text(offerIdValue, "Waitlist offer", 80);
  const result = await db.transaction(async (tx) => {
    const offer = await tx.get<Row>(
      `SELECT offer.*, entry.user_id, entry.status AS entry_status,
              entry.booking_date AS entry_booking_date,
              to_char(offer.booking_date, 'YYYY-MM-DD') AS booking_date_text,
              to_char(offer.starts_at AT TIME ZONE 'America/Los_Angeles', 'HH24:MI') AS start_time,
              to_char(offer.ends_at AT TIME ZONE 'America/Los_Angeles', 'HH24:MI') AS end_time
         FROM rooms_waitlist_offers offer
         JOIN rooms_waitlist_entries entry ON entry.id = offer.entry_id
        WHERE offer.id = ? FOR UPDATE OF offer`,
      [offerId],
    );
    if (!offer) throw new RoomsDataError("not_found", "Waitlist offer not found.", 404);
    if (String(offer.user_id) !== actor.user.id) throw new RoomsDataError("forbidden", "That waitlist offer belongs to someone else.", 403);
    if (String(offer.state) !== "pending") throw new RoomsDataError("already_resolved", "That waitlist offer is closed.", 409);
    const entry = await tx.get<Row>(
      `SELECT * FROM rooms_waitlist_entries WHERE id = ? FOR UPDATE`,
      [String(offer.entry_id)],
    );
    if (!entry || String(entry.status) !== "offered") throw new RoomsDataError("already_resolved", "That waitlist offer is closed.", 409);
    await tx.run(
      `UPDATE rooms_waitlist_offers SET state = 'passed', responded_at = CURRENT_TIMESTAMP WHERE id = ?`,
      [offerId],
    );
    await tx.run(
      `UPDATE rooms_waitlist_entries SET status = 'waiting' WHERE id = ? AND status = 'offered'`,
      [String(entry.id)],
    );
    await audit(tx, {
      actorUserId: actor.user.id,
      action: "waitlist_offer_passed",
      resourceType: "waitlist_offer",
      resourceId: offerId,
      after: { entryId: String(entry.id), status: "waiting" },
    });
    const next = await advanceRoomWaitlistForOpening(tx, {
      date: String(offer.booking_date_text),
      start: String(offer.start_time),
      end: String(offer.end_time),
      resourceType: String(offer.resource_type) as RoomResourceType,
      openingAt: timestamp(offer.offered_at),
    });
    return { notificationIds: next?.notificationIds ?? [], status: "waiting" as const };
  });
  await deliverRoomNotifications(db, result.notificationIds);
  try {
    await processRoomWaitlist(db, { limit: WAITLIST_LIMIT });
  } catch {
    // The current pass is committed; another pending opening remains durable.
  }
  return { status: result.status };
}

/** Claim the directed offer. The offer row and capacity are locked together. */
export async function claimRoomWaitlistOffer(
  actor: PartnerActor,
  offerIdValue: unknown,
  db: PartnerSql = getPartnerDb(),
) {
  requireWaitlistFeature();
  await ensureRoomsSchema(db);
  await requireRoomsApprovedMember(db, actor.user.id);
  const offerId = text(offerIdValue, "Waitlist offer", 80);
  const result = await db.transaction(async (tx) => {
    await advisoryLock(tx, `rooms-waitlist-offer:${offerId}`);
    const offer = await tx.get<Row>(
      `SELECT offer.*, entry.user_id, entry.purpose, entry.purpose_details,
              entry.preferred_unit_id, entry.status AS entry_status,
              to_char(offer.booking_date, 'YYYY-MM-DD') AS booking_date_text,
              to_char(offer.starts_at AT TIME ZONE 'America/Los_Angeles', 'HH24:MI') AS start_time,
              to_char(offer.ends_at AT TIME ZONE 'America/Los_Angeles', 'HH24:MI') AS end_time
         FROM rooms_waitlist_offers offer
         JOIN rooms_waitlist_entries entry ON entry.id = offer.entry_id
        WHERE offer.id = ? FOR UPDATE OF offer`,
      [offerId],
    );
    if (!offer) throw new RoomsDataError("not_found", "Waitlist offer not found.", 404);
    if (String(offer.user_id) !== actor.user.id) throw new RoomsDataError("forbidden", "That waitlist offer belongs to someone else.", 403);
    if (String(offer.state) !== "pending" || String(offer.entry_status) !== "offered") {
      throw new RoomsDataError("already_resolved", "That waitlist offer is closed.", 409);
    }
    const now = new Date();
    const startsAt = timestamp(offer.starts_at);
    if (timestamp(offer.expires_at).getTime() <= now.getTime() || startsAt.getTime() <= now.getTime()) {
      const entryState = startsAt.getTime() <= now.getTime() ? "expired" : "waiting";
      await tx.run(
        `UPDATE rooms_waitlist_offers SET state = 'expired', responded_at = CURRENT_TIMESTAMP WHERE id = ? AND state = 'pending'`,
        [offerId],
      );
      await tx.run(
        `UPDATE rooms_waitlist_entries
            SET status = ?, resolved_at = CASE WHEN ? = 'expired' THEN CURRENT_TIMESTAMP ELSE NULL END
          WHERE id = ? AND status = 'offered'`,
        [entryState, entryState, String(offer.entry_id)],
      );
      const next = await advanceRoomWaitlistForOpening(tx, {
        date: String(offer.booking_date_text),
        start: String(offer.start_time),
        end: String(offer.end_time),
        resourceType: String(offer.resource_type) as RoomResourceType,
        openingAt: now,
      });
      return { expired: true as const, notificationIds: next?.notificationIds ?? [] };
    }
    const date = String(offer.booking_date_text);
    const start = String(offer.start_time);
    const end = String(offer.end_time);
    await scheduleDayLock(tx, date);
    await advisoryLock(tx, `rooms-capacity:${date}:${String(offer.resource_type)}`);
    await ensureScheduleIsOpen(tx, date, start, end);
    const assignment = await assignUnit(
      tx,
      String(offer.resource_type) as RoomResourceType,
      date,
      start,
      end,
      String(offer.offered_unit_id),
      null,
      { waitlistOfferBeneficiaryUserId: actor.user.id },
    );
    if (!assignment.unitId) {
      await tx.run(
        `UPDATE rooms_waitlist_offers SET state = 'expired', responded_at = CURRENT_TIMESTAMP WHERE id = ? AND state = 'pending'`,
        [offerId],
      );
      await tx.run(
        `UPDATE rooms_waitlist_entries SET status = 'expired', resolved_at = CURRENT_TIMESTAMP WHERE id = ? AND status = 'offered'`,
        [String(offer.entry_id)],
      );
      return { expired: true as const, notificationIds: [] as string[] };
    }
    const reservationId = newId("rrsv");
    await insertReservation(tx, {
      id: reservationId,
      ownerUserId: actor.user.id,
      displayName: actor.user.displayName,
      date,
      start,
      end,
      resourceTypes: [String(offer.resource_type) as RoomResourceType],
      preferredUnitId: String(offer.offered_unit_id),
      purpose: String(offer.purpose) as Exclude<RoomPurpose, "blocked">,
      purposeDetails: offer.purpose_details ? String(offer.purpose_details) : null,
      source: "member",
      actorUserId: actor.user.id,
      allocationIds: [{ type: String(offer.resource_type) as RoomResourceType, unitId: assignment.unitId }],
    });
    await tx.run(
      `UPDATE rooms_waitlist_offers
          SET state = 'claimed', claimed_reservation_id = ?, responded_at = CURRENT_TIMESTAMP
        WHERE id = ? AND state = 'pending'`,
      [reservationId, offerId],
    );
    await tx.run(
      `UPDATE rooms_waitlist_entries
          SET status = 'claimed', claimed_reservation_id = ?, resolved_at = CURRENT_TIMESTAMP
        WHERE id = ? AND status = 'offered'`,
      [reservationId, String(offer.entry_id)],
    );
    await audit(tx, {
      actorUserId: actor.user.id,
      action: "waitlist_offer_claimed",
      resourceType: "waitlist_offer",
      resourceId: offerId,
      after: { entryId: String(offer.entry_id), reservationId },
    });
    const notificationId = await recordRoomNotification(tx, {
      userId: actor.user.id,
      kind: "waitlist_claimed",
      reservationId,
      waitlistEntryId: String(offer.entry_id),
      waitlistOfferId: offerId,
      body: { date, start, end, resourceType: String(offer.resource_type) },
    });
    return { expired: false as const, reservationId, unitId: assignment.unitId, notificationIds: [notificationId] };
  });
  await deliverRoomNotifications(db, result.notificationIds);
  try {
    await processRoomWaitlist(db, { limit: WAITLIST_LIMIT });
  } catch {
    // The expired offer is committed; the durable job carries any next opening.
  }
  if (result.expired) throw new RoomsDataError("waitlist_offer_expired", "That waitlist offer has expired.", 409);
  return {
    reservationId: result.reservationId,
    unitId: result.unitId,
  };
}

/**
 * Called after a cancellation or early ending commits. Restoration holds are
 * checked by the advancement helper, so an owed displaced-member slot always
 * wins over an ordinary waitlist offer.
 */
export async function advanceRoomWaitlistForReleasedWindow(
  db: PartnerSql,
  input: RoomWaitlistRelease,
): Promise<void> {
  if (!isRoomsPriorityWorkflowEnabled()) return;
  await db.transaction((tx) => queueRoomWaitlistAdvancement(tx, input));
  try {
    await processRoomWaitlist(db, { limit: WAITLIST_LIMIT });
  } catch {
    // The queue row is the durable retry evidence; callers must not fail after
    // their booking/cancellation transaction has committed.
  }
}
