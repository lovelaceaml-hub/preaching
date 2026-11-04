import { isPreachingDay, isValidDate } from "@/lib/dates";
import { newId } from "../crypto";
import { getPartnerDb, type PartnerSql } from "../db";
import { canPublishAgeGroup } from "../capabilities";
import { normalizeLoginName } from "../titles";
import { isCompanionPilotAgeGroup, requireCompanionPilotAgeGroup } from "../companion-access";
import { isCompanionScheduleDate, isCompanionTimeRange } from "../schedule-policy";
import {
  CONFIRMATION_STATUSES,
  PartnerError,
  type AssignmentInput,
  type ConfirmationStatus,
  type PartnerActor,
} from "../types";
import {
  type Row,
  now,
  truthy,
  requiredId,
  audit,
  lockUsersAuthority,
  lockPlanningWeek,
  requireAgeGroup,
  canSchedule,
  requireSchedule,
  mondayOf,
  queueReminderJob,
  readInOrder,
} from "./shared";

function requirePublish(actor: PartnerActor, ageGroupId: string): void {
  if (!canPublishAgeGroup(actor.capabilities, ageGroupId)) {
    throw new PartnerError("not_found", "Resource not found.", 404);
  }
}

function losAngelesLocalToUtc(date: string, hour: number, minute = 0): string {
  const guess = Date.UTC(
    Number(date.slice(0, 4)),
    Number(date.slice(5, 7)) - 1,
    Number(date.slice(8, 10)),
    hour,
    minute,
  );
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/Los_Angeles",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(new Date(guess));
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  const represented = Date.UTC(
    Number(values.year),
    Number(values.month) - 1,
    Number(values.day),
    Number(values.hour),
    Number(values.minute),
  );
  return new Date(guess - (represented - guess)).toISOString();
}

function assertAssignmentTime(
  date: string,
  startTime: string,
  endTime: string,
  weekStart: string,
  ageGroupId: string,
) {
  if (isCompanionPilotAgeGroup(ageGroupId)) {
    if (!isCompanionScheduleDate(date) || mondayOf(date) !== weekStart) {
      throw new PartnerError("invalid_date", "Assignment date must be inside this Monday–Sunday planning week.");
    }
    if (!isCompanionTimeRange(startTime, endTime)) {
      throw new PartnerError(
        "invalid_time",
        "Assignment time must use 30-minute boundaries between 6:00 AM and 10:00 PM.",
      );
    }
    return;
  }
  if (!isValidDate(date) || !isPreachingDay(date) || mondayOf(date) !== weekStart) {
    throw new PartnerError(
      "invalid_date",
      "Assignment date must be Monday–Thursday in this planning week.",
    );
  }
  const timePattern = /^([01]\d|2[0-3]):[0-5]\d$/;
  if (
    !timePattern.test(startTime) ||
    !timePattern.test(endTime) ||
    startTime < "16:00" ||
    endTime > "20:00" ||
    startTime >= endTime
  ) {
    throw new PartnerError(
      "invalid_time",
      "Assignment time must be a valid range between 4:00 PM and 8:00 PM.",
    );
  }
  const minutes = (value: string) =>
    Number(value.slice(0, 2)) * 60 + Number(value.slice(3));
  if (minutes(startTime) % 30 !== 0 || minutes(endTime) % 30 !== 0) {
    throw new PartnerError(
      "invalid_time",
      "Assignment times must use 30-minute boundaries.",
    );
  }
}

function slotsForRange(startTime: string, endTime: string): string[] {
  const values: string[] = [];
  let cursor = Number(startTime.slice(0, 2)) * 60 + Number(startTime.slice(3));
  const end = Number(endTime.slice(0, 2)) * 60 + Number(endTime.slice(3));
  while (cursor < end) {
    values.push(`${String(Math.floor(cursor / 60)).padStart(2, "0")}:${String(cursor % 60).padStart(2, "0")}`);
    cursor += 30;
  }
  return values;
}

