import { json, partnerRoute, requireRouteActor } from "@/lib/partner/http";
import { listReusableJoinApplications } from "@/lib/partner/join-link-service";

export const dynamic = "force-dynamic";

export const GET = partnerRoute(async (_req, nullableActor) => {
  return json(
    await listReusableJoinApplications(requireRouteActor(nullableActor)),
  );
}, { auth: true });
