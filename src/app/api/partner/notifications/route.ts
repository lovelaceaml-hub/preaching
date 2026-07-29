import { bodyObject, json, partnerRoute, requireRouteActor } from "@/lib/partner/http";
import { markNotificationsRead } from "@/lib/partner/service";

export const dynamic = "force-dynamic";

export const PATCH = partnerRoute(async (req, nullableActor) => {
  return json(
    await markNotificationsRead(
      requireRouteActor(nullableActor),
      await bodyObject(req),
    ),
  );
}, { auth: true, write: true });
