import { bodyObject, json, partnerRoute, requireRouteActor } from "@/lib/partner/http";
import { setAvailability } from "@/lib/partner/service";

export const dynamic = "force-dynamic";

export const PUT = partnerRoute(async (req, nullableActor) => {
  return json(await setAvailability(requireRouteActor(nullableActor), await bodyObject(req)));
}, { auth: true, write: true });
