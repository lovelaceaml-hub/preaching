import { json, partnerRoute, requireRouteActor } from "@/lib/partner/http";
import { actorDto } from "@/lib/partner/service";

export const dynamic = "force-dynamic";

export const GET = partnerRoute(async (_req, nullableActor) => json(
  await actorDto(requireRouteActor(nullableActor)),
), { auth: true });
