import type { NextRequest } from "next/server";

import { safeEqual } from "@/lib/partner/crypto";
import { json } from "@/lib/partner/http";
import { deliverDueRoomReminders } from "@/lib/rooms/day-of";
import { expireDueRoomRestorationHolds } from "@/lib/rooms/overrides";
import {
  isRoomsDayOfEnhancementsEnabled,
  isRoomsPriorityWorkflowEnabled,
} from "@/lib/rooms/flags";
import { processRoomWaitlist } from "@/lib/rooms/waitlist";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * The Study Rooms reminder sweep, called on a schedule the same way
 * `/api/partner/reminders/process` is, with the same `CRON_SECRET` bearer
 * check. The work is idempotent: a reminder already sent is never sent twice,
 * and a reminder whose reservation was cancelled, transferred, or started is
 * dropped rather than delivered.
 *
 * Section 6 owns the Web Push delivery and the durable waitlist/restoration
 * sweeps. A future Supabase Cron/Vault/pg_net job should call this endpoint
 * once per minute; no production schedule is created by this branch.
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
  const dayOfEnabled = isRoomsDayOfEnhancementsEnabled();
  const priorityEnabled = isRoomsPriorityWorkflowEnabled();
  if (!dayOfEnabled && !priorityEnabled) {
    return json({ error: { code: "not_found", message: "Resource not found." } }, 404);
  }
  try {
    // Keep these sweeps sequential: the shared database pool is max: 1, and
    // advancing a waitlist must never race a reminder write for the same slot.
    const reminders = dayOfEnabled
      ? await deliverDueRoomReminders()
      : { delivered: 0 };
    const restorations = priorityEnabled
      ? await expireDueRoomRestorationHolds()
      : { expired: 0 };
    const waitlist = priorityEnabled
      ? await processRoomWaitlist()
      : { expired: 0, offered: 0 };
    return json({
      reminders: { delivered: reminders.delivered },
      restorations: { expired: restorations.expired },
      waitlist: { expired: waitlist.expired, offered: waitlist.offered },
    });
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
