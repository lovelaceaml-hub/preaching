import type { NextRequest } from "next/server";
import { requestEmailAuthLink } from "@/lib/partner/email-auth";
import { accountEmailRateLimitSubject } from "@/lib/partner/email-identity";
import { bodyObject, json, partnerRoute } from "@/lib/partner/http";
import { enforceAuthRateLimit, recordAuthOutcome } from "@/lib/partner/rate-limit";
import { PartnerError } from "@/lib/partner/types";

export const dynamic = "force-dynamic";

/**
 * "Email me a link" — for signing in, for setting a new password, and for
 * recovering an account whose passkey is gone.
 *
 * Open to anyone, so the reply is a constant. `loadActor: false` keeps a stale
 * or hostile cookie from having any bearing on it.
 */
export const POST = partnerRoute(async (request: NextRequest) => {
  const input = await bodyObject(request);
  const subject = accountEmailRateLimitSubject(input.email);
  await enforceAuthRateLimit(request, "email_link_request", { subject });
  try {
    const result = await requestEmailAuthLink(input);
    await recordAuthOutcome(request, "email_link_request", "email_link_requested", {
      succeeded: true,
      subject,
    });
    return json(result);
  } catch (error) {
    await recordAuthOutcome(
      request,
      "email_link_request",
      error instanceof PartnerError ? error.code : "email_link_request_failed",
      { succeeded: false, subject },
    );
    throw error;
  }
}, { write: true, loadActor: false });
