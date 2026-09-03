import type { NextRequest } from "next/server";
import { openSignup } from "@/lib/partner/account-password";
import { signupRateLimitSubject } from "@/lib/partner/email-identity";
import {
  bodyObject,
  json,
  partnerRoute,
  setPartnerSessionCookie,
} from "@/lib/partner/http";
import { enforceAuthRateLimit, recordAuthOutcome } from "@/lib/partner/rate-limit";
import { PartnerError } from "@/lib/partner/types";
import { schedulePartnerOutboxProcessing } from "@/lib/partner/outbox";

export const dynamic = "force-dynamic";

/**
 * Open sign-up: email + username + password → an account with no permissions
 * and a signed-in session. Mail goes out AFTER this response (never on the
 * response path), so neither the reply body, its status, nor its timing says
 * whether the address belongs to anybody.
 *
 * The rate-limit subject is bucketed on the DELIVERABLE mailbox rather than the
 * address as typed, so `victim+1@…` through `victim+30@…` cannot each buy their
 * own bucket and turn this form into a mail-bomb aimed at one inbox.
 */
export const POST = partnerRoute(async (request: NextRequest) => {
  const input = await bodyObject(request);
  const subject = signupRateLimitSubject(input.email);
  await enforceAuthRateLimit(request, "signup", { subject });
  try {
    const result = await openSignup(input);
    schedulePartnerOutboxProcessing();
    await recordAuthOutcome(request, "signup", "signup_succeeded", {
      succeeded: true,
      userId: result.userId,
      subject,
    });
    const response = json({ authenticated: true, verificationPending: true }, 201);
    setPartnerSessionCookie(
      response,
      result.session.token,
      result.session.expiresAt,
    );
    return response;
  } catch (error) {
    await recordAuthOutcome(
      request,
      "signup",
      error instanceof PartnerError ? error.code : "signup_failed",
      { succeeded: false, subject },
    );
    throw error;
  }
}, { write: true, loadActor: false });
