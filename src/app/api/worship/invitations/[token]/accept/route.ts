import type { NextRequest } from "next/server";

import {
  bodyObject,
  json,
  partnerRoute,
  setPartnerEnrollmentCookie,
} from "@/lib/partner/http";
import { enforceAuthRateLimit } from "@/lib/partner/rate-limit";
import { withWorshipEnabled } from "@/lib/worship/http";
import { acceptWorshipInvitation } from "@/lib/worship/invitations";

export const dynamic = "force-dynamic";

export const POST = withWorshipEnabled(partnerRoute(async (
  request: NextRequest,
  actor,
) => {
  const token = request.nextUrl.pathname.split("/").at(-2) ?? "";
  await enforceAuthRateLimit(request, "worship_invite_accept", {
    subject: token,
  });
  const result = await acceptWorshipInvitation(
    token,
    actor,
    await bodyObject(request),
  );
  const response = json({
    accepted: true,
    authenticated: result.authenticated,
    requiresPasskey: result.requiresPasskey,
  });
  if (!result.authenticated) {
    setPartnerEnrollmentCookie(
      response,
      result.enrollment.token,
      result.enrollment.expiresAt,
    );
  }
  return response;
}, { write: true }));
