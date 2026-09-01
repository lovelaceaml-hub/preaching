import type { NextRequest } from "next/server";
import { signInWithPassword } from "@/lib/partner/account-password-signin";
import { signInIdentifierRateLimitSubject } from "@/lib/partner/email-identity";
import {
  bodyObject,
  json,
  partnerRoute,
  setPartnerSessionCookie,
} from "@/lib/partner/http";
import { enforceAuthRateLimit, recordAuthOutcome } from "@/lib/partner/rate-limit";
import { PartnerError } from "@/lib/partner/types";

export const dynamic = "force-dynamic";

/**
 * The one sign-in: username or email, plus password.
 *
 * `loadActor: false` matters twice over here. A stale cookie must have no
 * bearing on the attempt — and it keeps the wrapper's session-renewal step out
 * of a response whose whole point is the NEW session cookie the handler sets.
 */
export const POST = partnerRoute(async (request: NextRequest) => {
  const input = await bodyObject(request);
  const subject = signInIdentifierRateLimitSubject(input.identifier);
  await enforceAuthRateLimit(request, "password_verify", { subject });
  try {
    const result = await signInWithPassword(input);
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
