import type { NextRequest } from "next/server";
import { approveOldEmailChange } from "@/lib/partner/email-auth";
import { bodyObject, json, partnerRoute } from "@/lib/partner/http";
import { enforceAuthRateLimit } from "@/lib/partner/rate-limit";
import { schedulePartnerOutboxProcessing } from "@/lib/partner/outbox";

export const dynamic = "force-dynamic";

export const POST = partnerRoute(async (request: NextRequest) => {
  const input = await bodyObject(request);
  await enforceAuthRateLimit(request, "email_change");
  const result = await approveOldEmailChange(input);
  schedulePartnerOutboxProcessing();
  return json(result);
}, { write: true, loadActor: false });
