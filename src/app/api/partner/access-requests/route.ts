import type { NextRequest } from "next/server";

import { submitAccessRequest } from "@/lib/partner/access-requests";
import { accountEmailRateLimitSubject } from "@/lib/partner/email-identity";
import { bodyObject, json, partnerRoute } from "@/lib/partner/http";
import { enforceAuthRateLimit, recordAuthOutcome } from "@/lib/partner/rate-limit";
import { frontDoorClosedResponse } from "@/lib/partner/front-door";
import { PartnerError } from "@/lib/partner/types";

export const dynamic = "force-dynamic";

/**
 * The front door: "I'm a member of LV Zion, please set me up."
 *
 * Open to anyone on the internet, so the reply is a constant and
 * `loadActor: false` keeps a stale or hostile cookie from having any bearing on
 * it. The limits are the plan's: five an hour from one address on the network,
 * twenty a day for one email address.
 *
 * Closed while public demo mode is on. `proxy.ts` only redirects PAGES; an API
 * route has to refuse for itself, or `curl` walks straight past the front door
 * the proxy believes it has shut.
 */
export const POST = partnerRoute(async (request: NextRequest) => {
  const closed = frontDoorClosedResponse();
  if (closed) return closed;
  const input = await bodyObject(request);
  // Unparseable input yields "", which the limiter skips — so one typo cannot
  // exhaust a shared bucket for the whole congregation. The per-IP rule holds.
  const subject = accountEmailRateLimitSubject(input.email);
  await enforceAuthRateLimit(request, "join_application", { subject });
  try {
    const result = await submitAccessRequest(input);
    await recordAuthOutcome(request, "join_application", "access_requested", {
      succeeded: true,
      subject,
    });
    return json(result);
  } catch (error) {
    await recordAuthOutcome(
      request,
      "join_application",
      error instanceof PartnerError ? error.code : "access_request_failed",
      { succeeded: false, subject },
    );
    throw error;
  }
}, { write: true, loadActor: false });
