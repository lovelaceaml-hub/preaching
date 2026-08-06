import type { NextRequest } from "next/server";
import { verifyAccountPassword } from "@/lib/partner/email-auth";
import { accountEmailRateLimitSubject } from "@/lib/partner/email-identity";
import {
  bodyObject,
  json,
  partnerRoute,
  setPartnerSessionCookie,
} from "@/lib/partner/http";
import { enforceAuthRateLimit, recordAuthOutcome } from "@/lib/partner/rate-limit";
import { PartnerError } from "@/lib/partner/types";

export const dynamic = "force-dynamic";

/** Email + password sign-in. */
export const POST = partnerRoute(async (request: NextRequest) => {
  const input = await bodyObject(request);
  const subject = accountEmailRateLimitSubject(input.email);
  await enforceAuthRateLimit(request, "password_verify", { subject });
  try {
    const result = await verifyAccountPassword(input);
    await recordAuthOutcome(request, "password_verify", "password_verify_succeeded", {
      succeeded: true,
      subject,
    });
    const response = json({ authenticated: true });
    setPartnerSessionCookie(
      response,
      result.session.token,
      result.session.expiresAt,
    );
    return response;
  } catch (error) {
    await recordAuthOutcome(
      request,
      "password_verify",
      error instanceof PartnerError ? error.code : "password_verify_failed",
      { succeeded: false, subject },
    );
    throw error;
  }
}, { write: true, loadActor: false });
