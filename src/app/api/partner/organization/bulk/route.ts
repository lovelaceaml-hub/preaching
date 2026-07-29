import {
  bodyObject,
  json,
  partnerRoute,
  requireRouteActor,
} from "@/lib/partner/http";
import { createOrganizationBulk } from "@/lib/partner/service";

export const dynamic = "force-dynamic";

export const POST = partnerRoute(async (request, nullableActor) => {
  const result = await createOrganizationBulk(
    requireRouteActor(nullableActor),
    await bodyObject(request),
  );
  return json(result, 201);
}, { auth: true, write: true });
