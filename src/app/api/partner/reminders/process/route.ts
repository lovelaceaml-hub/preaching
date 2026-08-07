import type { NextRequest } from "next/server";
import { json } from "@/lib/partner/http";
import { safeEqual } from "@/lib/partner/crypto";
import { processReminderJobs } from "@/lib/partner/texting";
import { reminderGate } from "@/lib/partner/reminder-gate";
import { purgeExpiredInvitationContacts } from "@/lib/partner/service";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * The reminder processor, called every ten minutes by Supabase Cron and once a
 * day by Vercel Cron as a harmless fallback — the work is idempotent.
 *
 * Two jobs run here, and they run ONE AFTER THE OTHER on purpose. The Postgres
 * pool is `max: 1` against Supabase's transaction pooler (see the comment in
 * src/lib/db/connection.ts); a `Promise.all` over two database calls is the
 * exact shape that hung /worship for 300 seconds. It was a `Promise.all` here
 * until Section 6.
 *
 * Whether anything is actually delivered is decided by reminderGate(), not by
 * this route: while the site is in public-demo mode, or before the owner turns
 * reminders on, the purge still happens and no message leaves.
 */
export async function POST(request: NextRequest) {
  const configured = process.env.CRON_SECRET;
  const supplied = request.headers.get("authorization")?.replace(/^Bearer\s+/i, "") ?? "";
  if (!configured || !safeEqual(configured, supplied)) {
    return json({ error: { code: "unauthorized", message: "Unauthorized." } }, 401);
  }
  try {
    const reminders = await processReminderJobs(request.nextUrl.origin);
    const invitationContacts = await purgeExpiredInvitationContacts();
    return json({ gate: reminderGate(), reminders, invitationContacts });
  } catch (error) {
    console.error("partner_reminder_processing_failed", {
      name: error instanceof Error ? error.name : "UnknownError",
    });
    return json(
      {
        error: {
          code: "reminder_processing_failed",
          message: "Reminders could not be processed.",
        },
      },
      500,
    );
  }
}

export const GET = POST;
