import type { NextRequest } from "next/server";
import {
  bodyObject,
  json,
  partnerRoute,
  requireRouteActor,
} from "@/lib/partner/http";
import {
  getLocationPreferences,
  setLocationFavorite,
} from "@/lib/partner/service";

export const dynamic = "force-dynamic";

export const GET = partnerRoute(async (_request, actor) => {
  return json(await getLocationPreferences(requireRouteActor(actor)));
}, { auth: true });

export const PUT = partnerRoute(async (request: NextRequest, actor) => {
  return json(
    await setLocationFavorite(requireRouteActor(actor), await bodyObject(request)),
  );
}, { auth: true, write: true });
