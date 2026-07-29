import {
  bodyObject,
  json,
  partnerRoute,
  requireRouteActor,
} from "@/lib/partner/http";
import { setUsername } from "@/lib/partner/pin-auth";

export const dynamic = "force-dynamic";

export const PUT = partnerRoute(async (request, nullableActor) => {
  const actor = requireRouteActor(nullableActor);
  const input = await bodyObject(request);
  return json(await setUsername(actor, input.username));
}, { auth: true, write: true });
