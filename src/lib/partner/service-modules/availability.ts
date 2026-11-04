import { addDays, isPreachingDay, isValidDate } from "@/lib/dates";
import { SLOT_KEYS } from "@/lib/constants";
import { newId } from "../crypto";
import { getPartnerDb } from "../db";
import { canRecordAvailability } from "../capabilities";
import { isCompanionPilotAgeGroup } from "../companion-access";
import {
  COMPANION_SLOT_KEYS,
  COMPANION_WEEKDAYS,
  isCompanionScheduleDate,
  isCompanionSlot,
} from "../schedule-policy";
import {
  AVAILABILITY_STATUSES,
  PartnerError,
  type AvailabilityStatus,
  type PartnerActor,
} from "../types";
import {
  type Row,
  now,
  truthy,
  requiredId,
  mapMembership,
  audit,
  canSchedule,
  mondayOf,
  readInOrder,
} from "./shared";

function assertDateAndSlot(
  date: unknown,
  slot: unknown,
  ageGroupId: string,
): { date: string; slot: string } {
  if (isCompanionPilotAgeGroup(ageGroupId)) {
    if (typeof date !== "string" || !isCompanionScheduleDate(date)) {
      throw new PartnerError("invalid_date", "Choose a valid preaching date.");
    }
    if (typeof slot !== "string" || !isCompanionSlot(slot)) {
      throw new PartnerError(
        "invalid_slot",
        "Time must be a 30-minute preaching slot from 6:00 AM through 9:30 PM.",
      );
    }
    return { date, slot };
  }
  if (typeof date !== "string" || !isValidDate(date) || !isPreachingDay(date)) {
    throw new PartnerError("invalid_date", "Date must be a Monday–Thursday preaching date.");
  }
  if (typeof slot !== "string" || !SLOT_KEYS.includes(slot)) {
    throw new PartnerError("invalid_slot", "Time must be a valid 30-minute Prime Time slot.");
  }
  return { date, slot };
}

export async function setAvailability(actor: PartnerActor, input: Row) {
  if (!AVAILABILITY_STATUSES.includes(input.status as AvailabilityStatus)) {
    throw new PartnerError("invalid_status", "Unknown availability status.");
  }
  let membership = actor.memberships.find((m) => m.userId === actor.user.id && m.role !== "app_admin");
  let targetUserId = actor.user.id;
  if (input.memberId && input.memberId !== actor.user.id) {
    targetUserId = requiredId(input.memberId, "member");
    const target = await getPartnerDb().get<Row>(
      "SELECT * FROM partner_memberships WHERE user_id = ? AND active = 1",
      [targetUserId]
    );
    if (!target) throw new PartnerError("not_found", "Resource not found.", 404);
    const allowed =
      (canSchedule(actor, String(target.age_group_id)) && Boolean(input.recordedReason)) ||
      (target.unit_id && actor.managedUnitIds.includes(String(target.unit_id)) && Boolean(input.recordedReason));
    if (!allowed) throw new PartnerError("not_found", "Resource not found.", 404);
    membership = mapMembership(target);
  }
  if (!membership?.ageGroupId) throw new PartnerError("not_allowed", "No member scope is available.", 403);
  const { date, slot } = assertDateAndSlot(
    input.date,
    input.slot,
    membership.ageGroupId,
  );
  const note = typeof input.note === "string" ? input.note.trim().slice(0, 500) || null : null;
  const recordedReason = typeof input.recordedReason === "string" ? input.recordedReason.trim().slice(0, 300) || null : null;
  const db = getPartnerDb();
  const id = newId("avl");
  const updatedAt = now();
  await db.run(
    `INSERT INTO partner_availability
      (id, user_id, age_group_id, date, slot, status, private_note, recorded_by_user_id, recorded_reason, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(user_id, date, slot) DO UPDATE SET
       status = excluded.status,
       private_note = excluded.private_note,
       recorded_by_user_id = excluded.recorded_by_user_id,
       recorded_reason = excluded.recorded_reason,
       updated_at = excluded.updated_at`,
    [id, targetUserId, membership.ageGroupId, date, slot, input.status, note, actor.user.id, recordedReason, updatedAt]
  );
  await audit(db, actor.user.id, membership.ageGroupId, "availability.set", "availability", targetUserId, null, {
    date,
    slot,
    status: input.status,
    recordedForAnother: targetUserId !== actor.user.id,
  });
  return { memberId: targetUserId, date, slot, status: input.status, updatedAt };
}

