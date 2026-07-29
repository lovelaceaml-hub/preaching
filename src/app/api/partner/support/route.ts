import { bodyObject, json, partnerRoute, requireRouteActor } from "@/lib/partner/http";
import {
  createSupportRequest,
  listSupportRequests,
  setSupportNotificationEmail,
} from "@/lib/partner/support";
import { enforceAuthRateLimit } from "@/lib/partner/rate-limit";

export const dynamic = "force-dynamic";

export const POST = partnerRoute(async (request, actor) => {
  await enforceAuthRateLimit(request, "support_request");
  return json(await createSupportRequest(
    actor,
    await bodyObject(request),
    request.headers.get("idempotency-key") ?? undefined,
  ), 201);
}, { write: true });

export const GET = partnerRoute(async (_request, actor) => {
  return json(await listSupportRequests(requireRouteActor(actor)));
}, { auth: true });

export const PATCH = partnerRoute(async (request, actor) => {
  return json(await setSupportNotificationEmail(
    requireRouteActor(actor),
    await bodyObject(request),
  ));
}, { auth: true, write: true });
