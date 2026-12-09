import { databaseBoolean } from "@/lib/db/row-values";
import { hashSecret, newId, newOpaqueToken } from "@/lib/partner/crypto";
import { getPartnerDb, type PartnerSql } from "@/lib/partner/db";
import {
  acquireUserAuthorityLock,
  withPassedTransactionContext,
  type PassedTransactionContext,
} from "@/lib/partner/account-authority";
import type { PartnerActor } from "@/lib/partner/types";

import {
  DEFAULT_WORSHIP_MEMBER_PREFERENCES,
  preferencesWhenAlertsEnabled,
  validateReminderOffsets,
} from "./settings";
import type { WorshipMemberPreferences } from "./types";
import { WorshipDataError } from "./types";
import { lasVegasLocalDateTimeToInstant } from "./service-calendar";
import { incrementWorshipUsage } from "./administration";

type Row = Record<string, unknown>;

function transferInProgress(value: unknown): boolean {
  return value === true || value === 1 || value === "1" || value === "true";
}

async function assertMemberSettingsMutationAllowed(
  tx: PassedTransactionContext,
  userId: string,
): Promise<void> {
  if (tx.dialect !== "postgres") return;
  const profile = await tx.get<Row>(
    "SELECT transfer_in_progress FROM partner_profiles WHERE id = ? FOR UPDATE",
    [userId],
  );
  if (transferInProgress(profile?.transfer_in_progress)) {
    throw new WorshipDataError(
      "transfer_in_progress",
      "Worship member changes are unavailable while an account transfer is in progress.",
      409,
    );
  }
}

function preferencesFromRow(row?: Row): WorshipMemberPreferences {
  if (!row) return DEFAULT_WORSHIP_MEMBER_PREFERENCES;
  return {
    alertsEnabled: databaseBoolean(row.alerts_enabled),
    assignmentAlertsEnabled: databaseBoolean(row.assignment_alerts_enabled),
    timedRemindersEnabled: databaseBoolean(row.timed_reminders_enabled),
    changeRequestUpdatesEnabled: databaseBoolean(row.change_request_updates_enabled),
    reminderOffsetsMinutes: Array.isArray(row.reminder_offsets_minutes)
      ? row.reminder_offsets_minutes.map(Number)
      : [1440, 120],
    calendarAlarmOffsetsMinutes: Array.isArray(row.calendar_alarm_offsets_minutes)
      ? row.calendar_alarm_offsets_minutes.map(Number)
      : [1440, 120],
    offlineOwnDutiesEnabled: databaseBoolean(row.offline_own_duties_enabled),
    calendarFeedActive: databaseBoolean(row.calendar_feed_active),
    updatedAt: row.updated_at ? new Date(String(row.updated_at)).toISOString() : null,
  };
}

export async function getWorshipMemberPreferences(
  actor: PartnerActor,
  db: PartnerSql = getPartnerDb(),
): Promise<WorshipMemberPreferences> {
  const row = await db.get<Row>(
    `SELECT preferences.*,
            EXISTS (
              SELECT 1 FROM worship_calendar_feeds feed
               WHERE feed.user_id = preferences.user_id AND feed.revoked_at IS NULL
            ) AS calendar_feed_active
       FROM worship_member_preferences preferences
      WHERE preferences.user_id = ?`,
    [actor.user.id],
  );
  if (row) return preferencesFromRow(row);
  const activeFeed = await db.get<Row>(
    `SELECT EXISTS (
       SELECT 1 FROM worship_calendar_feeds
        WHERE user_id = ? AND revoked_at IS NULL
     ) AS calendar_feed_active`,
    [actor.user.id],
  );
  return {
    ...DEFAULT_WORSHIP_MEMBER_PREFERENCES,
    calendarFeedActive: databaseBoolean(activeFeed?.calendar_feed_active),
  };
}

function optionalBoolean(value: unknown, fallback: boolean): boolean {
  return typeof value === "boolean" ? value : fallback;
}

