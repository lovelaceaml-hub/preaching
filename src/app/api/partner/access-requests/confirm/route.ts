import type { NextRequest } from "next/server";

import { confirmAccessRequest } from "@/lib/partner/access-requests";
import { frontDoorClosedResponse } from "@/lib/partner/front-door";
import { bodyObject, json, partnerRoute } from "@/lib/partner/http";
import { enforceAuthRateLimit, recordAuthOutcome } from "@/lib/partner/rate-limit";
import { PartnerError } from "@/lib/partner/types";

export const dynamic = "force-dynamic";

/**
 * Spends the confirmation link from the request-access email.
 *
 * The token arrives in the POST body, having been read out of the URL fragment
 * by the page — so it never reaches a request log, a proxy, or a Referer
 * header. Every failure answers the same sentence, so this cannot be used to
 * tell an expired token from one that never existed.
 *
 * Limited as `email_link_consume`, NOT as `join_application`. Opening a link is
 * not asking for something: it fires automatically on page load, a mail
 * scanner may fire it first, and a reload fires it again. On church WiFi —
 * where the whole congregation shares one address — the five-an-hour
 * submission ceiling would have told the fifth person to open their email that
 * their link "did not work". The real defence here is 256 bits of token, not a
 * counter.
 */
export const POST = partnerRoute(async (request: NextRequest) => {
  const closed = frontDoorClosedResponse();
  if (closed) return closed;
  await enforceAuthRateLimit(request, "email_link_consume");
  const input = await bodyObject(request);
  try {
    const result = await confirmAccessRequest(input);
    await recordAuthOutcome(request, "email_link_consume", "access_request_confirmed", {
      succeeded: true,
    });
    return json(result);
  } catch (error) {
    await recordAuthOutcome(
      request,
      "email_link_consume",
      error instanceof PartnerError ? error.code : "access_request_confirm_failed",
      { succeeded: false },
    );
    throw error;
  }
}, { write: true, loadActor: false });
