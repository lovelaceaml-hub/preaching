import type { NextRequest } from "next/server";
import { json, partnerCurrentSessionRoute } from "@/lib/partner/http";

export const dynamic = "force-dynamic";

export async function DELETE(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  await context.params;
  return partnerCurrentSessionRoute(async () => json({
    error: {
      code: "permanent_deletion_retired",
      message: "Permanent deletion is retired. Use the Administrator account workflow for a non-destructive review.",
    },
  }, 410), { write: true })(request);
}
