import { bodyObject, json, partnerRoute, requireRouteActor } from "@/lib/partner/http";
import { createAssignment } from "@/lib/partner/service";

export const dynamic = "force-dynamic";

export const POST = partnerRoute(async (req, nullableActor) => {
  return json(await createAssignment(requireRouteActor(nullableActor), await bodyObject(req)), 201);
}, { auth: true, write: true });
