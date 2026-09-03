import type { NextRequest } from "next/server";
import { consumeEmailAuthToken } from "@/lib/partner/email-auth";
import {
  bodyObject,
  clearPartnerEnrollmentCookie,
  clearPartnerSessionCookie,
  json,
  partnerRoute,
  setPartnerSessionCookie,
  setPartnerEnrollmentCookie,
} from "@/lib/partner/http";
import { enforceAuthRateLimit, recordAuthOutcome } from "@/lib/partner/rate-limit";
import { PartnerError } from "@/lib/partner/types";
import { schedulePartnerOutboxProcessing } from "@/lib/partner/outbox";

export const dynamic = "force-dynamic";

/** Spends an emailed link. Password reset links only mint restricted enrollment. */
export const POST = partnerRoute(async (request: NextRequest) => {
  const input = await bodyObject(request);
  await enforceAuthRateLimit(request, "email_link_consume");
  try {
    const result = await consumeEmailAuthToken(input);
    schedulePartnerOutboxProcessing();
    await recordAuthOutcome(
      request,
      "email_link_consume",
      `email_${result.purpose}_consumed`,
      { succeeded: true },
    );
    const passwordReset = result.purpose === "password_reset";
    const response = json({
      purpose: result.purpose,
      authenticated: passwordReset ? false : result.authenticated ?? Boolean(result.session),
      ...(passwordReset || result.signInRequired !== undefined
        ? { signInRequired: passwordReset || result.signInRequired }
        : {}),
      emailMasked: result.emailMasked ?? null,
      ...(result.enrollment ? { enrollmentExpiresAt: result.enrollment.expiresAt } : {}),
    });
    if (passwordReset || result.signInRequired) {
      clearPartnerSessionCookie(response);
      if (passwordReset && result.enrollment) {
        setPartnerEnrollmentCookie(response, result.enrollment.token, result.enrollment.expiresAt);
      }
    }
    if (result.session && !passwordReset) {
      setPartnerSessionCookie(
        response,
        result.session.token,
        result.session.expiresAt,
      );
      clearPartnerEnrollmentCookie(response);
    }
    return response;
  } catch (error) {
    await recordAuthOutcome(
      request,
      "email_link_consume",
      error instanceof PartnerError ? error.code : "email_link_consume_failed",
      { succeeded: false },
    );
    throw error;
  }
}, { write: true, loadActor: false });
