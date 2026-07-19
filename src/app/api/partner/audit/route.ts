import { json, partnerRoute, requireRouteActor } from "@/lib/partner/http";
import { getAudit } from "@/lib/partner/service";

export const dynamic = "force-dynamic";

export const GET = partnerRoute(async (req, nullableActor) => {
  const ageGroupId = req.nextUrl.searchParams.get("ageGroupId") ?? undefined;
  const limit = Number(req.nextUrl.searchParams.get("limit") ?? 50);
  return json(await getAudit(requireRouteActor(nullableActor), ageGroupId, limit));
}, { auth: true });
