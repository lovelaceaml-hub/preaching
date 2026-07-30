import {
  json,
  partnerRoute,
  requireRouteActor,
  setPartnerEnrollmentCookie,
} from "@/lib/partner/http";
import { createEnrollmentSession } from "@/lib/partner/passkeys";
import { getPartnerDb } from "@/lib/partner/db";
import { requireRecentAuthentication } from "@/lib/partner/reauth";

export const dynamic = "force-dynamic";

export const POST = partnerRoute(async (_request, actor) => {
  const routeActor = requireRouteActor(actor);
  await requireRecentAuthentication(routeActor, "adding Face ID or fingerprint");
  const enrollment = await createEnrollmentSession(
    getPartnerDb(),
    routeActor.user.id,
    "bootstrap",
  );
  const response = json({ enrollmentRequired: true }, 201);
  setPartnerEnrollmentCookie(response, enrollment.token, enrollment.expiresAt);
  return response;
}, { auth: true, write: true });
