import type { NextRequest } from "next/server";
import {
  bodyObject,
  json,
  partnerRoute,
  requireRouteActor,
} from "@/lib/partner/http";
import { enforceAuthRateLimit } from "@/lib/partner/rate-limit";
import { startPhoneVerification } from "@/lib/partner/texting";
import { requireWorshipModule } from "@/lib/worship/http";

export const dynamic = "force-dynamic";

export const POST = partnerRoute(async (request: NextRequest, actor) => {
  await enforceAuthRateLimit(request, "phone_verify");
  const input = await bodyObject(request);
  return json(
    await startPhoneVerification(requireRouteActor(actor), input.phone),
    201,
  );
}, { auth: true, write: true, authorize: requireWorshipModule });
