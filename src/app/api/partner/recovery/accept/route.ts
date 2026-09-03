import type { NextRequest } from "next/server";
import { acceptRecoveryLink } from "@/lib/partner/recovery";
import {
  bodyObject,
  clearPartnerSessionCookie,
  json,
  partnerRoute,
  setPartnerEnrollmentCookie,
} from "@/lib/partner/http";
import { enforceAuthRateLimit } from "@/lib/partner/rate-limit";

export const dynamic = "force-dynamic";

/** Accept a body token and issue only a restricted enrollment cookie. */
export const POST = partnerRoute(async (request: NextRequest) => {
  const input = await bodyObject(request);
  await enforceAuthRateLimit(request, "recovery_accept");
  const token = typeof input.token === "string" ? input.token : "";
  const result = await acceptRecoveryLink(token);
  const response = json({ accepted: true, expiresAt: result.enrollment.expiresAt });
  clearPartnerSessionCookie(response);
  setPartnerEnrollmentCookie(response, result.enrollment.token, result.enrollment.expiresAt);
  return response;
}, { write: true, loadActor: false });
