import { NextRequest } from "next/server";
import {
  json,
  partnerAdminRoute,
  requireRouteActor,
  supportSessionTokenFromRequest,
} from "@/lib/partner/http";
import { ensureSupportModeEnabled, supportMemberHome } from "@/lib/partner/support-session";

export const dynamic = "force-dynamic";

// Account-only member home. Nothing on this path can change an account.
const handleGet = partnerAdminRoute(async (request: NextRequest, actor) => json(
  await supportMemberHome(
    requireRouteActor(actor),
    supportSessionTokenFromRequest(request),
  ),
));

export const GET = async (request: NextRequest) => {
  // The gate also ends any live support session when the flag is off.
  if (!(await ensureSupportModeEnabled())) {
    return json({ error: { code: "not_found", message: "Not found." } }, 404);
  }
  return handleGet(request);
};
