import { NextRequest } from "next/server";
import {
  clearPartnerSupportSessionCookie,
  json,
  partnerAdminRoute,
  requireRouteActor,
  supportSessionTokenFromRequest,
} from "@/lib/partner/http";
import { ensureSupportModeEnabled, exitSupportSession } from "@/lib/partner/support-session";

export const dynamic = "force-dynamic";

const handlePost = partnerAdminRoute(async (request: NextRequest, actor) => {
  const body = await exitSupportSession(
    requireRouteActor(actor),
    supportSessionTokenFromRequest(request),
  );
  const response = json(body);
  clearPartnerSupportSessionCookie(response);
  return response;
}, { write: true });

export const POST = async (request: NextRequest) => {
  // The gate also ends any live support session when the flag is off.
  if (!(await ensureSupportModeEnabled())) {
    return json({ error: { code: "not_found", message: "Not found." } }, 404);
  }
  return handlePost(request);
};
