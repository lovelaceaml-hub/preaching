import type { NextRequest } from "next/server";
import {
  json,
  partnerRoute,
  setPartnerEnrollmentCookie,
} from "@/lib/partner/http";
import { enforceAuthRateLimit } from "@/lib/partner/rate-limit";
import { acceptRecoveryLink } from "@/lib/partner/recovery";

export const dynamic = "force-dynamic";

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ token: string }> },
) {
  const { token } = await context.params;
  return partnerRoute(async (innerRequest) => {
    await enforceAuthRateLimit(innerRequest, "recovery_accept");
    const result = await acceptRecoveryLink(token);
    const response = json({ enrollmentRequired: true });
    setPartnerEnrollmentCookie(
      response,
      result.enrollment.token,
      result.enrollment.expiresAt,
    );
    return response;
  }, { write: true })(request);
}