async function validateAssignment(
  db: PartnerSql,
  actor: PartnerActor,
  input: AssignmentInput,
  excludeAssignmentId?: string,
  options: { memberOriginated?: boolean; manualPartnerId?: string | null } = {},
) {
  const week = await db.get<Row>("SELECT * FROM partner_planning_weeks WHERE id = ?", [input.planningWeekId]);
  if (!week) throw new PartnerError("not_found", "Resource not found.", 404);
  const ageGroupId = String(week.age_group_id);
  if (options.memberOriginated) requireAgeGroup(actor, ageGroupId);
  else requireSchedule(actor, ageGroupId);
  if (week.state === "closed") throw new PartnerError("week_closed", "This planning week is closed.", 409);
  assertAssignmentTime(
    input.date,
    input.startTime,
    input.endTime,
    String(week.week_start),
    ageGroupId,
  );
  const memberIds = [...new Set(input.memberIds)];
  if (options.memberOriginated) {
    if (!memberIds.includes(actor.user.id)) {
      throw new PartnerError("member_required", "Your self-scheduled assignment must include you.", 403);
    }
    if (memberIds.length < 1 || memberIds.length > 2) {
      throw new PartnerError("invalid_team", "Choose yourself and, optionally, one preaching partner.");
    }
    if (input.locationId === null) {
      throw new PartnerError("location_required", "Choose your current or requested preaching location.");
    }
  } else if (memberIds.length < 2) {
    throw new PartnerError("needs_partner", "An assignment needs at least two people.");
  }
  if (memberIds.length > 2 && !input.exceptionReason?.trim()) {
    throw new PartnerError("exception_reason_required", "A group of three or more needs a recorded reason.");
  }
  if (input.locationId !== null) {
    const location = await db.get<Row>("SELECT id FROM locations WHERE id = ? AND active = TRUE", [input.locationId]);
    if (!location) throw new PartnerError("invalid_location", "Choose an active preaching location.");
  }
  const memberships: Row[] = [];
  const crossAgeMemberIds = new Set<string>();
  for (const userId of memberIds) {
    const allowCrossAge = options.memberOriginated && options.manualPartnerId === userId;
    const membership = await db.get<Row>(
      `SELECT m.* FROM partner_memberships m JOIN partner_profiles p ON p.id = m.user_id
       WHERE m.user_id = ?${allowCrossAge ? "" : " AND m.age_group_id = ?"}
         AND m.active = 1 AND p.active = 1`,
      allowCrossAge ? [userId] : [userId, ageGroupId],
    );
    if (!membership) throw new PartnerError("member_out_of_scope", "Every assigned member must be active in the same age group.", 409);
    if (String(membership.age_group_id) !== ageGroupId) crossAgeMemberIds.add(userId);
    memberships.push(membership);
  }
  const placeholders = memberIds.map(() => "?").join(",");
  const overlap = await db.get<Row>(
    `SELECT a.id FROM partner_assignments a
     JOIN partner_assignment_members am ON am.assignment_id = a.id AND am.active = 1
     WHERE am.user_id IN (${placeholders}) AND a.date = ? AND a.status <> 'cancelled'
       AND a.start_time < ? AND a.end_time > ?${excludeAssignmentId ? " AND a.id <> ?" : ""}
     LIMIT 1`,
    [...memberIds, input.date, input.endTime, input.startTime, ...(excludeAssignmentId ? [excludeAssignmentId] : [])]
  );
  if (overlap) throw new PartnerError("assignment_conflict", "A selected member is already assigned during this time.", 409);
  const slots = slotsForRange(input.startTime, input.endTime);
  const warnings: Array<{ memberId: string; code: string }> = [];
  const weekStart = mondayOf(input.date);
  const weekday = Math.floor(
    (Date.parse(`${input.date}T12:00:00Z`) - Date.parse(`${weekStart}T12:00:00Z`)) /
      86_400_000,
  ) + 1;
  for (const userId of memberIds) {
    const rows = await db.all<Row>(
      `SELECT slot, status FROM partner_availability
        WHERE user_id = ? AND date = ?
          AND slot IN (${slots.map(() => "?").join(",")})`,
      [userId, input.date, ...slots],
    );
    const [templateRows, preference, confirmation] =
      db.dialect === "postgres"
        ? await readInOrder(
          () => db.all<Row>(
            `SELECT slot::TEXT, status FROM partner_availability_templates
              WHERE user_id = ? AND age_group_id = ? AND weekday = ?
                AND slot IN (${slots.map(() => "?::TIME").join(",")})`,
            [userId, ageGroupId, weekday, ...slots],
          ),
          () => db.get<Row>(
            `SELECT requires_weekly_confirmation
               FROM partner_availability_preferences
              WHERE user_id = ?`,
            [userId],
          ),
          () => db.get<Row>(
            `SELECT user_id FROM partner_availability_template_confirmations
              WHERE user_id = ? AND age_group_id = ? AND week_start = ?::DATE`,
            [userId, ageGroupId, weekStart],
          ),
        )
        : [[], undefined, undefined] as [Row[], Row | undefined, Row | undefined];
    const statuses = new Map(rows.map((row) => [String(row.slot), String(row.status)]));
    if (!truthy(preference?.requires_weekly_confirmation) || confirmation) {
      for (const row of templateRows) {
        const slot = String(row.slot).slice(0, 5);
        if (!statuses.has(slot)) statuses.set(slot, String(row.status));
      }
    }
    if (slots.some((slot) => statuses.get(slot) === "unavailable")) {
      throw new PartnerError("member_unavailable", "A selected member marked this time unavailable.", 409);
    }
    if (
      options.memberOriginated &&
      !crossAgeMemberIds.has(userId) &&
      slots.some((slot) => statuses.get(slot) !== "available")
    ) {
      throw new PartnerError(
        "availability_not_confirmed",
        "Everyone selected must have confirmed Available for the full time.",
        409,
      );
    }
    if (slots.some((slot) => statuses.get(slot) === "unsure")) warnings.push({ memberId: userId, code: "unsure_availability" });
    if (slots.some((slot) => !statuses.has(slot) || statuses.get(slot) === "unknown")) {
      warnings.push({ memberId: userId, code: "unknown_availability" });
    }
  }
  if (new Set(memberships.map((membership) => membership.group_id)).size > 1) {
    warnings.push({ memberId: "", code: "cross_group_pair" });
  }
  if (crossAgeMemberIds.size > 0) {
    warnings.push({ memberId: "", code: "manual_cross_age_partner" });
  }
  return { week, ageGroupId, memberIds, memberships, warnings };
}

async function queuePartnerNotification(
  db: PartnerSql,
  input: {
    recipientUserId: string;
    notificationType:
      | "member_assignment_created"
      | "member_assignment_changed"
      | "member_assignment_cancelled"
      | "partner_invited"
      | "partner_joined"
      | "leader_reviewed";
    resourceType: "assignment" | "partner_invite" | "join_application";
    resourceId: string;
    dedupeKey: string;
  },
) {
  await db.run(
    `INSERT INTO partner_notifications
      (id, recipient_user_id, notification_type, resource_type, resource_id,
       dedupe_key, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(recipient_user_id, dedupe_key) DO NOTHING`,
    [
      newId("ntf"),
      input.recipientUserId,
      input.notificationType,
      input.resourceType,
      input.resourceId,
      input.dedupeKey,
      now(),
    ],
  );
}

