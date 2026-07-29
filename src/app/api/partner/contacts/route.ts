import { bodyObject, json, partnerRoute, requireRouteActor } from "@/lib/partner/http";
import {
  createMinistryContact,
  listMinistryContacts,
} from "@/lib/partner/ministry-service";

export const dynamic = "force-dynamic";

export const GET = partnerRoute(async (req, nullableActor) => {
  const view = req.nextUrl.searchParams.get("view") ?? undefined;
  return json(await listMinistryContacts(requireRouteActor(nullableActor), { view }));
}, { auth: true });

export const POST = partnerRoute(async (req, nullableActor) => {
  return json(
    await createMinistryContact(requireRouteActor(nullableActor), await bodyObject(req)),
    201,
  );
}, { auth: true, write: true });
