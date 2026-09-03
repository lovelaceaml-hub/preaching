import { NextRequest } from "next/server";
import {
  json,
  partnerAdminRoute,
  requireRouteActor,
  supportSessionTokenFromRequest,
} from "@/lib/partner/http";
import { ensureSupportModeEnabled, supportModuleAccessExplanation } from "@/lib/partner/support-session";

export const dynamic = "force-dynamic";

// Dedicated read-only module-access explanation. Never a generic module or Administrator API.
const handleGet = partnerAdminRoute(async (request: NextRequest, actor) => json(
  await supportModuleAccessExplanation(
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
