import { after } from "next/server";
import {
  clearPartnerSessionCookie,
  json,
  PARTNER_LEGACY_SESSION_COOKIE,
  PARTNER_SESSION_COOKIE,
  partnerRoute,
} from "@/lib/partner/http";
import { revokeSessionToken } from "@/lib/partner/service";

export const dynamic = "force-dynamic";

export const POST = partnerRoute(async (req) => {
  const token =
    req.cookies.get(PARTNER_SESSION_COOKIE)?.value ||
    req.cookies.get(PARTNER_LEGACY_SESSION_COOKIE)?.value;
  const response = json({ ok: true });
  clearPartnerSessionCookie(response);
  after(async () => {
    try {
      await revokeSessionToken(token);
    } catch (error) {
      console.warn("partner_logout_revocation_deferred_failed", {
        name: error instanceof Error ? error.name : "UnknownError",
      });
    }
  });
  return response;
}, { write: true, loadActor: false });