async function ensurePlanningWeek(
  db: PartnerSql,
  ageGroupId: string,
  weekStart: string,
  actorUserId: string,
) {
  let week = await db.get<Row>(
    "SELECT * FROM partner_planning_weeks WHERE age_group_id = ? AND week_start = ?",
    [ageGroupId, weekStart],
  );
  if (week) return week;
  const createdAt = now();
  const id = newId("wek");
  await db.run(
    `INSERT INTO partner_planning_weeks
      (id, age_group_id, week_start, state, revision, created_at, updated_at)
     VALUES (?, ?, ?, 'open', 1, ?, ?)
     ON CONFLICT(age_group_id, week_start) DO NOTHING`,
    [id, ageGroupId, weekStart, createdAt, createdAt],
  );
  week = await db.get<Row>(
    "SELECT * FROM partner_planning_weeks WHERE age_group_id = ? AND week_start = ?",
    [ageGroupId, weekStart],
  );
  if (!week) {
    throw new PartnerError("create_failed", "Could not open the scheduling week.", 500);
  }
  if (String(week.id) === id) {
    await audit(db, actorUserId, ageGroupId, "planning_week.create", "planning_week", id);
  }
  return week;
}

async function assignmentLeaderIds(
  db: PartnerSql,
  membership: Row,
): Promise<string[]> {
  const rows = await db.all<Row>(
    `SELECT DISTINCT user_id
       FROM partner_leader_appointments
      WHERE ended_at IS NULL
        AND age_group_id = ?
        AND (
          (role = 'group_leader' AND group_id = ?)
          OR
          (role = 'unit_leader' AND unit_id = ?)
        )`,
    [membership.age_group_id, membership.group_id, membership.unit_id],
  );
  return rows.map((row) => String(row.user_id));
}

export async function createSelfAssignment(actor: PartnerActor, raw: Row) {
  const ageGroupId = requiredId(raw.ageGroupId, "age group");
  requireCompanionPilotAgeGroup(ageGroupId);
  const db = getPartnerDb();
  const membership = await db.get<Row>(
    `SELECT * FROM partner_memberships
      WHERE user_id = ? AND age_group_id = ? AND active = 1`,
    [actor.user.id, ageGroupId],
  );
  if (!membership) throw new PartnerError("not_found", "Resource not found.", 404);
  const date = String(raw.date ?? "");
  if (!isCompanionScheduleDate(date)) {
    throw new PartnerError("invalid_date", "Choose a valid preaching date.");
  }
  const partnerId =
    typeof raw.partnerId === "string" && raw.partnerId.trim()
      ? raw.partnerId.trim()
      : null;
  const partnerUsername =
    typeof raw.partnerUsername === "string" ? raw.partnerUsername.trim() : "";
  if (partnerId && partnerUsername) {
    throw new PartnerError("invalid_partner", "Choose an age-group partner or enter one outside username, not both.");
  }
  let manualPartnerId: string | null = null;
  if (partnerUsername) {
    if (!/^[A-Za-z0-9._-]{3,30}$/.test(partnerUsername)) {
      throw new PartnerError("invalid_partner", "Enter the member’s exact username.");
    }
    const profile = await db.get<Row>(
      `SELECT id FROM partner_profiles
        WHERE username_normalized = ? AND active = 1`,
      [normalizeLoginName(partnerUsername)],
    );
    if (!profile || String(profile.id) === actor.user.id) {
      throw new PartnerError("partner_not_found", "No other active member matched that exact username.", 404);
    }
    manualPartnerId = String(profile.id);
  }
  const selectedPartnerId = partnerId ?? manualPartnerId;
  const input: AssignmentInput = {
    planningWeekId: "",
    date,
    startTime: String(raw.startTime ?? ""),
    endTime: String(raw.endTime ?? ""),
    locationId:
      raw.locationId === null || raw.locationId === undefined
        ? null
        : Number(raw.locationId),
    memberIds: [actor.user.id, ...(selectedPartnerId ? [selectedPartnerId] : [])],
    exceptionReason: null,
  };
  return db.transaction(async (tx) => {
    const week = await ensurePlanningWeek(tx, ageGroupId, mondayOf(date), actor.user.id);
    input.planningWeekId = String(week.id);
    await lockPlanningWeek(tx, input.planningWeekId);
    await lockUsersAuthority(tx, input.memberIds);
    const checked = await validateAssignment(
      tx,
      actor,
      input,
      undefined,
      { memberOriginated: true, manualPartnerId },
    );
    const assignmentId = newId("asn");
    const createdAt = now();
    await tx.run(
      `INSERT INTO partner_assignments
        (id, planning_week_id, age_group_id, date, start_time, end_time, location_id,
         status, origin, leader_review_status, exception_reason, version,
         created_by_user_id, published_at, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'published', 'member', 'pending', NULL, 1, ?, ?, ?, ?)`,
      [
        assignmentId,
        input.planningWeekId,
        ageGroupId,
        input.date,
        input.startTime,
        input.endTime,
        input.locationId,
        actor.user.id,
        createdAt,
        createdAt,
        createdAt,
      ],
    );
    for (let index = 0; index < checked.memberships.length; index += 1) {
      const seatMembership = checked.memberships[index];
      await tx.run(
        `INSERT INTO partner_assignment_members
          (id, assignment_id, user_id, seat_number, group_id_snapshot,
           unit_id_snapshot, active, confirmation_status, confirmation_version,
           created_at)
         VALUES (?, ?, ?, ?, ?, ?, 1, 'awaiting', 1, ?)`,
        [
          newId("set"),
          assignmentId,
          seatMembership.user_id,
          index + 1,
          seatMembership.group_id,
          seatMembership.unit_id,
          createdAt,
        ],
      );
    }
    await tx.run(
      "UPDATE partner_planning_weeks SET revision = revision + 1, updated_at = ? WHERE id = ?",
      [createdAt, input.planningWeekId],
    );
    const leaderIds = await assignmentLeaderIds(tx, membership);
    for (const leaderId of leaderIds) {
      await queuePartnerNotification(tx, {
        recipientUserId: leaderId,
        notificationType: "member_assignment_created",
        resourceType: "assignment",
        resourceId: assignmentId,
        dedupeKey: `member-assignment-created:${assignmentId}:1`,
      });
    }
    if (selectedPartnerId) {
      await queuePartnerNotification(tx, {
        recipientUserId: selectedPartnerId,
        notificationType: "partner_invited",
        resourceType: "assignment",
        resourceId: assignmentId,
        dedupeKey: `partner-invited:${assignmentId}:${selectedPartnerId}:1`,
      });
    }
    await audit(
      tx,
      actor.user.id,
      ageGroupId,
      "assignment.self_create",
      "assignment",
      assignmentId,
      null,
      {
        date: input.date,
        startTime: input.startTime,
        endTime: input.endTime,
        locationId: input.locationId,
        memberIds: checked.memberIds,
        leaderReviewStatus: "pending",
      },
    );
    return {
      assignment: {
        id: assignmentId,
        status: "published",
        origin: "member",
        leaderReviewStatus: "pending",
        version: 1,
        ...input,
      },
      planningWeekRevision: Number(week.revision) + 1,
      notifiedLeaderCount: leaderIds.length,
    };
  });
}

