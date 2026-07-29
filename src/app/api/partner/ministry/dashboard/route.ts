import { json, partnerRoute, requireRouteActor } from "@/lib/partner/http";
import { getMinistryDashboard } from "@/lib/partner/ministry-service";

export const dynamic = "force-dynamic";

export const GET = partnerRoute(async (_req, nullableActor) => {
  return json(await getMinistryDashboard(requireRouteActor(nullableActor)));
}, { auth: true });