export async function saveWorshipMemberPreferences(
  actor: PartnerActor,
  input: Record<string, unknown>,
  db: PartnerSql = getPartnerDb(),
): Promise<WorshipMemberPreferences> {
  return withPassedTransactionContext(db, async (tx) => {
    await acquireUserAuthorityLock(tx, actor.user.id);
    await assertMemberSettingsMutationAllowed(tx, actor.user.id);
    const current = await getWorshipMemberPreferences(actor, tx);
  if (input.alertsEnabled === true) {
    const organization = await tx.get<Row>(
      `SELECT alerts_enabled FROM worship_organization_settings WHERE id = 'organization'`,
    );
    if (organization && !databaseBoolean(organization.alerts_enabled)) {
      throw new WorshipDataError(
        "alerts_disabled",
        "Worship alerts are not enabled for the organization.",
        409,
      );
    }
  }
  const enablingAlerts = input.alertsEnabled === true && !current.alertsEnabled;
  const defaults = enablingAlerts ? preferencesWhenAlertsEnabled(current) : current;
  const reminderOffsetsMinutes = validateReminderOffsets(
    Array.isArray(input.reminderOffsetsMinutes)
      ? input.reminderOffsetsMinutes.map(Number)
      : defaults.reminderOffsetsMinutes,
  );
  const calendarAlarmOffsetsMinutes = validateReminderOffsets(
    Array.isArray(input.calendarAlarmOffsetsMinutes)
      ? input.calendarAlarmOffsetsMinutes.map(Number)
      : defaults.calendarAlarmOffsetsMinutes,
  );
  const next = {
    alertsEnabled: optionalBoolean(input.alertsEnabled, defaults.alertsEnabled),
    assignmentAlertsEnabled: optionalBoolean(
      input.assignmentAlertsEnabled,
      defaults.assignmentAlertsEnabled,
    ),
    timedRemindersEnabled: optionalBoolean(
      input.timedRemindersEnabled,
      defaults.timedRemindersEnabled,
    ),
    changeRequestUpdatesEnabled: optionalBoolean(
      input.changeRequestUpdatesEnabled,
      defaults.changeRequestUpdatesEnabled,
    ),
    reminderOffsetsMinutes,
    calendarAlarmOffsetsMinutes,
    offlineOwnDutiesEnabled: optionalBoolean(
      input.offlineOwnDutiesEnabled,
      defaults.offlineOwnDutiesEnabled,
    ),
  };
  if (!next.alertsEnabled) {
    next.assignmentAlertsEnabled = false;
    next.timedRemindersEnabled = false;
    next.changeRequestUpdatesEnabled = false;
  }
  const updatedAt = new Date().toISOString();
  await tx.run(
    `INSERT INTO worship_member_preferences
      (user_id, alerts_enabled, assignment_alerts_enabled,
       timed_reminders_enabled, change_request_updates_enabled,
       reminder_offsets_minutes, calendar_alarm_offsets_minutes,
       offline_own_duties_enabled, updated_at)
     VALUES (?, ?, ?, ?, ?, ?::INTEGER[], ?::INTEGER[], ?, ?)
     ON CONFLICT(user_id) DO UPDATE SET
       alerts_enabled = excluded.alerts_enabled,
       assignment_alerts_enabled = excluded.assignment_alerts_enabled,
       timed_reminders_enabled = excluded.timed_reminders_enabled,
       change_request_updates_enabled = excluded.change_request_updates_enabled,
       reminder_offsets_minutes = excluded.reminder_offsets_minutes,
       calendar_alarm_offsets_minutes = excluded.calendar_alarm_offsets_minutes,
       offline_own_duties_enabled = excluded.offline_own_duties_enabled,
       updated_at = excluded.updated_at`,
    [
      actor.user.id,
      next.alertsEnabled,
      next.assignmentAlertsEnabled,
      next.timedRemindersEnabled,
      next.changeRequestUpdatesEnabled,
      next.reminderOffsetsMinutes,
      next.calendarAlarmOffsetsMinutes,
      next.offlineOwnDutiesEnabled,
      updatedAt,
    ],
  );
    return {
    ...next,
    calendarFeedActive: current.calendarFeedActive,
    updatedAt,
    };
  });
}

export async function createWorshipCalendarFeed(
  actor: PartnerActor,
  db: PartnerSql = getPartnerDb(),
) {
  const token = await withPassedTransactionContext(db, async (tx) => {
    await acquireUserAuthorityLock(tx, actor.user.id);
    await assertMemberSettingsMutationAllowed(tx, actor.user.id);
    const organization = await tx.get<Row>(
      `SELECT calendar_enabled FROM worship_organization_settings WHERE id = 'organization'`,
    );
    if (organization && !databaseBoolean(organization.calendar_enabled)) {
      throw new WorshipDataError(
        "calendar_disabled",
        "Worship calendar feeds are not enabled for the organization.",
        409,
      );
    }
    const nextToken = newOpaqueToken();
    const feedId = newId("wcal");
    const now = new Date().toISOString();
    const prior = await tx.get<Row>(
      `SELECT id FROM worship_calendar_feeds
        WHERE user_id = ? AND revoked_at IS NULL FOR UPDATE`,
      [actor.user.id],
    );
    if (prior) {
      await tx.run(
        `UPDATE worship_calendar_feeds SET revoked_at = ? WHERE id = ?`,
        [now, prior.id],
      );
    }
    await tx.run(
      `INSERT INTO worship_calendar_feeds
        (id, user_id, token_hash, created_at)
       VALUES (?, ?, ?, ?)`,
      [feedId, actor.user.id, hashSecret(nextToken), now],
    );
    if (prior) {
      await tx.run(
        `UPDATE worship_calendar_feeds SET replaced_by_feed_id = ? WHERE id = ?`,
        [feedId, prior.id],
      );
    }
    await incrementWorshipUsage(tx, "calendar_setups");
    return { token: nextToken, createdAt: now };
  });
  return { path: `/api/worship/calendar-feed/${token.token}`, createdAt: token.createdAt };
}