export async function reviewSelfAssignment(
  actor: PartnerActor,
  assignmentIdValue: unknown,
  raw: Row,
) {
  const assignmentId = requiredId(assignmentIdValue, "assignment");
  const status = String(raw.status ?? "");
  if (status !== "confirmed" && status !== "changes_requested") {
    throw new PartnerError("invalid_review", "Choose Confirm schedule or Request changes.");
  }
  const version = Number(raw.version);
  if (!Number.isInteger(version) || version < 1) {
    throw new PartnerError("invalid_version", "Current assignment version is required.");
  }
  const db = getPartnerDb();
  return db.transaction(async (tx) => {
    const assignment = await tx.get<Row>(
      "SELECT * FROM partner_assignments WHERE id = ?",
      [assignmentId],
    );
    if (!assignment || assignment.origin !== "member") {
      throw new PartnerError("not_found", "Resource not found.", 404);
    }
    const ageGroupId = String(assignment.age_group_id);
    requireCompanionPilotAgeGroup(ageGroupId);
    requireSchedule(actor, ageGroupId);
    if (Number(assignment.version) !== version) {
      throw new PartnerError(
        "stale_version",
        "This assignment changed. Review it and try again.",
        409,
      );
    }
    if (assignment.status === "cancelled") {
      throw new PartnerError("assignment_cancelled", "This assignment was cancelled.", 409);
    }
    const reviewedAt = now();
    const changed = await tx.run(
      `UPDATE partner_assignments
          SET leader_review_status = ?, leader_reviewed_at = ?,
              leader_reviewed_by_user_id = ?, version = version + 1,
              updated_at = ?
        WHERE id = ? AND version = ?`,
      [status, reviewedAt, actor.user.id, reviewedAt, assignmentId, version],
    );
    if (changed.changes !== 1) {
      throw new PartnerError(
        "stale_version",
        "This assignment changed. Review it and try again.",
        409,
      );
    }
    const seats = await tx.all<Row>(
      "SELECT user_id FROM partner_assignment_members WHERE assignment_id = ? AND active = 1",
      [assignmentId],
    );
    for (const seat of seats) {
      await queuePartnerNotification(tx, {
        recipientUserId: String(seat.user_id),
        notificationType: "leader_reviewed",
        resourceType: "assignment",
        resourceId: assignmentId,
        dedupeKey: `leader-reviewed:${assignmentId}:${version + 1}:${status}`,
      });
    }
    await audit(
      tx,
      actor.user.id,
      ageGroupId,
      "assignment.leader_review",
      "assignment",
      assignmentId,
      { status: assignment.leader_review_status, version },
      { status, version: version + 1 },
    );
    return { assignmentId, status, version: version + 1 };
  });
}

