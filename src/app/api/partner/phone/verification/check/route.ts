import type { NextRequest } from "next/server";
import {
  bodyObject,
  json,
  partnerRoute,
  requireRouteActor,
} from "@/lib/partner/http";
import { enforceAuthRateLimit } from "@/lib/partner/rate-limit";
import { completePhoneVerification } from "@/lib/partner/texting";

export const dynamic = "force-dynamic";

export const POST = partnerRoute(async (request: NextRequest, actor) => {
  await enforceAuthRateLimit(request, "phone_verify");
  return json(
    await completePhoneVerification(
      requireRouteActor(actor),
      await bodyObject(request),
    ),
  );
}, { auth: true, write: true });
