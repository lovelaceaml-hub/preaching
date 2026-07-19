import { json, partnerRoute, requireRouteActor } from "@/lib/partner/http";
import { getCalendar } from "@/lib/partner/service";
import { PartnerError } from "@/lib/partner/types";

export const dynamic = "force-dynamic";

export const GET = partnerRoute(async (req, nullableActor) => {
  const ageGroupId = req.nextUrl.searchParams.get("ageGroupId");
  const from = req.nextUrl.searchParams.get("from");
  const to = req.nextUrl.searchParams.get("to");
  if (!ageGroupId || !from || !to) throw new PartnerError("invalid_request", "Age group, from, and to are required.");
  return json(await getCalendar(requireRouteActor(nullableActor), { ageGroupId, from, to }));
}, { auth: true });
