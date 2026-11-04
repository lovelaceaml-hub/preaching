import { addDays, isValidDate } from "@/lib/dates";
import { SLOT_KEYS } from "@/lib/constants";
import { getPartnerDb } from "../db";
import { cleanMemberTitle } from "../titles";
import { compactMemberNames } from "../display-names";
import { isCompanionPilotAgeGroup, requireCompanionPilotAgeGroup } from "../companion-access";
import { COMPANION_SLOT_KEYS, COMPANION_WEEKDAYS } from "../schedule-policy";
import { PartnerError, type PartnerActor } from "../types";
import {
  type Row,
  now,
  truthy,
  requireAgeGroup,
  canSchedule,
  requireSchedule,
  mondayOf,
  readInOrder,
} from "./shared";

function isoWeekday(date: string): number {
  const day = new Date(`${date}T12:00:00Z`).getUTCDay();
  return day === 0 ? 7 : day;
}

export async function getCalendar(actor: PartnerActor, filters: { ageGroupId: string; from: string; to: string }) {
  requireAgeGroup(actor, filters.ageGroupId);
  if (!isValidDate(filters.from) || !isValidDate(filters.to) || filters.from > filters.to) {
    throw new PartnerError("invalid_range", "Provide a valid calendar date range.");
  }
  const leader = canSchedule(actor, filters.ageGroupId);
  const db = getPartnerDb();
  const visibleProfiles = await db.all<Row>(
    `SELECT DISTINCT p.id, p.display_name
       FROM partner_memberships m
       JOIN partner_profiles p ON p.id = m.user_id
      WHERE m.age_group_id = ? AND m.active = 1 AND p.active = 1`,
    [filters.ageGroupId],
  );
  const compactNames = compactMemberNames(visibleProfiles.map((profile) => ({
    id: String(profile.id),
    displayName: String(profile.display_name),
  })));
  const statuses = leader ? ["draft", "published", "changed"] : ["published", "changed"];
  const publicationBoundary = leader ? "" : " AND a.published_at IS NOT NULL";
  const assignments = await db.all<Row>(
    `SELECT a.*, l.name AS location_name, l.address AS location_address
     FROM partner_assignments a LEFT JOIN locations l ON l.id = a.location_id
     WHERE (
       a.age_group_id = ?
       OR EXISTS (
         SELECT 1 FROM partner_assignment_members actor_seat
          WHERE actor_seat.assignment_id = a.id
            AND actor_seat.user_id = ? AND actor_seat.active = 1
       )
     )
       AND a.date >= ? AND a.date <= ?
       AND a.status IN (${statuses.map(() => "?").join(",")})${publicationBoundary}
     ORDER BY a.date, a.start_time, a.id`,
    [filters.ageGroupId, actor.user.id, filters.from, filters.to, ...statuses]
  );
  const result = [];
  for (const assignment of assignments) {
    const seatRows = await db.all<Row>(
      `SELECT am.user_id, am.seat_number, am.group_id_snapshot, am.unit_id_snapshot,
              am.id AS assignment_member_id, am.confirmation_status, am.confirmation_version,
              p.display_name, p.member_title, g.name AS group_name, u.name AS unit_name
       FROM partner_assignment_members am
       JOIN partner_profiles p ON p.id = am.user_id
       JOIN partner_groups g ON g.id = am.group_id_snapshot
       LEFT JOIN partner_units u ON u.id = am.unit_id_snapshot
       WHERE am.assignment_id = ? AND am.active = 1 ORDER BY am.seat_number`,
      [assignment.id]
    );
    // One seat at a time: the Postgres pool is `max: 1` (see readInOrder).
    const seats: Row[] = [];
    for (const seat of seatRows) {
      if (db.dialect !== "postgres") {
        seats.push(seat);
        continue;
      }
      const stages = await db.all<Row>(
        `SELECT stage, status
           FROM partner_assignment_member_confirmations
          WHERE assignment_member_id = ? AND superseded_at IS NULL`,
        [seat.assignment_member_id],
      );
      seats.push({
        ...seat,
        publication_confirmation_status: stages.find((entry) => entry.stage === "publication")?.status ?? "awaiting",
        day_of_confirmation_status: stages.find((entry) => entry.stage === "day_of")?.status ?? "not_requested",
      });
    }
    const actorIsAssigned = seats.some((seat) => seat.user_id === actor.user.id);
    result.push({
      id: assignment.id,
      planningWeekId: assignment.planning_week_id,
      date: assignment.date,
      startTime: assignment.start_time,
      endTime: assignment.end_time,
      status: assignment.status,
      version: assignment.version,
      origin: assignment.origin ?? "leader",
      leaderReviewStatus: assignment.leader_review_status ?? "confirmed",
      createdByUserId: assignment.created_by_user_id,
      location: assignment.location_id
        ? { id: assignment.location_id, name: assignment.location_name, address: assignment.location_address }
        : null,
      members: seats.map((seat) => ({
        id: seat.user_id,
        displayName: compactNames.get(String(seat.user_id)) ?? seat.display_name,
        title: cleanMemberTitle(seat.member_title, false),
        group: { id: seat.group_id_snapshot, name: seat.group_name },
        ...(leader ? {
          unit: seat.unit_id_snapshot ? { id: seat.unit_id_snapshot, name: seat.unit_name } : null,
        } : {}),
        ...(leader || actorIsAssigned ? {
          confirmationStatus: seat.confirmation_status,
          confirmationVersion: seat.confirmation_version,
          publicationConfirmationStatus: seat.publication_confirmation_status ?? seat.confirmation_status,
          dayOfConfirmationStatus: seat.day_of_confirmation_status ?? "not_requested",
        } : {}),
      })),
      ...(leader ? { exceptionReason: assignment.exception_reason ?? null } : {}),
    });
  }
  const rows = await db.all<Row>(
    `SELECT user_id, date, slot, status, updated_at FROM partner_availability
     WHERE age_group_id = ? AND date >= ? AND date <= ?
     ORDER BY date, slot, user_id`,
    [filters.ageGroupId, filters.from, filters.to],
  );
  const companionMode = isCompanionPilotAgeGroup(filters.ageGroupId);
  const allowedWeekdays = companionMode ? COMPANION_WEEKDAYS : [1, 2, 3, 4];
  const allowedSlots = companionMode ? COMPANION_SLOT_KEYS : SLOT_KEYS;
  const effectiveRows = rows.filter((row) => {
    const date = String(row.date).slice(0, 10);
    const slot = String(row.slot).slice(0, 5);
    return (
      allowedWeekdays.includes(isoWeekday(date) as never) &&
      allowedSlots.includes(slot)
    );
  });
  if (db.dialect === "postgres") {
    const weekStart = mondayOf(filters.from);
    const [templates, confirmations] = await readInOrder(
      () => db.all<Row>(
        `SELECT template.user_id, template.weekday, template.slot::TEXT,
                template.status, template.updated_at,
                COALESCE(preference.requires_weekly_confirmation, FALSE)
                  AS requires_weekly_confirmation
           FROM partner_availability_templates template
           LEFT JOIN partner_availability_preferences preference
             ON preference.user_id = template.user_id
          WHERE template.age_group_id = ?
          ORDER BY template.user_id, template.weekday, template.slot`,
        [filters.ageGroupId],
      ),
      () => db.all<Row>(
        `SELECT user_id
           FROM partner_availability_template_confirmations
          WHERE age_group_id = ? AND week_start = ?::DATE`,
        [filters.ageGroupId, weekStart],
      ),
    );
    const confirmedUsers = new Set(confirmations.map((row) => String(row.user_id)));
    const actualKeys = new Set(
      effectiveRows.map((row) =>
        `${String(row.user_id)}:${String(row.date).slice(0, 10)}:${String(row.slot).slice(0, 5)}`,
      ),
    );
    for (const template of templates) {
      const weekday = Number(template.weekday);
      const slot = String(template.slot).slice(0, 5);
      if (
        !allowedWeekdays.includes(weekday as never) ||
        !allowedSlots.includes(slot)
      ) {
        continue;
      }
      const userId = String(template.user_id);
      if (
        truthy(template.requires_weekly_confirmation) &&
        !confirmedUsers.has(userId)
      ) {
        continue;
      }
      const date = addDays(weekStart, weekday - 1);
      const key = `${userId}:${date}:${slot}`;
      if (
        date < filters.from ||
        date > filters.to ||
        actualKeys.has(key)
      ) {
        continue;
      }
      effectiveRows.push({
        user_id: userId,
        date,
        slot,
        status: template.status,
        updated_at: template.updated_at,
      });
    }
  }
  const availability = effectiveRows
    .filter((row) =>
      leader ||
      row.status === "available" ||
      row.status === "unsure",
    )
    .map((row) => ({
      memberId: row.user_id,
      date: String(row.date).slice(0, 10),
      slot: String(row.slot).slice(0, 5),
      status: row.status,
      updatedAt: row.updated_at,
    }));
  const notifications = isCompanionPilotAgeGroup(filters.ageGroupId)
    ? await db.all<Row>(
      `SELECT id, notification_type, resource_type, resource_id, created_at, read_at
         FROM partner_notifications
        WHERE recipient_user_id = ?
        ORDER BY created_at DESC
        LIMIT 25`,
      [actor.user.id],
    )
    : [];
  return {
    assignments: result,
    availability,
    notifications: notifications.map((notification) => ({
      id: notification.id,
      type: notification.notification_type,
      resourceType: notification.resource_type,
      resourceId: notification.resource_id,
      createdAt: notification.created_at,
      read: Boolean(notification.read_at),
    })),
  };
}

