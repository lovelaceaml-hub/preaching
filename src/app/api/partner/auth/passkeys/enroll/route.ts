import {
  json,
  partnerRoute,
  requireRouteActor,
  setPartnerEnrollmentCookie,
} from "@/lib/partner/http";
import { createEnrollmentSession } from "@/lib/partner/passkeys";
import { getPartnerDb } from "@/lib/partner/db";
import {
  requireRecentAuthentication,
  requireRecentPasskey,
} from "@/lib/partner/reauth";

export const dynamic = "force-dynamic";

export const POST = partnerRoute(async (_request, actor) => {
  const routeActor = requireRouteActor(actor);
  await requireRecentAuthentication(routeActor, "adding Face ID or fingerprint");
  // Adding a passkey to an account that already has one is how a weaker session
  // would otherwise upgrade itself: sign in by emailed link or PIN, enroll your
  // own passkey, and every requireRecentPasskey() gate opens. The first passkey
  // is unguarded (there is nothing yet to prove with); each one after it must be
  // authorised by a passkey already on the account.
  const existing = await getPartnerDb().get<{ id: string }>(
    "SELECT id FROM partner_webauthn_credentials WHERE user_id = ? AND revoked_at IS NULL",
    [routeActor.user.id],
  );
  if (existing) {
    await requireRecentPasskey(routeActor, "adding another passkey to this account");
  }
  const enrollment = await createEnrollmentSession(
    getPartnerDb(),
    routeActor.user.id,
    "bootstrap",
  );
  const response = json({ enrollmentRequired: true }, 201);
  setPartnerEnrollmentCookie(response, enrollment.token, enrollment.expiresAt);
  return response;
}, { auth: true, write: true });
