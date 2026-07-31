import { NextRequest, NextResponse } from "next/server";

import { safeEqual } from "@/lib/partner/crypto";
import { runLvZionMaintenance } from "@/lib/worship/retention-worker";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: NextRequest): Promise<NextResponse> {
  const cronSecret = process.env.CRON_SECRET;
  const authorization = request.headers.get("authorization") ?? "";
  if (!cronSecret || !safeEqual(authorization, `Bearer ${cronSecret}`)) {
    return NextResponse.json(
      { error: { code: "not_found", message: "Not found." } },
      { status: 404 },
    );
  }

  try {
    const result = await runLvZionMaintenance();
    return NextResponse.json(
      { ok: true, result },
      {
        headers: {
          "Cache-Control": "private, no-store, max-age=0",
        },
      },
    );
  } catch (error) {
    console.error("lv_zion_maintenance_failed", {
      name: error instanceof Error ? error.name : "UnknownError",
    });
    return NextResponse.json(
      {
        error: {
          code: "maintenance_failed",
          message: "LV Zion maintenance could not be completed.",
        },
      },
      {
        status: 500,
        headers: {
          "Cache-Control": "private, no-store, max-age=0",
        },
      },
    );
  }
}