export async function markNotificationsRead(actor: PartnerActor, raw: Row) {
  requireCompanionPilotAgeGroup(
    actor.capabilities.activeRosterPlacement?.ageGroupId ??
      actor.memberships.find((membership) => membership.active)?.ageGroupId,
  );
  const ids = Array.isArray(raw.ids)
    ? [...new Set(raw.ids.map(String).filter(Boolean))].slice(0, 25)
    : [];
  if (!ids.length) return { updated: 0 };
  const placeholders = ids.map(() => "?").join(",");
  const result = await getPartnerDb().run(
    `UPDATE partner_notifications
        SET read_at = COALESCE(read_at, ?)
      WHERE recipient_user_id = ? AND id IN (${placeholders})`,
    [now(), actor.user.id, ...ids],
  );
  return { updated: result.changes };
}

export async function getAudit(actor: PartnerActor, ageGroupId: string | undefined, limitValue: number) {
  const db = getPartnerDb();
  const limit = Math.max(1, Math.min(200, Number.isInteger(limitValue) ? limitValue : 50));
  if (!actor.isAppAdmin) {
    if (!ageGroupId) throw new PartnerError("invalid_request", "Age group is required.");
    requireSchedule(actor, ageGroupId);
  } else if (ageGroupId) {
    requireAgeGroup(actor, ageGroupId);
  }
  const rows = await db.all<Row>(
    `SELECT e.id, e.actor_user_id, e.age_group_id, e.action, e.resource_type, e.resource_id, e.created_at,
            p.display_name AS actor_name
       FROM partner_audit_events e LEFT JOIN partner_profiles p ON p.id = e.actor_user_id
      ${ageGroupId ? "WHERE e.age_group_id = ?" : ""}
      ORDER BY e.created_at DESC LIMIT ?`,
    ageGroupId ? [ageGroupId, limit] : [limit]
  );
  const actorNames = compactMemberNames(rows
    .filter((row) => row.actor_user_id && row.actor_name)
    .map((row) => ({
      id: String(row.actor_user_id),
      displayName: String(row.actor_name),
    })));
  return {
    events: rows.map((row) => ({
      id: row.id,
      actor: row.actor_user_id
        ? {
          id: row.actor_user_id,
          displayName: actorNames.get(String(row.actor_user_id)) ?? row.actor_name,
        }
        : null,
      ageGroupId: row.age_group_id ?? null,
      action: row.action,
      resourceType: row.resource_type,
      resourceId: row.resource_id ?? null,
      createdAt: row.created_at,
    })),
  };
}
