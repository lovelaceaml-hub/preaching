import { bodyObject, json, partnerRoute, requireRouteActor } from "@/lib/partner/http";
import {
  getMemberPreachingProfile,
  saveMemberPreachingProfile,
} from "@/lib/partner/member-preaching-service";

export const dynamic = "force-dynamic";

export const GET = partnerRoute(async (_req, nullableActor) => {
  return json(await getMemberPreachingProfile(requireRouteActor(nullableActor)));
}, { auth: true });

export const PUT = partnerRoute(async (req, nullableActor) => {
  return json(
    await saveMemberPreachingProfile(
      requireRouteActor(nullableActor),
      await bodyObject(req),
    ),
  );
}, { auth: true, write: true });
