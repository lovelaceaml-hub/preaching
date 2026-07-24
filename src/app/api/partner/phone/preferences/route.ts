import type { NextRequest } from "next/server";
import {
  bodyObject,
  json,
  partnerRoute,
  requireRouteActor,
} from "@/lib/partner/http";
import {
  deleteTextingPhone,
  getTextingPreferences,
  updateTextingPreferences,
} from "@/lib/partner/texting";

export const dynamic = "force-dynamic";

export const GET = partnerRoute(async (_request, actor) => {
  return json(await getTextingPreferences(requireRouteActor(actor)));
}, { auth: true });

export const PUT = partnerRoute(async (request: NextRequest, actor) => {
  return json(
    await updateTextingPreferences(
      requireRouteActor(actor),
      await bodyObject(request),
    ),
  );
}, { auth: true, write: true });

export const DELETE = partnerRoute(async (_request, actor) => {
  return json(await deleteTextingPhone(requireRouteActor(actor)));
}, { auth: true, write: true });
