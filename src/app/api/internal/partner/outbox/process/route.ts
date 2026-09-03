import type { NextRequest } from "next/server";
import { safeEqual } from "@/lib/partner/crypto";
import { json } from "@/lib/partner/http";
import { processPartnerOutboxBatch } from "@/lib/partner/outbox";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function POST(request: NextRequest) {
  const configured = process.env.CRON_SECRET ?? "";
  const supplied = request.headers.get("authorization")?.replace(/^Bearer\s+/i, "") ?? "";
  if (!configured || !safeEqual(configured, supplied)) {
    return json({ error: { code: "not_found", message: "Not found." } }, 404);
  }
  try {
    const result = await processPartnerOutboxBatch({ maxRows: 25, timeBudgetMs: 60_000 });
    return json({ ok: true, ...result });
  } catch (error) {
    console.error("partner_outbox_processing_failed", { name: error instanceof Error ? error.name : "UnknownError" });
    return json({ error: { code: "outbox_processing_failed", message: "Email delivery could not be processed." } }, 500);
  }
}

export const GET = POST;
