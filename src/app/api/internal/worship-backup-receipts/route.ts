import type { NextRequest } from "next/server";

import { bodyObject, json } from "@/lib/partner/http";
import { safeEqual } from "@/lib/partner/crypto";
import {
  ingestWorshipBackupReceipt,
  WORSHIP_BACKUP_RECEIPT_SECRET_ENV,
} from "@/lib/worship/backup-receipts";
import { PartnerError } from "@/lib/partner/types";
import { WorshipDataError } from "@/lib/worship/types";

export const dynamic = "force-dynamic";

function unauthorized() {
  return json(
    { error: { code: "unauthorized", message: "Unauthorized." } },
    401,
  );
}

export async function POST(request: NextRequest) {
  const configuredSecret = process.env[WORSHIP_BACKUP_RECEIPT_SECRET_ENV]?.trim();
  const authorization = request.headers.get("authorization") ?? "";
  if (
    !configuredSecret ||
    !safeEqual(authorization, `Bearer ${configuredSecret}`)
  ) {
    return unauthorized();
  }

  try {
    const result = await ingestWorshipBackupReceipt(await bodyObject(request));
    return json({
      ok: true,
      duplicate: result.duplicate,
      runId: result.receipt.runId,
      receivedAt: result.receipt.receivedAt,
    });
  } catch (error) {
    if (error instanceof PartnerError || error instanceof WorshipDataError) {
      return json(
        { error: { code: error.code, message: error.message } },
        error.status,
      );
    }
    console.error("worship_backup_receipt_ingest_failed", {
      name: error instanceof Error ? error.name : "UnknownError",
    });
    return json(
      {
        error: {
          code: "internal_error",
          message: "The backup receipt could not be recorded.",
        },
      },
      500,
    );
  }
}
