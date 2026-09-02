import { NextRequest } from "next/server";
import {
  bodyObject,
  json,
  partnerAdminRoute,
  requireRouteActor,
  setPartnerSupportSessionCookie,
} from "@/lib/partner/http";
import { ensureSupportModeEnabled, startSupportSession } from "@/lib/partner/support-session";

export const dynamic = "force-dynamic";

const handlePost = partnerAdminRoute(async (request: NextRequest, actor) => {
  const result = await startSupportSession(
    requireRouteActor(actor),
    await bodyObject(request),
    request.headers.get("idempotency-key"),
  );
  const response = json(result.body, result.status);
  if (result.replay) response.headers.set("X-Idempotent-Replay", "1");
  // The token exists only on this response, only in a SameSite=Strict,
  // HttpOnly, Secure host-only cookie. It is never in the body or the URL.
  if (result.token && result.expiresAt) {
    setPartnerSupportSessionCookie(response, result.token, result.expiresAt);
  }
  return response;
}, { write: true });

export const POST = async (request: NextRequest) => {
  // Default off. The flag is rechecked on every request, before any read.
  // The gate also ends any live support session when the flag is off.
  if (!(await ensureSupportModeEnabled())) {
    return json({ error: { code: "not_found", message: "Not found." } }, 404);
  }
  return handlePost(request);
};