export async function cancelAssignment(
  actor: PartnerActor,
  assignmentIdValue: unknown,
  raw: Row,
) {
  const assignmentId = requiredId(assignmentIdValue, "assignment");
  const version = Number(raw.version);
  if (!Number.isInteger(version) || version < 1) {
    throw new PartnerError("invalid_version", "Current assignment version is required.");
  }
  const db = getPartnerDb();
  return db.transaction(async (tx) => {
    const assignment = await tx.get<Row>(
      "SELECT * FROM partner_assignments WHERE id = ?",
      [assignmentId],
    );
    if (!assignment) throw new PartnerError("not_found", "Resource not found.", 404);
    const ageGroupId = String(assignment.age_group_id);
    const leader = canSchedule(actor, ageGroupId);
    const memberOwner =
      assignment.origin === "member" &&
      String(assignment.created_by_user_id) === actor.user.id;
    if (!leader && !memberOwner) {
      throw new PartnerError("not_found", "Resource not found.", 404);
    }
    if (Number(assignment.version) !== version) {
      throw new PartnerError(
        "stale_version",
        "This assignment changed. Review it and try again.",
        409,
      );
    }
    if (assignment.status === "cancelled") {
      return { assignmentId, status: "cancelled", version, idempotent: true };
    }
    const cancelledAt = now();
    const changed = await tx.run(
      `UPDATE partner_assignments
          SET status = 'cancelled', leader_review_status = 'cancelled',
              cancelled_at = ?, version = version + 1, updated_at = ?
        WHERE id = ? AND version = ?`,
      [cancelledAt, cancelledAt, assignmentId, version],
    );
    if (changed.changes !== 1) {
      throw new PartnerError(
        "stale_version",
        "This assignment changed. Review it and try again.",
        409,
      );
    }
    const seats = await tx.all<Row>(
      "SELECT user_id FROM partner_assignment_members WHERE assignment_id = ? AND active = 1",
      [assignmentId],
    );
    for (const seat of seats) {
      if (String(seat.user_id) === actor.user.id) continue;
      await queuePartnerNotification(tx, {
        recipientUserId: String(seat.user_id),
        notificationType: "member_assignment_cancelled",
        resourceType: "assignment",
        resourceId: assignmentId,
        dedupeKey: `member-assignment-cancelled:${assignmentId}:${version + 1}`,
      });
    }
    const ownerMembership = await tx.get<Row>(
      "SELECT * FROM partner_memberships WHERE user_id = ? AND active = 1",
      [assignment.created_by_user_id],
    );
    if (ownerMembership) {
      for (const leaderId of await assignmentLeaderIds(tx, ownerMembership)) {
        if (leaderId === actor.user.id) continue;
        await queuePartnerNotification(tx, {
          recipientUserId: leaderId,
          notificationType: "member_assignment_cancelled",
          resourceType: "assignment",
          resourceId: assignmentId,
          dedupeKey: `member-assignment-cancelled:${assignmentId}:${version + 1}`,
        });
      }
    }
    await audit(
      tx,
      actor.user.id,
      ageGroupId,
      "assignment.cancel",
      "assignment",
      assignmentId,
      { status: assignment.status, version },
      { status: "cancelled", version: version + 1 },
    );
    return {
      assignmentId,
      status: "cancelled",
      version: version + 1,
      idempotent: false,
    };
  });
}

export async function createAssignment(actor: PartnerActor, raw: Row) {
  const input: AssignmentInput = {
    planningWeekId: requiredId(raw.planningWeekId, "planning week"),
    date: String(raw.date ?? ""),
    startTime: String(raw.startTime ?? ""),
    endTime: String(raw.endTime ?? ""),
    locationId: raw.locationId === null || raw.locationId === undefined ? null : Number(raw.locationId),
    memberIds: Array.isArray(raw.memberIds) ? raw.memberIds.map(String) : [],
    exceptionReason: typeof raw.exceptionReason === "string" ? raw.exceptionReason.trim().slice(0, 500) : null,
  };
  const db = getPartnerDb();
  return db.transaction(async (tx) => {
    await lockPlanningWeek(tx, input.planningWeekId);
    await lockUsersAuthority(tx, input.memberIds);
    const checked = await validateAssignment(tx, actor, input);
    const id = newId("asn");
    const createdAt = now();
    await tx.run(
      `INSERT INTO partner_assignments
        (id, planning_week_id, age_group_id, date, start_time, end_time, location_id, status,
         exception_reason, version, created_by_user_id, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'draft', ?, 1, ?, ?, ?)`,
      [
        id,
        input.planningWeekId,
        checked.ageGroupId,
        input.date,
        input.startTime,
        input.endTime,
        input.locationId,
        input.exceptionReason,
        actor.user.id,
        createdAt,
        createdAt,
      ]
    );
    for (let index = 0; index < checked.memberships.length; index += 1) {
      const membership = checked.memberships[index];
      await tx.run(
        `INSERT INTO partner_assignment_members
          (id, assignment_id, user_id, seat_number, group_id_snapshot, unit_id_snapshot, active, created_at)
         VALUES (?, ?, ?, ?, ?, ?, 1, ?)`,
        [newId("set"), id, membership.user_id, index + 1, membership.group_id, membership.unit_id, createdAt]
      );
    }
    await tx.run(
      "UPDATE partner_planning_weeks SET revision = revision + 1, updated_at = ? WHERE id = ?",
      [createdAt, input.planningWeekId]
    );
    await audit(tx, actor.user.id, checked.ageGroupId, "assignment.create", "assignment", id, null, {
      date: input.date,
      startTime: input.startTime,
      endTime: input.endTime,
      locationId: input.locationId,
      memberIds: checked.memberIds,
    });
    return {
      assignment: { id, status: "draft", version: 1, ...input, memberIds: checked.memberIds },
      planningWeekRevision: Number(checked.week.revision) + 1,
      warnings: checked.warnings,
    };
  });
}

