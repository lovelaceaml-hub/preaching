import type { NextRequest } from "next/server";
import { bodyObject, json, partnerRoute, setPartnerEnrollmentCookie } from "@/lib/partner/http";
import { acceptInvitation } from "@/lib/partner/service";
import { enforceAuthRateLimit } from "@/lib/partner/rate-limit";
import { PartnerError } from "@/lib/partner/types";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest, context: { params: Promise<{ key: string }> }) {
  const { key } = await context.params;
  return partnerRoute(async (request, actor) => {
    await enforceAuthRateLimit(request, "invite_accept");
    if (actor) {
      throw new PartnerError(
        "existing_account",
        "You are already signed in. Ask a leader to change your placement instead of accepting another invitation.",
        409,
      );
    }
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
