import { clearPartnerSessionCookie, json, partnerRoute, requireRouteActor } from "@/lib/partner/http";
import { revokeSession } from "@/lib/partner/service";

export const dynamic = "force-dynamic";

export const POST = partnerRoute(async (_req, nullableActor) => {
  const actor = requireRouteActor(nullableActor);
  await revokeSession(actor.sessionId);
  const response = json({ ok: true });
  clearPartnerSessionCookie(response);
  return response;
}, { auth: true, write: true });
