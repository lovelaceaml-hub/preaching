import type { NextRequest } from "next/server";
import {
  bodyObject,
  json,
  partnerRoute,
  requireRouteActor,
} from "@/lib/partner/http";
import { enforceAuthRateLimit } from "@/lib/partner/rate-limit";
import { issueRecoveryLink } from "@/lib/partner/recovery";

export const dynamic = "force-dynamic";

export const POST = partnerRoute(async (request: NextRequest, actor) => {
  const routeActor = requireRouteActor(actor);
  const input = await bodyObject(request);
  await enforceAuthRateLimit(request, "recovery_issue", {
    subject: typeof input.userId === "string" ? input.userId : "invalid",
    issuer: routeActor.user.id,
  });
  return json(await issueRecoveryLink(routeActor, input), 201);
}, { auth: true, write: true });
