import type { NextRequest } from "next/server";
import {
  bodyObject,
  json,
  partnerRoute,
  requireRouteActor,
} from "@/lib/partner/http";
import { listLocationRequests, requestLocation } from "@/lib/partner/service";

export const dynamic = "force-dynamic";

export const GET = partnerRoute(async (request: NextRequest, actor) => {
  return json(
    await listLocationRequests(
      requireRouteActor(actor),
      request.nextUrl.searchParams.get("ageGroupId"),
    ),
  );
}, { auth: true });

export const POST = partnerRoute(async (request: NextRequest, actor) => {
  return json(
    await requestLocation(requireRouteActor(actor), await bodyObject(request)),
    201,
  );
}, { auth: true, write: true });
