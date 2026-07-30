import type { NextRequest } from "next/server";
import { enrollmentTokenFromRequest, json, partnerRoute } from "@/lib/partner/http";
import { previewInvitation } from "@/lib/partner/service";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest, context: { params: Promise<{ key: string }> }) {
  const { key } = await context.params;
  return partnerRoute(async (request) => json(await previewInvitation(
    key,
    enrollmentTokenFromRequest(request),
  )))(req);
}
