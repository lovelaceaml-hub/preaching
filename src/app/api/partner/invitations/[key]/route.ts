import type { NextRequest } from "next/server";
import { json, PARTNER_ENROLLMENT_COOKIE, partnerRoute } from "@/lib/partner/http";
import { previewInvitation } from "@/lib/partner/service";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest, context: { params: Promise<{ key: string }> }) {
  const { key } = await context.params;
  return partnerRoute(async (request) => json(await previewInvitation(
    key,
    request.cookies.get(PARTNER_ENROLLMENT_COOKIE)?.value,
  )))(req);
}
