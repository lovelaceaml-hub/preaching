import type { NextRequest } from "next/server";
import {
  PARTNER_ENROLLMENT_COOKIE,
  bodyObject,
  clearPartnerEnrollmentCookie,
  json,
  partnerRoute,
  setPartnerSessionCookie,
} from "@/lib/partner/http";
import { verifyRegistration, webAuthnContext } from "@/lib/partner/passkeys";
import { enforceAuthRateLimit } from "@/lib/partner/rate-limit";

export const dynamic = "force-dynamic";

export const POST = partnerRoute(async (request: NextRequest) => {
  const input = await bodyObject(request);
  const credentialResponse = input.response && typeof input.response === "object"
    ? input.response as { id?: unknown }
    : {};
  await enforceAuthRateLimit(request, "passkey_verify", {
    credential: typeof credentialResponse.id === "string" ? credentialResponse.id : "invalid",
  });
  const enrollmentToken = request.cookies.get(PARTNER_ENROLLMENT_COOKIE)?.value;
  const result = await verifyRegistration(
    enrollmentToken,
    input.challenge,
    input.response,
    webAuthnContext(request.nextUrl.origin),
  );
  const response = json({ authenticated: true }, 201);
  setPartnerSessionCookie(response, result.session.token, result.session.expiresAt);
  clearPartnerEnrollmentCookie(response);
  return response;
}, { write: true });
