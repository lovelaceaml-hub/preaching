import type { NextRequest } from "next/server";
import { completeEnrollmentWithPassword } from "@/lib/partner/enrollment";
import {
  bodyObject,
  clearPartnerEnrollmentCookie,
  clearPartnerSessionCookie,
  enrollmentTokenFromRequest,
  json,
  partnerRoute,
  setPartnerSessionCookie,
} from "@/lib/partner/http";
import { enforceAuthRateLimit, recordAuthOutcome } from "@/lib/partner/rate-limit";
import { PartnerError } from "@/lib/partner/types";
import { schedulePartnerOutboxProcessing } from "@/lib/partner/outbox";

export const dynamic = "force-dynamic";

/**
 * Finishes an invitation, recovery, or bootstrap enrollment: choose a username
 * (where the flow creates one) and a password, and come out signed in. This is
 * what /api/partner/auth/pin/setup used to be, under the simple sign-in rules.
 */
export const POST = partnerRoute(async (request: NextRequest) => {
  const input = await bodyObject(request);
  await enforceAuthRateLimit(request, "password_setup");
  try {
    const result = await completeEnrollmentWithPassword(
      input,
      enrollmentTokenFromRequest(request),
    );
    schedulePartnerOutboxProcessing();
    await recordAuthOutcome(request, "password_setup", "enrollment_completed", {
      succeeded: true,
    });
    const response = json({
      authenticated: result.authenticated,
      signInRequired: result.signInRequired,
    }, 201);
    if (result.session) {
      setPartnerSessionCookie(response, result.session.token, result.session.expiresAt);
    } else {
      clearPartnerSessionCookie(response);
    }
    clearPartnerEnrollmentCookie(response);
    return response;
  } catch (error) {
    await recordAuthOutcome(
      request,
      "password_setup",
      error instanceof PartnerError ? error.code : "enrollment_failed",
      { succeeded: false },
    );
    throw error;
  }
}, { write: true, loadActor: false });
