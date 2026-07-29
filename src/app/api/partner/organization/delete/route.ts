import { bodyObject, json, partnerRoute, requireRouteActor } from "@/lib/partner/http";
import { deleteOrganization } from "@/lib/partner/service";

export const dynamic = "force-dynamic";

export const DELETE = partnerRoute(async (request, nullableActor) => {
  return json(await deleteOrganization(
    requireRouteActor(nullableActor),
    await bodyObject(request),
  ));
}, { auth: true, write: true });
