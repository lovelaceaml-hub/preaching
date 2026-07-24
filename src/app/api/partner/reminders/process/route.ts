import type { NextRequest } from "next/server";
import { json } from "@/lib/partner/http";
import { safeEqual } from "@/lib/partner/crypto";
import { processReminderJobs } from "@/lib/partner/texting";

export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  const configured = process.env.CRON_SECRET;
  const supplied = request.headers.get("authorization")?.replace(/^Bearer\s+/i, "") ?? "";
  if (!configured || !safeEqual(configured, supplied)) {
    return json({ error: { code: "unauthorized", message: "Unauthorized." } }, 401);
  }
  return json(await processReminderJobs(request.nextUrl.origin));
}

export const GET = POST;