export async function revokeWorshipCalendarFeed(
  actor: PartnerActor,
  db: PartnerSql = getPartnerDb(),
) {
  const result = await withPassedTransactionContext(db, async (tx) => {
    await acquireUserAuthorityLock(tx, actor.user.id);
    await assertMemberSettingsMutationAllowed(tx, actor.user.id);
    return tx.run(
      `UPDATE worship_calendar_feeds
          SET revoked_at = ?
        WHERE user_id = ? AND revoked_at IS NULL`,
      [new Date().toISOString(), actor.user.id],
    );
  });
  return { revoked: result.changes };
}

function icsText(value: unknown): string {
  return String(value ?? "")
    .replaceAll("\\", "\\\\")
    .replaceAll("\n", "\\n")
    .replaceAll(",", "\\,")
    .replaceAll(";", "\\;");
}

function icsDateTime(date: unknown, time: unknown): string {
  return `${String(date).slice(0, 10).replaceAll("-", "")}T${String(time).slice(0, 5).replace(":", "")}00`;
}

function icsStamp(value: unknown): string {
  return new Date(String(value)).toISOString().replaceAll("-", "").replaceAll(":", "").replace(".000", "");
}

function icsAlarmTrigger(offsetMinutes: number): string {
  if (offsetMinutes % 1440 === 0) return `-P${offsetMinutes / 1440}D`;
  if (offsetMinutes % 60 === 0) return `-PT${offsetMinutes / 60}H`;
  return `-PT${offsetMinutes}M`;
}

async function worshipCalendarRows(db: PartnerSql, userId: string) {
  return db.all<Row>(
    `SELECT assignment.id, assignment.assignment_version, assignment.updated_at,
            service.service_date::TEXT AS service_date,
            service.local_start_time::TEXT AS local_start_time,
            service.duration_minutes, service.name AS service_name,
            role.name AS role_name
       FROM worship_assignments assignment
       JOIN worship_roster_entries roster ON roster.id = assignment.roster_entry_id
       JOIN worship_services service ON service.id = assignment.service_id
       JOIN worship_duty_roles role ON role.id = assignment.duty_role_id
      WHERE roster.user_id = ?
        AND assignment.state IN ('published', 'change_requested')
        AND service.state IN ('published', 'changed')
        AND service.service_date >= CURRENT_DATE
      ORDER BY service.service_date, service.local_start_time,
               role.sort_order, assignment.position`,
    [userId],
  );
}

async function renderWorshipCalendar(
  db: PartnerSql,
  userId: string,
  alarms: number[],
): Promise<string> {
  const rows = await worshipCalendarRows(db, userId);
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//LV Zion//Worship Duty//EN",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    "X-WR-CALNAME:LV Zion Worship Duty",
    "X-WR-TIMEZONE:America/Los_Angeles",
  ];
  for (const row of rows) {
    const start = icsDateTime(row.service_date, row.local_start_time);
    const startDate = new Date(lasVegasLocalDateTimeToInstant(
      String(row.service_date).slice(0, 10),
      String(row.local_start_time).slice(0, 5),
    ));
    const endDate = new Date(startDate.getTime() + Number(row.duration_minutes) * 60_000);
    const end = new Intl.DateTimeFormat("en-CA", {
      timeZone: "America/Los_Angeles", year: "numeric", month: "2-digit",
      day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
    }).formatToParts(endDate).reduce<Record<string, string>>((parts, part) => {
      if (part.type !== "literal") parts[part.type] = part.value;
      return parts;
    }, {});
    lines.push(
      "BEGIN:VEVENT",
      `UID:${icsText(row.id)}@worship.lvzion`,
      `SEQUENCE:${Number(row.assignment_version ?? 1)}`,
      `DTSTAMP:${icsStamp(row.updated_at)}`,
      `DTSTART;TZID=America/Los_Angeles:${start}`,
      `DTEND;TZID=America/Los_Angeles:${end.year}${end.month}${end.day}T${end.hour}${end.minute}00`,
      `SUMMARY:${icsText(`${row.service_name} — ${row.role_name}`)}`,
      ...alarms.flatMap((offset) => [
        "BEGIN:VALARM",
        `TRIGGER:${icsAlarmTrigger(offset)}`,
        "ACTION:DISPLAY",
        "DESCRIPTION:LV Zion Worship Duty reminder",
        "END:VALARM",
      ]),
      "END:VEVENT",
    );
  }
  lines.push("END:VCALENDAR");
  return `${lines.join("\r\n")}\r\n`;
}

