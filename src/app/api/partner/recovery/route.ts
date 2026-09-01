import type { NextRequest } from "next/server";
import {
  bodyObject,
  json,
  partnerCurrentSessionRoute,
  requireRouteActor,
} from "@/lib/partner/http";
import { enforceAuthRateLimit } from "@/lib/partner/rate-limit";
import { issueRecoveryLink } from "@/lib/partner/recovery";
import { schedulePartnerOutboxProcessing } from "@/lib/partner/outbox";

export const dynamic = "force-dynamic";

export const POST = partnerCurrentSessionRoute(async (request: NextRequest, actor) => {
  const routeActor = requireRouteActor(actor);
  const input = await bodyObject(request);
  await enforceAuthRateLimit(request, "recovery_issue", {
    subject: typeof input.userId === "string" ? input.userId : "invalid",
    issuer: routeActor.user.id,
  });
  const result = await issueRecoveryLink(routeActor, input);
  schedulePartnerOutboxProcessing();
  return json(result, 201);
}, { write: true });
