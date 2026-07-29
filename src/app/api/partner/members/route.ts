import { json, partnerRoute, requireRouteActor } from "@/lib/partner/http";
import { getMembers } from "@/lib/partner/service";
import { PartnerError } from "@/lib/partner/types";

export const dynamic = "force-dynamic";

export const GET = partnerRoute(async (req, nullableActor) => {
  const ageGroupId = req.nextUrl.searchParams.get("ageGroupId");
  if (!ageGroupId) throw new PartnerError("invalid_request", "Age group is required.");
  return json(await getMembers(requireRouteActor(nullableActor), {
    ageGroupId,
    groupId: req.nextUrl.searchParams.get("groupId") ?? undefined,
    unitId: req.nextUrl.searchParams.get("unitId") ?? undefined,
    includeInactive: req.nextUrl.searchParams.get("includeInactive") === "1",
    fullIdentity: req.nextUrl.searchParams.get("identity") === "selection",
  }));
}, { auth: true });
