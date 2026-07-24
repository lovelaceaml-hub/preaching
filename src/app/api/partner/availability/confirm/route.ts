import type { NextRequest } from "next/server";
import {
  bodyObject,
  json,
  partnerRoute,
  requireRouteActor,
} from "@/lib/partner/http";
import { confirmWeeklyAvailability, getAvailabilityTemplate } from "@/lib/partner/service";

export const dynamic = "force-dynamic";

export const GET = partnerRoute(async (request: NextRequest, actor) => {
  return json(
    await getAvailabilityTemplate(
      requireRouteActor(actor),
      request.nextUrl.searchParams.get("weekStart"),
    ),
  );
}, { auth: true });

export const POST = partnerRoute(async (request: NextRequest, actor) => {
  return json(
    await confirmWeeklyAvailability(requireRouteActor(actor), await bodyObject(request)),
  );
}, { auth: true, write: true });
