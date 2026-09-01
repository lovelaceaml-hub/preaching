import type { NextRequest } from "next/server";
import { cancelAccountEmailChange } from "@/lib/partner/email-auth";
import { json, partnerRoute, requireRouteActor } from "@/lib/partner/http";
import { enforceAuthRateLimit } from "@/lib/partner/rate-limit";

export const dynamic = "force-dynamic";

export const POST = partnerRoute(async (request: NextRequest, actor) => {
  const routeActor = requireRouteActor(actor);
  await enforceAuthRateLimit(request, "email_change", { subject: routeActor.user.id });
  return json(await cancelAccountEmailChange(routeActor));
}, { auth: true, write: true });
