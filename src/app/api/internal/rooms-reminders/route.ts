import type { NextRequest } from "next/server";

import { safeEqual } from "@/lib/partner/crypto";
import { json } from "@/lib/partner/http";
import { deliverDueRoomReminders } from "@/lib/rooms/day-of";
import { isRoomsDayOfEnhancementsEnabled } from "@/lib/rooms/flags";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * The Study Rooms reminder sweep, called on a schedule the same way
 * `/api/partner/reminders/process` is, with the same `CRON_SECRET` bearer
 * check. The work is idempotent: a reminder already sent is never sent twice,
 * and a reminder whose reservation was cancelled, transferred, or started is
 * dropped rather than delivered.
 *
 * This route exists so a production caller EXISTS for the opt-in members are
 * offered. Section 6 owns the live-updates work — the real Web Push transport
 * and a schedule fine-grained enough for a 30-minute lead — and only has to
 * point a schedule at this URL.
 *
 * The order below is deliberate: authenticate FIRST, then check the flag. An
 * unauthenticated prober gets the same 401 whether or not Study Rooms day-of
 * tools are enabled, so this route never leaks the flag's state.
 */
export async function POST(request: NextRequest) {
  const configured = process.env.CRON_SECRET;
  const supplied = request.headers.get("authorization")?.replace(/^Bearer\s+/i, "") ?? "";
  if (!configured || !safeEqual(configured, supplied)) {
    return json({ error: { code: "unauthorized", message: "Unauthorized." } }, 401);
  }
  if (!isRoomsDayOfEnhancementsEnabled()) {
    return json({ error: { code: "not_found", message: "Resource not found." } }, 404);
  }
  try {
    const reminders = await deliverDueRoomReminders();
    return json({ reminders: { delivered: reminders.delivered } });
  } catch (error) {
    console.error("rooms_reminder_processing_failed", {
      name: error instanceof Error ? error.name : "UnknownError",
    });
    return json(
      {
        error: {
          code: "reminder_processing_failed",
          message: "Study Rooms reminders could not be processed.",
        },
      },
      500,
    );
  }
}

export const GET = POST;
