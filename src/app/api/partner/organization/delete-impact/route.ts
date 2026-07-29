import { bodyObject, json, partnerRoute, requireRouteActor } from "@/lib/partner/http";
import { previewOrganizationDelete } from "@/lib/partner/service";

export const dynamic = "force-dynamic";

export const POST = partnerRoute(async (request, nullableActor) => {
  return json(await previewOrganizationDelete(
    requireRouteActor(nullableActor),
    await bodyObject(request),
  ));
}, { auth: true, write: true });
