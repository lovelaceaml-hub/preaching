import type { NextRequest } from "next/server";
import { safeEqual } from "@/lib/partner/crypto";
import {
  isDriveBackupConfigured,
  runDailyCriticalBackup,
} from "@/lib/worship/backup";

export const dynamic = "force-dynamic";
// A nightly backup is a whole-database snapshot followed by Google Drive work
// whose slowest legs are untimed, so this route needs more than the 60s the
// other routes take. See `BACKUP_TRANSACTION_DEADLINE_MS`.
export const maxDuration = 120;

export async function GET(request: NextRequest) {
  const cronSecret = process.env.CRON_SECRET;
  const authorization = request.headers.get("authorization") ?? "";
  if (!cronSecret || !safeEqual(authorization, `Bearer ${cronSecret}`)) {
    return Response.json(
      { error: { code: "unauthorized", message: "Unauthorized." } },
      { status: 401, headers: { "Cache-Control": "private, no-store" } },
    );
  }
  // The Drive destination is optional on purpose. Checking it here keeps the
  // job from dumping and encrypting every critical table before discovering it
  // has nowhere to put the result, and keeps a deliberate non-configuration
  // from looking like a nightly failure.
  if (!isDriveBackupConfigured()) {
    return Response.json(
      {
        ok: true,
        skipped: "drive_not_configured",
        message:
          "No Google Drive destination is configured, so no encrypted backup was written.",
      },
      { headers: { "Cache-Control": "private, no-store" } },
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
