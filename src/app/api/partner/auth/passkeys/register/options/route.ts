import type { NextRequest } from "next/server";
import {
  PARTNER_ENROLLMENT_COOKIE,
  json,
  partnerRoute,
} from "@/lib/partner/http";
import { registrationOptions, webAuthnContext } from "@/lib/partner/passkeys";
import { enforceAuthRateLimit } from "@/lib/partner/rate-limit";

export const dynamic = "force-dynamic";

export const POST = partnerRoute(async (request: NextRequest) => {
  await enforceAuthRateLimit(request, "passkey_options");
  const enrollmentToken = request.cookies.get(PARTNER_ENROLLMENT_COOKIE)?.value;
  return json(
    await registrationOptions(enrollmentToken, webAuthnContext(request.nextUrl.origin)),
  );
}, { write: true });