export async function updateAssignment(actor: PartnerActor, assignmentIdValue: unknown, raw: Row) {
  const assignmentId = requiredId(assignmentIdValue, "assignment");
  const version = Number(raw.version);
  if (!Number.isInteger(version) || version < 1) throw new PartnerError("invalid_version", "Current assignment version is required.");
  const db = getPartnerDb();
  return db.transaction(async (tx) => {
    const current = await tx.get<Row>("SELECT * FROM partner_assignments WHERE id = ?", [assignmentId]);
    if (!current) throw new PartnerError("not_found", "Resource not found.", 404);
    requireSchedule(actor, String(current.age_group_id));
    if (Number(current.version) !== version) throw new PartnerError("stale_version", "This assignment changed. Review it and try again.", 409);
    const activeSeats = await tx.all<Row>(
      "SELECT user_id FROM partner_assignment_members WHERE assignment_id = ? AND active = 1 ORDER BY seat_number",
      [assignmentId]
    );
    const input: AssignmentInput = {
      planningWeekId: String(current.planning_week_id),
      date: raw.date === undefined ? String(current.date) : String(raw.date),
      startTime: raw.startTime === undefined ? String(current.start_time) : String(raw.startTime),
      endTime: raw.endTime === undefined ? String(current.end_time) : String(raw.endTime),
      locationId: raw.locationId === undefined ? (current.location_id === null ? null : Number(current.location_id)) : raw.locationId === null ? null : Number(raw.locationId),
      memberIds: Array.isArray(raw.memberIds) ? raw.memberIds.map(String) : activeSeats.map((seat) => String(seat.user_id)),
      exceptionReason: raw.exceptionReason === undefined ? (current.exception_reason ? String(current.exception_reason) : null) : typeof raw.exceptionReason === "string" ? raw.exceptionReason.trim().slice(0, 500) : null,
    };
    await lockPlanningWeek(tx, input.planningWeekId);
    await lockUsersAuthority(tx, [
      ...activeSeats.map((seat) => String(seat.user_id)),
      ...input.memberIds,
    ]);
    const checked = await validateAssignment(tx, actor, input, assignmentId);
    const updatedAt = now();
    const changed = await tx.run(
      `UPDATE partner_assignments SET date = ?, start_time = ?, end_time = ?, location_id = ?,
       exception_reason = ?, status = 'changed', version = version + 1, updated_at = ?
       WHERE id = ? AND version = ?`,
      [input.date, input.startTime, input.endTime, input.locationId, input.exceptionReason, updatedAt, assignmentId, version]
    );
    if (changed.changes !== 1) throw new PartnerError("stale_version", "This assignment changed. Review it and try again.", 409);
    await tx.run(
      "UPDATE partner_assignment_members SET active = 0, ended_at = ? WHERE assignment_id = ? AND active = 1",
      [updatedAt, assignmentId]
    );
    for (let index = 0; index < checked.memberships.length; index += 1) {
      const membership = checked.memberships[index];
      await tx.run(
        `INSERT INTO partner_assignment_members
          (id, assignment_id, user_id, seat_number, group_id_snapshot, unit_id_snapshot, active, created_at)
         VALUES (?, ?, ?, ?, ?, ?, 1, ?)`,
        [newId("set"), assignmentId, membership.user_id, index + 1, membership.group_id, membership.unit_id, updatedAt]
      );
    }
    await tx.run("UPDATE partner_planning_weeks SET revision = revision + 1, updated_at = ? WHERE id = ?", [
      updatedAt,
      input.planningWeekId,
    ]);
    await audit(tx, actor.user.id, checked.ageGroupId, "assignment.update", "assignment", assignmentId, {
      version,
      memberIds: activeSeats.map((seat) => seat.user_id),
    }, { version: version + 1, ...input });
    return {
      assignment: { id: assignmentId, status: "changed", version: version + 1, ...input },
      planningWeekRevision: Number(checked.week.revision) + 1,
      warnings: checked.warnings,
    };
  });
}

