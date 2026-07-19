import { bodyObject, json, partnerRoute, requireRouteActor } from "@/lib/partner/http";
import { createOrganization, getOrganization, updateOrganization } from "@/lib/partner/service";

export const dynamic = "force-dynamic";

export const GET = partnerRoute(async (req, nullableActor) => {
  const actor = requireRouteActor(nullableActor);
  const ageGroupId = req.nextUrl.searchParams.get("ageGroupId") ?? undefined;
  const includeArchived = req.nextUrl.searchParams.get("includeArchived") === "1";
  return json(await getOrganization(actor, ageGroupId, includeArchived));
}, { auth: true });

export const POST = partnerRoute(async (req, nullableActor) => {
  const actor = requireRouteActor(nullableActor);
  return json(await createOrganization(actor, await bodyObject(req)), 201);
}, { auth: true, write: true });

export const PATCH = partnerRoute(async (req, nullableActor) => {
  const actor = requireRouteActor(nullableActor);
  return json(await updateOrganization(actor, await bodyObject(req)));
}, { auth: true, write: true });
