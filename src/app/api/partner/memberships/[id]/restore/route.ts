import type { NextRequest } from "next/server";
import { json, partnerCurrentSessionRoute } from "@/lib/partner/http";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest, context: { params: Promise<{ id: string }> }) {
  await context.params;
  return partnerCurrentSessionRoute(async () => json({
    error: {
      code: "membership_lifecycle_retired",
      message: "Membership status changes are moving to the Administrator account workflow. No change was made.",
    },
  }, 410), { write: true })(req);
}
