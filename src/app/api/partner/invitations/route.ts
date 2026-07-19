import { bodyObject, json, partnerRoute, requireRouteActor } from "@/lib/partner/http";
import { createInvitation, listInvitations } from "@/lib/partner/service";

export const dynamic = "force-dynamic";

export const GET = partnerRoute(async (req, nullableActor) => {
  const ageGroupId = req.nextUrl.searchParams.get("ageGroupId") ?? undefined;
  return json(await listInvitations(requireRouteActor(nullableActor), ageGroupId));
}, { auth: true });

export const POST = partnerRoute(async (req, nullableActor) => {
  return json(await createInvitation(requireRouteActor(nullableActor), await bodyObject(req)), 201);
}, { auth: true, write: true });
