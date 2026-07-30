import type { NextRequest } from "next/server";
import { runDailyCriticalBackup } from "@/lib/worship/backup";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET(request: NextRequest) {
  const cronSecret = process.env.CRON_SECRET;
  const authorization = request.headers.get("authorization");
  if (!cronSecret || authorization !== `Bearer ${cronSecret}`) {
    return Response.json(
      { error: { code: "unauthorized", message: "Unauthorized." } },
      { status: 401, headers: { "Cache-Control": "private, no-store" } },
    );
  }
  try {
    const result = await runDailyCriticalBackup();
    return Response.json(
      {
        ok: true,
        backedUpTables: result.tableCount,
        deletedExpiredBackups: result.deletedExpiredBackups,
      },
      { headers: { "Cache-Control": "private, no-store" } },
    );
  } catch (error) {
    console.error("lv_zion_backup_failed", {
      name: error instanceof Error ? error.name : "UnknownError",
    });
    return Response.json(
      {
        error: {
          code: "backup_failed",
          message: "The encrypted backup did not complete.",
        },
      },
      { status: 500, headers: { "Cache-Control": "private, no-store" } },
    );
  }
}