export async function publishPlanningWeek(actor: PartnerActor, planningWeekIdValue: unknown, raw: Row) {
  const planningWeekId = requiredId(planningWeekIdValue, "planning week");
  const revision = Number(raw.revision);
  if (!Number.isInteger(revision) || revision < 1) throw new PartnerError("invalid_revision", "Current week revision is required.");
  const db = getPartnerDb();
  return db.transaction(async (tx) => {
    await lockPlanningWeek(tx, planningWeekId);
    const week = await tx.get<Row>("SELECT * FROM partner_planning_weeks WHERE id = ?", [planningWeekId]);
    if (!week) throw new PartnerError("not_found", "Resource not found.", 404);
    requirePublish(actor, String(week.age_group_id));
    if (Number(week.published_revision) === revision) {
      const existingCount = await tx.get<Row>(
        "SELECT COUNT(*) AS count FROM partner_assignments WHERE planning_week_id = ? AND status = 'published'",
        [planningWeekId]
      );
      return { published: Number(existingCount?.count ?? 0), revision, idempotent: true, notifications: { sent: 0, unavailable: true } };
    }
    if (Number(week.revision) !== revision) throw new PartnerError("stale_revision", "The week changed. Review it before publishing.", 409);
    const assignments = await tx.all<Row>(
      "SELECT * FROM partner_assignments WHERE planning_week_id = ? AND status IN ('draft','changed')",
      [planningWeekId]
    );
    if (assignments.length === 0) throw new PartnerError("nothing_to_publish", "This week has no new or changed assignments to publish.", 409);
    for (const assignment of assignments) {
      const seats = await tx.get<Row>(
        "SELECT COUNT(*) AS count FROM partner_assignment_members WHERE assignment_id = ? AND active = 1",
        [assignment.id]
      );
      if (Number(seats?.count ?? 0) < 2 || assignment.location_id === null) {
        throw new PartnerError("publish_blocked", "Every assignment needs two people and a location before publishing.", 409);
      }
      if (Number(seats?.count ?? 0) > 2 && !assignment.exception_reason) {
        throw new PartnerError("publish_blocked", "Every group of three or more needs a reason.", 409);
      }
      if (tx.dialect === "postgres") {
        const locationCapacity = await tx.get<Row>(
          `SELECT location.name, GREATEST(1, LEAST(4, location.traffic)) AS capacity,
                  (
                    SELECT COUNT(*)
                    FROM partner_assignments overlapping
                    WHERE overlapping.location_id = assignment.location_id
                      AND overlapping.date = assignment.date
                      AND overlapping.status <> 'cancelled'
                      AND overlapping.start_time < assignment.end_time
                      AND overlapping.end_time > assignment.start_time
                  ) AS teams,
                  EXISTS (
                    SELECT 1
                    FROM partner_location_capacity_warning_overrides capacity_override
                    WHERE capacity_override.location_id = assignment.location_id
                      AND capacity_override.date = assignment.date::DATE
                      AND capacity_override.start_time <= assignment.start_time::TIME
                      AND capacity_override.end_time >= assignment.end_time::TIME
                      AND capacity_override.revoked_at IS NULL
                  ) AS overridden
             FROM partner_assignments assignment
             JOIN locations location ON location.id = assignment.location_id
            WHERE assignment.id = ?`,
          [assignment.id],
        );
        if (
          Number(locationCapacity?.teams ?? 0) > Number(locationCapacity?.capacity ?? 1) &&
          !truthy(locationCapacity?.overridden)
        ) {
          throw new PartnerError(
            "capacity_warning",
            `${String(locationCapacity?.name ?? "This location")} exceeds its traffic-based team guidance. Open the draft location, deliberately confirm it with a reason, then publish again.`,
            409,
          );
        }
      }
    }
    const publishedAt = now();
    const affectedIds = assignments.map((assignment) => String(assignment.id));
    const placeholders = affectedIds.map(() => "?").join(",");
    let queuedNotifications = 0;
    await tx.run(`UPDATE partner_assignments SET status = 'published', published_at = ?, updated_at = ? WHERE id IN (${placeholders})`, [publishedAt, publishedAt, ...affectedIds]);
    await tx.run(`UPDATE partner_assignment_members SET confirmation_status = 'awaiting', confirmation_version = confirmation_version + 1 WHERE active = 1 AND assignment_id IN (${placeholders})`, affectedIds);
    if (tx.dialect === "postgres") {
      const assignmentMembers = await tx.all<Row>(
        `SELECT id, user_id, assignment_id
           FROM partner_assignment_members
          WHERE active = 1 AND assignment_id IN (${placeholders})`,
        affectedIds,
      );
      for (const member of assignmentMembers) {
        await tx.run(
          `UPDATE partner_assignment_member_confirmations
              SET superseded_at = ?
            WHERE assignment_member_id = ? AND superseded_at IS NULL`,
          [publishedAt, member.id],
        );
        const publicationVersion = await tx.get<Row>(
          `SELECT COALESCE(MAX(version), 0) AS version
             FROM partner_assignment_member_confirmations
            WHERE assignment_member_id = ? AND stage = 'publication'`,
          [member.id],
        );
        const dayOfVersion = await tx.get<Row>(
          `SELECT COALESCE(MAX(version), 0) AS version
             FROM partner_assignment_member_confirmations
            WHERE assignment_member_id = ? AND stage = 'day_of'`,
          [member.id],
        );
        await tx.run(
          `INSERT INTO partner_assignment_member_confirmations
            (id, assignment_member_id, stage, version, status)
           VALUES (?, ?, 'publication', ?, 'awaiting'),
                  (?, ?, 'day_of', ?, 'not_requested')`,
          [
            newId("cnf"),
            member.id,
            Number(publicationVersion?.version ?? 0) + 1,
            newId("cnf"),
            member.id,
            Number(dayOfVersion?.version ?? 0) + 1,
          ],
        );
        const memberAssignment = assignments.find(
          (assignment) => String(assignment.id) === String(member.assignment_id),
        );
        if (await queueReminderJob(tx, {
          userId: String(member.user_id),
          jobType: "publication",
          assignmentMemberId: String(member.id),
          confirmationStage: "publication",
          confirmationVersion: Number(publicationVersion?.version ?? 0) + 1,
          scheduledFor: publishedAt,
          idempotencyKey: `publication:${member.id}:${Number(publicationVersion?.version ?? 0) + 1}`,
        })) queuedNotifications += 1;
        if (memberAssignment && await queueReminderJob(tx, {
          userId: String(member.user_id),
          jobType: "confirmation",
          assignmentMemberId: String(member.id),
          confirmationStage: "day_of",
          confirmationVersion: Number(dayOfVersion?.version ?? 0) + 1,
          scheduledFor: losAngelesLocalToUtc(String(memberAssignment.date).slice(0, 10), 10),
          idempotencyKey: `day-of:${member.id}:${Number(dayOfVersion?.version ?? 0) + 1}`,
        })) queuedNotifications += 1;
      }
    }
    await tx.run(
      `UPDATE partner_planning_weeks SET state = 'published', published_revision = ?, published_at = ?,
       published_by_user_id = ?, updated_at = ? WHERE id = ? AND revision = ?`,
      [revision, publishedAt, actor.user.id, publishedAt, planningWeekId, revision]
    );
    await audit(tx, actor.user.id, String(week.age_group_id), "planning_week.publish", "planning_week", planningWeekId, null, {
      revision,
      assignments: assignments.length,
    });
    return { published: assignments.length, revision, idempotent: false, notifications: { queued: queuedNotifications } };
  });
}

