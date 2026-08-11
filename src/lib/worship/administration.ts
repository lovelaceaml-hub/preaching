import { createHmac } from "node:crypto";
import { getPartnerDb, type PartnerSql } from "@/lib/partner/db";
import type { PartnerActor } from "@/lib/partner/types";

import { requireWorshipAdmin } from "./authorization";
import { getWorshipCapabilities } from "./db";
import { WorshipDataError } from "./types";

type UsageColumn = "opens" | "unique_signed_in_users" | "confirmations" | "calendar_setups" | "change_requests";
const WORSHIP_USAGE_DATE_SQL = "(CURRENT_TIMESTAMP AT TIME ZONE 'America/Los_Angeles')::DATE";

export async function incrementWorshipUsage(
  db: PartnerSql,
  column: UsageColumn,
  amount = 1,
  usageDate?: string,
): Promise<void> {
  if (!Number.isInteger(amount) || amount < 0 || amount > 2) {
    throw new WorshipDataError("invalid_usage", "The usage increment is invalid.", 400);
  }
  await db.run(
    `INSERT INTO worship_usage_daily (usage_date, ${column}, updated_at)
     VALUES (${usageDate ? "CAST(? AS DATE)" : WORSHIP_USAGE_DATE_SQL}, ?, CURRENT_TIMESTAMP)
     ON CONFLICT (usage_date) DO UPDATE
       SET ${column} = worship_usage_daily.${column} + EXCLUDED.${column},
           updated_at = CURRENT_TIMESTAMP`,
    usageDate ? [usageDate, amount] : [amount],
  );
}

export async function recordWorshipOpen(
  actor: PartnerActor,
  _input: Record<string, unknown>,
  db: PartnerSql = getPartnerDb(),
) {
  const settings = await db.get<{ aggregate_usage_enabled: boolean }>(
    `SELECT aggregate_usage_enabled FROM worship_organization_settings WHERE id = 'organization'`,
  );
  if (settings && !settings.aggregate_usage_enabled) return { recorded: false };
  const secret = process.env.PARTNER_RATE_LIMIT_KEY || process.env.ADMIN_PASSCODE;
  if (!secret && process.env.NODE_ENV === "production") {
    throw new Error("PARTNER_RATE_LIMIT_KEY is required to count Worship usage privately.");
  }
  const usageDay = await db.get<{ usage_date: string }>(
    `SELECT ${WORSHIP_USAGE_DATE_SQL}::TEXT AS usage_date`,
  );
  if (!usageDay?.usage_date) {
    throw new Error("The database did not return its canonical usage date.");
  }
  const usageDate = usageDay.usage_date;
  const visitorToken = createHmac(
    "sha256",
    secret || "local-worship-usage-key",
  ).update(`${usageDate}:${actor.user.id}`, "utf8").digest();
  await db.transaction(async (tx) => {
    await incrementWorshipUsage(tx, "opens", 1, usageDate);
    const inserted = await tx.run(
      `INSERT INTO worship_usage_daily_visitors (usage_date, visitor_token)
       VALUES (CAST(? AS DATE), ?)
       ON CONFLICT (usage_date, visitor_token) DO NOTHING`,
      [usageDate, visitorToken],
    );
    if (inserted.changes > 0) {
      await incrementWorshipUsage(tx, "unique_signed_in_users", 1, usageDate);
    }
  });
  return { recorded: true };
}

export async function listWorshipUsageDaily(
  actor: PartnerActor,
  db: PartnerSql = getPartnerDb(),
) {
  requireWorshipAdmin(await getWorshipCapabilities(actor.user.id, db));
  const rows = await db.all<Record<string, unknown>>(
    `SELECT usage_date, opens, unique_signed_in_users, confirmations,
            calendar_setups, change_requests, updated_at
       FROM worship_usage_daily
      WHERE usage_date >= ${WORSHIP_USAGE_DATE_SQL} - INTERVAL '1 year'
      ORDER BY usage_date DESC
      LIMIT 366`,
  );
  return rows.map((row) => ({
    usageDate: row.usage_date instanceof Date
      ? row.usage_date.toISOString().slice(0, 10)
      : String(row.usage_date).slice(0, 10),
    opens: Number(row.opens),
    uniqueSignedInUsers: Number(row.unique_signed_in_users),
    confirmations: Number(row.confirmations),
    calendarSetups: Number(row.calendar_setups),
    changeRequests: Number(row.change_requests),
    updatedAt: new Date(String(row.updated_at)).toISOString(),
  }));
}