export async function worshipCalendarForToken(
  token: string,
  db: PartnerSql = getPartnerDb(),
): Promise<string> {
  if (!/^[A-Za-z0-9_-]{43}$/.test(token)) {
    throw new WorshipDataError("not_found", "Calendar feed not found.", 404);
  }
  const feed = await db.get<Row>(
    `SELECT feed.id, feed.user_id,
            COALESCE(preferences.calendar_alarm_offsets_minutes, ARRAY[1440,120]) AS alarms
       FROM worship_calendar_feeds feed
       LEFT JOIN worship_member_preferences preferences
         ON preferences.user_id = feed.user_id
      WHERE feed.token_hash = ? AND feed.revoked_at IS NULL`,
    [hashSecret(token)],
  );
  if (!feed) throw new WorshipDataError("not_found", "Calendar feed not found.", 404);
  const organization = await db.get<Row>(
    `SELECT calendar_enabled FROM worship_organization_settings WHERE id = 'organization'`,
  );
  if (organization && !databaseBoolean(organization.calendar_enabled)) {
    throw new WorshipDataError("not_found", "Calendar feed not found.", 404);
  }
  const calendar = await renderWorshipCalendar(
    db,
    String(feed.user_id),
    Array.isArray(feed.alarms) ? feed.alarms.map(Number) : [1440, 120],
  );
  await db.run(
    `UPDATE worship_calendar_feeds SET last_downloaded_at = ? WHERE id = ?`,
    [new Date().toISOString(), feed.id],
  );
  return calendar;
}

export async function worshipCalendarExportForActor(
  actor: PartnerActor,
  db: PartnerSql = getPartnerDb(),
): Promise<string> {
  const organization = await db.get<Row>(
    `SELECT calendar_enabled FROM worship_organization_settings WHERE id = 'organization'`,
  );
  if (organization && !databaseBoolean(organization.calendar_enabled)) {
    throw new WorshipDataError("calendar_disabled", "Worship calendar feeds are not enabled for the organization.", 409);
  }
  const preferences = await getWorshipMemberPreferences(actor, db);
  return renderWorshipCalendar(db, actor.user.id, preferences.calendarAlarmOffsetsMinutes);
}

export async function enqueueWorshipTestAlert(
  actor: PartnerActor,
  db: PartnerSql = getPartnerDb(),
) {
  const minuteBucket = new Date().toISOString().slice(0, 16);
  const now = new Date().toISOString();
  const result = await db.run(
    `INSERT INTO worship_notifications
      (id, recipient_user_id, notification_type, dedupe_key,
       push_state, push_not_before, created_at)
     VALUES (?, ?, 'test_alert', ?, 'queued', ?, ?)
     ON CONFLICT(recipient_user_id, dedupe_key) DO NOTHING`,
    [newId("wntf"), actor.user.id, `test-alert:${minuteBucket}`, now, now],
  );
  if (!result.changes) {
    throw new WorshipDataError(
      "test_alert_rate_limited",
      "Wait one minute before sending another test alert.",
      429,
    );
  }
  return { queued: true };
}

export async function getWorshipScheduleRevision(
  _actor: PartnerActor,
  db: PartnerSql = getPartnerDb(),
) {
  const row = await db.get<Row>(
    `SELECT md5(concat_ws(':',
       COALESCE(MAX(service.updated_at)::TEXT, ''),
       COALESCE(MAX(assignment.updated_at)::TEXT, ''),
       COUNT(DISTINCT service.id)::TEXT,
       COUNT(assignment.id)::TEXT
     )) AS revision
     FROM worship_services service
     LEFT JOIN worship_assignments assignment
       ON assignment.service_id = service.id
      AND assignment.state IN ('published', 'change_requested')
    WHERE service.state IN ('published', 'changed')
      AND service.service_date >= CURRENT_DATE - INTERVAL '1 year'`,
  );
  return { revision: String(row?.revision ?? "empty") };
}
