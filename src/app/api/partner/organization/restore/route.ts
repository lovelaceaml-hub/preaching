import { bodyObject, json, partnerRoute, requireRouteActor } from "@/lib/partner/http";
import { setOrganizationArchived } from "@/lib/partner/service";

export const dynamic = "force-dynamic";

export const POST = partnerRoute(async (req, nullableActor) => {
  return json(await setOrganizationArchived(requireRouteActor(nullableActor), await bodyObject(req), false));
}, { auth: true, write: true });
