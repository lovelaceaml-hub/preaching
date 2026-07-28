import { json, partnerRoute, requireRouteActor } from "@/lib/partner/http";
import { pinStatus } from "@/lib/partner/pin-auth";

export const dynamic = "force-dynamic";

export const GET = partnerRoute(
  async (_request, actor) => json(await pinStatus(requireRouteActor(actor))),
  { auth: true },
);
