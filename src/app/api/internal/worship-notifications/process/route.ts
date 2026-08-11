import type { NextRequest } from "next/server";

import { safeEqual } from "@/lib/partner/crypto";
import { json } from "@/lib/partner/http";
import {
  enqueueDueWorshipReminders,
  processWorshipPushQueue,
} from "@/lib/worship/push";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function POST(request: NextRequest) {
  const configured = process.env.CRON_SECRET;
  const supplied =
    request.headers.get("authorization")?.replace(/^Bearer\s+/i, "") ?? "";
  if (!configured || !safeEqual(configured, supplied)) {
    return json(
      { error: { code: "unauthorized", message: "Unauthorized." } },
      401,
    );
  }
  try {
    const remindersQueued = await enqueueDueWorshipReminders();
    const delivery = await processWorshipPushQueue();
    return json({ remindersQueued, ...delivery });
  } catch (error) {
    console.error("worship_push_processing_failed", {
      name: error instanceof Error ? error.name : "UnknownError",
    });
    return json(
      {
        error: {
          code: "push_processing_failed",
          message: "Worship notifications could not be processed.",
        },
      },
      500,
    );
  }
}

export const GET = POST;
