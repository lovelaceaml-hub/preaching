import type { NextRequest } from "next/server";
import {
  bodyObject,
  clearPartnerEnrollmentCookie,
  enrollmentTokenFromRequest,
  json,
  partnerRoute,
  setPartnerSessionCookie,
} from "@/lib/partner/http";
import { pinStatus, setPersonalPin } from "@/lib/partner/pin-auth";
import { enforceAuthRateLimit, recordAuthOutcome } from "@/lib/partner/rate-limit";
import { requireRecentAuthentication } from "@/lib/partner/reauth";
import { PartnerError } from "@/lib/partner/types";

export const dynamic = "force-dynamic";

export const POST = partnerRoute(async (request: NextRequest, actor) => {
  const input = await bodyObject(request);
  const enrollmentToken = enrollmentTokenFromRequest(request);
  const subject = actor?.user.id ?? enrollmentToken ?? "missing-enrollment";
  await enforceAuthRateLimit(request, "pin_setup", { subject });
  try {
    if (actor && (await pinStatus(actor)).hasPin) {
      await requireRecentAuthentication(actor, "changing your personal PIN");
    }
    const result = await setPersonalPin(
      input,
      actor,
      enrollmentToken,
    );
    await recordAuthOutcome(request, "pin_setup", "pin_setup_succeeded", {
      succeeded: true,
      userId: actor?.user.id,
      subject,
    });
    const response = json({
      authenticated: true,
      hasPin: true,
      requiresPasskey: result.requiresPasskey,
    }, 201);
    setPartnerSessionCookie(response, result.session.token, result.session.expiresAt);
    clearPartnerEnrollmentCookie(response);
    return response;
  } catch (error) {
    await recordAuthOutcome(
      request,
      "pin_setup",
      error instanceof PartnerError ? error.code : "pin_setup_failed",
      { succeeded: false, userId: actor?.user.id, subject },
    );
    throw error;
  }
}, { write: true });
