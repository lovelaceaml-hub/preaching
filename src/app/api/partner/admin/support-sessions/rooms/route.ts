import { NextRequest } from "next/server";
import {
  json,
  partnerAdminRoute,
  requireRouteActor,
  supportSessionTokenFromRequest,
} from "@/lib/partner/http";
import { ensureSupportModeEnabled, supportRoomsMemberView } from "@/lib/partner/support-session";

export const dynamic = "force-dynamic";

// Dedicated read-only Study Rooms member-view facade. The generic Rooms APIs stay denied.
const handleGet = partnerAdminRoute(async (request: NextRequest, actor) => json(
  await supportRoomsMemberView(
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
