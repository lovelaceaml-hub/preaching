import type { NextRequest } from "next/server";
import { consumeEmailAuthToken } from "@/lib/partner/email-auth";
import {
  bodyObject,
  clearPartnerEnrollmentCookie,
  json,
  partnerRoute,
  setPartnerEnrollmentCookie,
  setPartnerSessionCookie,
} from "@/lib/partner/http";
import { enforceAuthRateLimit, recordAuthOutcome } from "@/lib/partner/rate-limit";
import { PartnerError } from "@/lib/partner/types";

export const dynamic = "force-dynamic";

export const POST = partnerRoute(async (request: NextRequest) => {
  const input = await bodyObject(request);
  await enforceAuthRateLimit(request, "email_link_consume");
  try {
    const result = await consumeEmailAuthToken(input);
    await recordAuthOutcome(
      request,
      "email_link_consume",
      `email_${result.purpose}_consumed`,
      { succeeded: true },
    );
    const response = json({
      purpose: result.purpose,
      authenticated: Boolean(result.session),
      enrollmentRequired: Boolean(result.enrollment),
      emailMasked: result.emailMasked ?? null,
    });
    if (result.session) {
      setPartnerSessionCookie(
        response,
        result.session.token,
        result.session.expiresAt,
      );
      clearPartnerEnrollmentCookie(response);
    }
    if (result.enrollment) {
      setPartnerEnrollmentCookie(
        response,
        result.enrollment.token,
        result.enrollment.expiresAt,
      );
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
