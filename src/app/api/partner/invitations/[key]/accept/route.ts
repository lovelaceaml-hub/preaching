import type { NextRequest } from "next/server";
import { bodyObject, json, partnerRoute, setPartnerEnrollmentCookie } from "@/lib/partner/http";
import { acceptInvitation } from "@/lib/partner/service";
import { enforceAuthRateLimit } from "@/lib/partner/rate-limit";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest, context: { params: Promise<{ key: string }> }) {
  const { key } = await context.params;
  return partnerRoute(async (request) => {
    await enforceAuthRateLimit(request, "invite_accept");
    const result = await acceptInvitation(key, await bodyObject(request));
    const response = json({
      membership: result.membership,
      placement: result.placement,
      enrollmentRequired: true,
    }, 201);
    setPartnerEnrollmentCookie(response, result.enrollment.token, result.enrollment.expiresAt);
    return response;
  }, { write: true })(req);
}
