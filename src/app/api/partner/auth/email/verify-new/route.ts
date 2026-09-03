import type { NextRequest } from "next/server";
import { verifyNewEmailChange } from "@/lib/partner/email-auth";
import { bodyObject, clearPartnerSessionCookie, json, partnerRoute } from "@/lib/partner/http";
import { enforceAuthRateLimit } from "@/lib/partner/rate-limit";
import { schedulePartnerOutboxProcessing } from "@/lib/partner/outbox";

export const dynamic = "force-dynamic";

export const POST = partnerRoute(async (request: NextRequest) => {
  const input = await bodyObject(request);
  await enforceAuthRateLimit(request, "email_change");
  const result = await verifyNewEmailChange(input);
  schedulePartnerOutboxProcessing();
  const response = json(result);
  clearPartnerSessionCookie(response);
  return response;
}, { write: true, loadActor: false });
