import type { NextRequest } from "next/server";
import {
  bodyObject,
  json,
  partnerRoute,
  setPartnerSessionCookie,
} from "@/lib/partner/http";
import { verifyPersonalPin } from "@/lib/partner/pin-auth";
import { enforceAuthRateLimit, recordAuthOutcome } from "@/lib/partner/rate-limit";
import { normalizeUsername } from "@/lib/partner/usernames";
import { PartnerError } from "@/lib/partner/types";

export const dynamic = "force-dynamic";

export const POST = partnerRoute(async (request: NextRequest) => {
  const input = await bodyObject(request);
  const subject = normalizeUsername(
    typeof input.username === "string" ? input.username : "",
  ) || "invalid";
  await enforceAuthRateLimit(request, "pin_verify", { subject });
  try {
    const result = await verifyPersonalPin(input);
    await recordAuthOutcome(request, "pin_verify", "pin_verify_succeeded", {
      succeeded: true,
      subject,
    });
    const response = json({ authenticated: true, needsUsername: result.needsUsername });
    setPartnerSessionCookie(response, result.session.token, result.session.expiresAt);
    return response;
  } catch (error) {
    await recordAuthOutcome(
      request,
      "pin_verify",
      error instanceof PartnerError ? error.code : "pin_verify_failed",
      { succeeded: false, subject },
    );
    throw error;
  }
}, { write: true });
