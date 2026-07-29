import { bodyObject, json, partnerRoute, requireRouteActor } from "@/lib/partner/http";
import { createReusableJoinLink } from "@/lib/partner/join-link-service";

export const dynamic = "force-dynamic";

export const POST = partnerRoute(async (req, nullableActor) => {
  return json(
    await createReusableJoinLink(
      requireRouteActor(nullableActor),
      await bodyObject(req),
    ),
    201,
  );
}, { auth: true, write: true });