export async function confirmWeeklyAvailability(actor: PartnerActor, input: Row) {
  const weekStart = typeof input.weekStart === "string" ? input.weekStart : "";
  if (!isValidDate(weekStart) || mondayOf(weekStart) !== weekStart) {
    throw new PartnerError("invalid_week", "Availability week must start on a Monday.");
  }
  const targetUserId = input.memberId
    ? requiredId(input.memberId, "member")
    : actor.user.id;
  const rawSlots = Array.isArray(input.slots) ? input.slots : [];
  const saveAsTemplate = input.saveAsTemplate !== false;
  const requestedWeeklyConfirmation = input.requiresWeeklyConfirmation === true;
  const normalized = rawSlots.map((entry) => {
    const row = entry && typeof entry === "object" ? entry as Row : {};
    return {
      weekday: Number(row.weekday),
      slot: String(row.slot ?? ""),
      status: row.status as AvailabilityStatus,
    };
  });
  const db = getPartnerDb();
  const membership = await db.get<Row>(
    `SELECT * FROM partner_memberships
      WHERE user_id = ? AND active = 1 AND age_group_id IS NOT NULL`,
    [targetUserId],
  );
  if (!membership) throw new PartnerError("not_found", "Resource not found.", 404);
  const ageGroupId = String(membership.age_group_id);
  const companionMode = isCompanionPilotAgeGroup(ageGroupId);
  const availabilityWeekdays = companionMode ? COMPANION_WEEKDAYS : [1, 2, 3, 4];
  const availabilitySlots = companionMode ? COMPANION_SLOT_KEYS : SLOT_KEYS;
  const requiresWeeklyConfirmation =
    companionMode && requestedWeeklyConfirmation;
  const expectedKeys = new Set<string>();
  for (const weekday of availabilityWeekdays) {
    for (const slot of availabilitySlots) {
      expectedKeys.add(`${weekday}:${slot}`);
    }
  }
  if (
    normalized.length !== expectedKeys.size ||
    normalized.some((entry) =>
      !expectedKeys.delete(`${entry.weekday}:${entry.slot}`) ||
      !["available", "unavailable", "unsure"].includes(entry.status))
  ) {
    throw new PartnerError(
      "invalid_availability",
      companionMode
        ? "Confirm every daily half-hour from 6:00 AM to 10:00 PM."
        : "Confirm every Monday–Thursday half-hour from 4:00 PM to 8:00 PM.",
    );
  }
  if (!canRecordAvailability(actor.capabilities, targetUserId, ageGroupId)) {
    throw new PartnerError("not_found", "Resource not found.", 404);
  }
  const delegated = targetUserId !== actor.user.id;
  const recordedMethod = delegated
    ? String(input.recordedMethod ?? "verbal")
    : "self_service";
  const recordedReason = delegated
    ? String(input.recordedReason ?? "").trim().slice(0, 500)
    : null;
  if (
    !["self_service", "verbal", "phone", "in_person", "admin_correction"].includes(recordedMethod) ||
    (delegated && (!recordedReason || recordedReason.length < 2))
  ) {
    throw new PartnerError(
      "reason_required",
      "Record how and why availability was entered for another member.",
    );
  }

  if (db.dialect === "sqlite") {
    await db.transaction(async (tx) => {
      for (const entry of normalized) {
        const date = addDays(weekStart, entry.weekday - 1);
        await tx.run(
          `INSERT INTO partner_availability
            (id, user_id, age_group_id, date, slot, status, recorded_by_user_id,
             recorded_reason, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(user_id, date, slot) DO UPDATE SET
             status = excluded.status,
             recorded_by_user_id = excluded.recorded_by_user_id,
             recorded_reason = excluded.recorded_reason,
             updated_at = excluded.updated_at`,
          [
            newId("avl"),
            targetUserId,
            ageGroupId,
            date,
            entry.slot,
            entry.status,
            actor.user.id,
            recordedReason,
            now(),
          ],
        );
      }
      await tx.run(
        `INSERT INTO partner_availability_preferences
          (user_id, requires_weekly_confirmation, updated_by_user_id, updated_at)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(user_id) DO UPDATE SET
           requires_weekly_confirmation = excluded.requires_weekly_confirmation,
           updated_by_user_id = excluded.updated_by_user_id,
           updated_at = excluded.updated_at`,
        [
          targetUserId,
          requiresWeeklyConfirmation ? 1 : 0,
          actor.user.id,
          now(),
        ],
      );
    });
    return {
      memberId: targetUserId,
      weekStart,
      confirmed: true,
      requiresWeeklyConfirmation,
    };
  }

  return db.transaction(async (tx) => {
    await tx.get<Row>(
      "SELECT pg_advisory_xact_lock(hashtext(?))",
      [`availability:${targetUserId}:${weekStart}`],
    );
    const beforeRows = await tx.all<Row>(
      `SELECT weekday, slot::TEXT, status
         FROM partner_availability_templates
        WHERE user_id = ? ORDER BY weekday, slot`,
      [targetUserId],
    );
    const priorRevision = await tx.get<Row>(
      `SELECT COALESCE(MAX(version), 0) AS version
         FROM partner_availability_template_revisions WHERE user_id = ?`,
      [targetUserId],
    );
    const templateVersion = Number(priorRevision?.version ?? 0) + 1;
    const templateRevisionId = newId("avr");
    const afterState = normalized.map((entry) => ({
      weekday: entry.weekday,
      slot: entry.slot,
      status: entry.status,
    }));
    await tx.run(
      `INSERT INTO partner_availability_template_revisions
        (id, user_id, age_group_id, version, actor_user_id, recorded_method,
         recorded_reason, before_state, after_state)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?::JSONB, ?::JSONB)`,
      [
        templateRevisionId,
        targetUserId,
        ageGroupId,
        templateVersion,
        actor.user.id,
        recordedMethod,
        recordedReason,
        JSON.stringify(beforeRows),
        JSON.stringify(afterState),
      ],
    );
    if (saveAsTemplate) {
      for (const entry of normalized) {
        await tx.run(
          `INSERT INTO partner_availability_templates
            (id, user_id, age_group_id, revision_id, revision_version, weekday, slot, status)
           VALUES (?, ?, ?, ?, ?, ?, ?::TIME, ?)
           ON CONFLICT(user_id, weekday, slot) DO UPDATE SET
             age_group_id = excluded.age_group_id,
             revision_id = excluded.revision_id,
             revision_version = excluded.revision_version,
             status = excluded.status,
             updated_at = CURRENT_TIMESTAMP`,
          [
            newId("avt"),
            targetUserId,
            ageGroupId,
            templateRevisionId,
            templateVersion,
            entry.weekday,
            entry.slot,
            entry.status,
          ],
        );
      }
    }
    await tx.run(
      `INSERT INTO partner_availability_template_confirmations
        (id, user_id, age_group_id, week_start, template_revision_id,
         template_revision_version, actor_user_id, recorded_method, before_state, after_state)
       VALUES (?, ?, ?, ?::DATE, ?, ?, ?, ?, '{}'::JSONB, ?::JSONB)
       ON CONFLICT(user_id, week_start) DO UPDATE SET
         template_revision_id = excluded.template_revision_id,
         template_revision_version = excluded.template_revision_version,
         actor_user_id = excluded.actor_user_id,
         recorded_method = excluded.recorded_method,
         before_state = partner_availability_template_confirmations.after_state,
         after_state = excluded.after_state,
         confirmed_at = CURRENT_TIMESTAMP`,
      [
        newId("avc"),
        targetUserId,
        ageGroupId,
        weekStart,
        templateRevisionId,
        templateVersion,
        actor.user.id,
        recordedMethod,
        JSON.stringify(afterState),
      ],
    );
    await tx.run(
      `INSERT INTO partner_availability_preferences
        (user_id, requires_weekly_confirmation, updated_by_user_id, updated_at)
       VALUES (?, ?, ?, CURRENT_TIMESTAMP)
       ON CONFLICT(user_id) DO UPDATE SET
         requires_weekly_confirmation = excluded.requires_weekly_confirmation,
         updated_by_user_id = excluded.updated_by_user_id,
         updated_at = CURRENT_TIMESTAMP`,
      [
        targetUserId,
        requiresWeeklyConfirmation,
        actor.user.id,
      ],
    );

    let weekRevision = await tx.get<Row>(
      `SELECT * FROM partner_availability_week_revisions
        WHERE user_id = ? AND week_start = ?::DATE FOR UPDATE`,
      [targetUserId, weekStart],
    );
    if (!weekRevision) {
      const revisionId = newId("wvr");
      await tx.run(
        `INSERT INTO partner_availability_week_revisions
          (id, user_id, age_group_id, week_start, version, updated_by_user_id)
         VALUES (?, ?, ?, ?::DATE, 1, ?)`,
        [revisionId, targetUserId, ageGroupId, weekStart, actor.user.id],
      );
      weekRevision = { id: revisionId, version: 1 };
    } else {
      const version = Number(weekRevision.version) + 1;
      await tx.run(
        `UPDATE partner_availability_week_revisions
            SET version = ?, updated_by_user_id = ?, updated_at = CURRENT_TIMESTAMP
          WHERE id = ?`,
        [version, actor.user.id, weekRevision.id],
      );
      weekRevision.version = version;
    }

    const scopedAppointment = actor.capabilities.activeScopedRoles.find(
      (role) => role.ageGroupId === ageGroupId,
    );
    const globalAppointment = actor.capabilities.activeGlobalRoles.find((role) =>
      ["app_admin", "overseer", "assistant_overseer"].includes(role.role));
    for (const entry of normalized) {
      const date = addDays(weekStart, entry.weekday - 1);
      const previous = await tx.get<Row>(
        "SELECT status FROM partner_availability WHERE user_id = ? AND date = ? AND slot = ?",
        [targetUserId, date, entry.slot],
      );
      await tx.run(
        `INSERT INTO partner_availability_history
          (id, revision_id, revision_version, target_user_id, age_group_id, date, slot,
           previous_status, new_status, actor_user_id, delegated, recorded_method,
           recorded_reason, scoped_appointment_id, global_appointment_id)
         VALUES (?, ?, ?, ?, ?, ?::DATE, ?::TIME, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          newId("avh"),
          weekRevision.id,
          weekRevision.version,
          targetUserId,
          ageGroupId,
          date,
          entry.slot,
          previous?.status ?? null,
          entry.status,
          actor.user.id,
          delegated,
          recordedMethod,
          recordedReason,
          delegated ? scopedAppointment?.id ?? null : null,
          delegated && !scopedAppointment ? globalAppointment?.id ?? null : null,
        ],
      );
      await tx.run(
        `INSERT INTO partner_availability
          (id, user_id, age_group_id, date, slot, status, recorded_by_user_id,
           recorded_reason, updated_at, week_revision_id, revision_version, recorded_method_v2)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(user_id, date, slot) DO UPDATE SET
           status = excluded.status,
           recorded_by_user_id = excluded.recorded_by_user_id,
           recorded_reason = excluded.recorded_reason,
           updated_at = excluded.updated_at,
           week_revision_id = excluded.week_revision_id,
           revision_version = excluded.revision_version,
           recorded_method_v2 = excluded.recorded_method_v2`,
        [
          newId("avl"),
          targetUserId,
          ageGroupId,
          date,
          entry.slot,
          entry.status,
          actor.user.id,
          recordedReason,
          now(),
          weekRevision.id,
          weekRevision.version,
          recordedMethod,
        ],
      );
    }
    await audit(
      tx,
      actor.user.id,
      ageGroupId,
      "availability.week.confirm",
      "availability",
      targetUserId,
      beforeRows,
      {
        weekStart,
        templateVersion,
        templateUpdated: saveAsTemplate,
        requiresWeeklyConfirmation,
        delegated,
        recordedMethod,
      },
    );
    return {
      memberId: targetUserId,
      weekStart,
      confirmed: true,
      templateVersion,
      templateUpdated: saveAsTemplate,
      requiresWeeklyConfirmation,
    };
  });
}

export async function getAvailabilityTemplate(
  actor: PartnerActor,
  weekStartValue: unknown,
) {
  const weekStart = typeof weekStartValue === "string" ? weekStartValue : "";
  if (!isValidDate(weekStart) || mondayOf(weekStart) !== weekStart) {
    throw new PartnerError("invalid_week", "Availability week must start on a Monday.");
  }
  const placement = actor.capabilities.activeRosterPlacement;
  if (!placement) throw new PartnerError("not_found", "Resource not found.", 404);
  const companionMode = isCompanionPilotAgeGroup(placement.ageGroupId);
  const availabilityWeekdays = companionMode ? COMPANION_WEEKDAYS : [1, 2, 3, 4];
  const availabilitySlots = companionMode ? COMPANION_SLOT_KEYS : SLOT_KEYS;
  const db = getPartnerDb();
  const defaultSlots = availabilityWeekdays.flatMap((weekday) =>
    availabilitySlots.map((slot) => ({
      weekday,
      slot,
      status: "unavailable",
    })),
  );
  if (db.dialect !== "postgres") {
    const preference = await db.get<Row>(
      "SELECT requires_weekly_confirmation FROM partner_availability_preferences WHERE user_id = ?",
      [actor.user.id],
    );
    return {
      weekStart,
      confirmed: false,
      templateVersion: 0,
      requiresWeeklyConfirmation:
        companionMode && truthy(preference?.requires_weekly_confirmation),
      slots: defaultSlots,
    };
  }
  const [rows, confirmation, preference] = await readInOrder(
    () => db.all<Row>(
      `SELECT weekday, slot::TEXT, status, revision_version
         FROM partner_availability_templates
        WHERE user_id = ?
        ORDER BY weekday, slot`,
      [actor.user.id],
    ),
    () => db.get<Row>(
      `SELECT template_revision_version
         FROM partner_availability_template_confirmations
        WHERE user_id = ? AND week_start = ?::DATE`,
      [actor.user.id, weekStart],
    ),
    () => db.get<Row>(
      `SELECT requires_weekly_confirmation
         FROM partner_availability_preferences
        WHERE user_id = ?`,
      [actor.user.id],
    ),
  );
  const requiresWeeklyConfirmation =
    companionMode && truthy(preference?.requires_weekly_confirmation);
  const scopedRows = rows.filter((row) =>
    availabilityWeekdays.includes(Number(row.weekday) as never) &&
    availabilitySlots.includes(String(row.slot).slice(0, 5)),
  );
  return {
    weekStart,
    confirmed: scopedRows.length > 0 && (!requiresWeeklyConfirmation || Boolean(confirmation)),
    templateVersion: Number(scopedRows[0]?.revision_version ?? 0),
    requiresWeeklyConfirmation,
    slots: scopedRows.length
      ? scopedRows.map((row) => ({
        weekday: Number(row.weekday),
        slot: String(row.slot).slice(0, 5),
        status: row.status,
      }))
      : defaultSlots,
  };
}
