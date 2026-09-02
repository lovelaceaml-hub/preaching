import { getPartnerDb, type PartnerSql } from "./db";
import { hashSecret, newId, newOpaqueToken } from "./crypto";
import {
  requireCompanionPilotActor,
  requireCompanionPilotAgeGroup,
} from "./companion-access";
import {
  acquireUserAuthorityLock,
  withPassedTransactionContext,
  type PassedTransactionContext,
} from "./account-authority";
import { PartnerError, type PartnerActor } from "./types";

type Row = Record<string, unknown>;

function transferInProgress(value: unknown): boolean {
  return value === true || value === 1 || value === "1" || value === "true";
}

async function assertCalendarFeedMutationAllowed(
  tx: PassedTransactionContext,
  userId: string,
): Promise<void> {
  if (tx.dialect !== "postgres") return;
  const profile = await tx.get<Row>(
    "SELECT transfer_in_progress FROM partner_profiles WHERE id = ? FOR UPDATE",
    [userId],
  );
  if (transferInProgress(profile?.transfer_in_progress)) {
    throw new PartnerError(
      "transfer_in_progress",
      "Calendar feed changes are unavailable while an account transfer is in progress.",
      409,
    );
  }
}

function icsText(value: unknown): string {
  return String(value ?? "")
    .replaceAll("\\", "\\\\")
    .replaceAll("\n", "\\n")
    .replaceAll(",", "\\,")
    .replaceAll(";", "\\;");
}

function icsDate(value: unknown): string {
  return String(value).slice(0, 10).replaceAll("-", "");
}

function icsDateTime(date: unknown, time: unknown): string {
  return `${icsDate(date)}T${String(time).slice(0, 5).replace(":", "")}00`;
}

function stamp(value: unknown): string {
  const date = new Date(String(value));
  return Number.isFinite(date.getTime())
    ? date.toISOString().replaceAll("-", "").replaceAll(":", "").replace(".000", "")
    : new Date().toISOString().replaceAll("-", "").replaceAll(":", "").replace(".000", "");
}

async function calendarRows(db: PartnerSql, userId: string, includeCancelled: boolean) {
  const from = new Date();
  from.setDate(from.getDate() - (includeCancelled ? 90 : 0));
  const fromDate = from.toISOString().slice(0, 10);
  return db.all<Row>(
    `SELECT DISTINCT assignment.*, location.name AS location_name,
            location.address AS location_address
       FROM partner_assignments assignment
       JOIN partner_assignment_members mine
         ON mine.assignment_id = assignment.id
        AND mine.user_id = ? AND mine.active = 1
       LEFT JOIN locations location ON location.id = assignment.location_id
      WHERE assignment.published_at IS NOT NULL
        AND assignment.date >= ?
        AND assignment.status IN (${includeCancelled ? "'published','changed','cancelled'" : "'published','changed'"})
      ORDER BY assignment.date, assignment.start_time, assignment.id`,
    [userId, fromDate],
  );
}

async function renderCalendar(db: PartnerSql, userId: string, includeCancelled: boolean) {
  const rows = await calendarRows(db, userId, includeCancelled);
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Preaching Companion//Private Schedule//EN",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    "X-WR-CALNAME:Preaching Companion",
    "X-WR-TIMEZONE:America/Los_Angeles",
  ];
  for (const row of rows) {
    const partners = await db.all<Row>(
      `SELECT profile.display_name
         FROM partner_assignment_members member
         JOIN partner_profiles profile ON profile.id = member.user_id
        WHERE member.assignment_id = ? AND member.active = 1
        ORDER BY member.seat_number`,
      [row.id],
    );
    const names = partners.map((partner) => String(partner.display_name));
    lines.push(
      "BEGIN:VEVENT",
      `UID:${icsText(row.id)}@lv-preaching`,
      `SEQUENCE:${Number(row.version ?? 1)}`,
      `DTSTAMP:${stamp(row.updated_at ?? row.created_at)}`,
      `DTSTART;TZID=America/Los_Angeles:${icsDateTime(row.date, row.start_time)}`,
      `DTEND;TZID=America/Los_Angeles:${icsDateTime(row.date, row.end_time)}`,
      `SUMMARY:${icsText(names.length > 1 ? `Preaching — ${names.join(" + ")}` : "Preaching — partner needed")}`,
      `LOCATION:${icsText([row.location_name, row.location_address].filter(Boolean).join(", "))}`,
      `DESCRIPTION:${icsText("Preaching Companion schedule. Changes and cancellation follow the app when this calendar is subscribed.")}`,
      ...(row.status === "cancelled" ? ["STATUS:CANCELLED"] : ["STATUS:CONFIRMED"]),
      "END:VEVENT",
    );
  }
  lines.push("END:VCALENDAR");
  return `${lines.join("\r\n")}\r\n`;
}

export async function createCalendarFeed(actor: PartnerActor) {
  requireCompanionPilotActor(actor);
  const db = getPartnerDb();
  const token = await withPassedTransactionContext(db, async (tx) => {
    await acquireUserAuthorityLock(tx, actor.user.id);
    await assertCalendarFeedMutationAllowed(tx, actor.user.id);
    const nextToken = newOpaqueToken();
    const createdAt = new Date().toISOString();
    await tx.run(
      "UPDATE partner_calendar_feeds SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL",
      [createdAt, actor.user.id],
    );
    await tx.run(
      `INSERT INTO partner_calendar_feeds
        (id, user_id, token_hash, created_at, revoked_at)
       VALUES (?, ?, ?, ?, NULL)`,
      [newId("cal"), actor.user.id, hashSecret(nextToken), createdAt],
    );
    return nextToken;
  });
  return { path: `/api/partner/calendar-feed/${token}` };
}

export async function revokeCalendarFeed(actor: PartnerActor) {
  requireCompanionPilotActor(actor);
  const result = await withPassedTransactionContext(getPartnerDb(), async (tx) => {
    await acquireUserAuthorityLock(tx, actor.user.id);
    await assertCalendarFeedMutationAllowed(tx, actor.user.id);
    return tx.run(
      "UPDATE partner_calendar_feeds SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL",
      [new Date().toISOString(), actor.user.id],
    );
  });
  return { revoked: result.changes };
}

export async function calendarExportForActor(actor: PartnerActor) {
  requireCompanionPilotActor(actor);
  return renderCalendar(getPartnerDb(), actor.user.id, false);
}

export async function calendarFeedForToken(token: string) {
  if (!/^[A-Za-z0-9_-]{43}$/.test(token)) {
    throw new PartnerError("not_found", "Calendar feed not found.", 404);
  }
  const db = getPartnerDb();
  const feed = await db.get<Row>(
    `SELECT feed.user_id, membership.age_group_id
       FROM partner_calendar_feeds feed
       JOIN partner_memberships membership
         ON membership.user_id = feed.user_id AND membership.active = 1
      WHERE feed.token_hash = ? AND feed.revoked_at IS NULL`,
    [hashSecret(token)],
  );
  if (!feed) throw new PartnerError("not_found", "Calendar feed not found.", 404);
  requireCompanionPilotAgeGroup(String(feed.age_group_id));
  return renderCalendar(db, String(feed.user_id), true);
}