export async function confirmAssignment(actor: PartnerActor, assignmentIdValue: unknown, raw: Row) {
  const assignmentId = requiredId(assignmentIdValue, "assignment");
  const stage = raw.stage === "day_of" ? "day_of" : "publication";
  const expectedAssignmentVersion = Number(raw.assignmentVersion);
  const expectedConfirmationVersion = Number(raw.confirmationVersion);
  if (!CONFIRMATION_STATUSES.includes(raw.status as ConfirmationStatus) || !["confirmed", "plans_changed"].includes(String(raw.status))) {
    throw new PartnerError("invalid_status", "Confirmation must be confirmed or plans changed.");
  }
  if (!Number.isInteger(expectedAssignmentVersion) || !Number.isInteger(expectedConfirmationVersion)) {
    throw new PartnerError("invalid_version", "Refresh the assignment before confirming it.");
  }
  const db = getPartnerDb();
  if (raw.memberId && raw.memberId !== actor.user.id) {
    throw new PartnerError(
      "not_found",
      "Each assigned partner must submit their own confirmation.",
      404,
    );
  }
  const memberId = actor.user.id;
  const respondedAt = now();
  await db.transaction(async (tx) => {
    const assignment = await tx.get<Row>(
      tx.dialect === "postgres"
        ? `SELECT * FROM partner_assignments
            WHERE id = ? AND published_at IS NOT NULL
              AND status IN ('published','changed') FOR UPDATE`
        : `SELECT * FROM partner_assignments
            WHERE id = ? AND published_at IS NOT NULL
              AND status IN ('published','changed')`,
      [assignmentId],
    );
    if (!assignment) throw new PartnerError("not_found", "Resource not found.", 404);
    if (Number(assignment.version) !== expectedAssignmentVersion) {
      throw new PartnerError("stale_version", "This assignment changed. Refresh it before confirming.", 409);
    }
    const losAngelesDate = new Intl.DateTimeFormat("en-CA", {
      timeZone: "America/Los_Angeles",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(new Date());
    if (stage === "day_of" && String(assignment.date).slice(0, 10) !== losAngelesDate) {
      throw new PartnerError(
        "wrong_confirmation_stage",
        "Day-of confirmation opens on the preaching day.",
        409,
      );
    }
    const seat = await tx.get<Row>(
      tx.dialect === "postgres"
        ? "SELECT * FROM partner_assignment_members WHERE assignment_id = ? AND user_id = ? AND active = 1 FOR UPDATE"
        : "SELECT * FROM partner_assignment_members WHERE assignment_id = ? AND user_id = ? AND active = 1",
      [assignmentId, memberId],
    );
    if (!seat) throw new PartnerError("not_found", "Resource not found.", 404);
    if (Number(seat.confirmation_version) !== expectedConfirmationVersion) {
      throw new PartnerError("stale_version", "This confirmation request changed. Refresh it before responding.", 409);
    }
    if (tx.dialect === "postgres") {
      const latest = await tx.get<Row>(
        `SELECT COALESCE(MAX(version), 0) AS version
           FROM partner_assignment_member_confirmations
          WHERE assignment_member_id = ? AND stage = ?`,
        [seat.id, stage],
      );
      await tx.run(
        `UPDATE partner_assignment_member_confirmations
            SET superseded_at = ?
          WHERE assignment_member_id = ? AND stage = ? AND superseded_at IS NULL`,
        [respondedAt, seat.id, stage],
      );
      await tx.run(
        `INSERT INTO partner_assignment_member_confirmations
          (id, assignment_member_id, stage, version, status, note, responded_at,
           recorded_by_user_id, recorded_method)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          newId("cnf"),
          seat.id,
          stage,
          Number(latest?.version ?? 0) + 1,
          raw.status,
          typeof raw.note === "string" ? raw.note.trim().slice(0, 500) || null : null,
          respondedAt,
          actor.user.id,
          "self_service",
        ],
      );
    }
    const updated = await tx.run(
      `UPDATE partner_assignment_members SET confirmation_status = ?, confirmation_note = ?,
       confirmation_version = confirmation_version + 1, responded_at = ?, recorded_by_user_id = ?, recorded_method = ?
       WHERE id = ? AND active = 1 AND confirmation_version = ?`,
      [
        raw.status,
        typeof raw.note === "string" ? raw.note.trim().slice(0, 500) || null : null,
        respondedAt,
        actor.user.id,
        "self_service",
        seat.id,
        expectedConfirmationVersion,
      ]
    );
    if (updated.changes !== 1) {
      throw new PartnerError("stale_version", "This confirmation request changed. Refresh it before responding.", 409);
    }
    if (raw.status === "plans_changed") {
      await tx.run(
        "UPDATE partner_assignments SET status = 'changed', version = version + 1, updated_at = ? WHERE id = ?",
        [respondedAt, assignmentId]
      );
    }
    await audit(tx, actor.user.id, String(assignment.age_group_id), "assignment.confirmation", "assignment", assignmentId, {
      status: seat.confirmation_status,
    }, { status: raw.status, stage, memberId, recordedMethod: "self_service" });
  });
  return { assignmentId, memberId, stage, status: raw.status, respondedAt };
}
