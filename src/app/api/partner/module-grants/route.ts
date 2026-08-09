import type { NextRequest } from "next/server";
import { bodyObject, json, partnerRoute, requireRouteActor } from "@/lib/partner/http";
import { listModuleGrants, setModuleGrant } from "@/lib/partner/service";

export const dynamic = "force-dynamic";

export const GET = partnerRoute(async (_request, actor) => {
  return json(await listModuleGrants(requireRouteActor(actor)));
}, { auth: true });

export const PATCH = partnerRoute(async (request: NextRequest, actor) => {
  return json(await setModuleGrant(requireRouteActor(actor), await bodyObject(request)));
}, { auth: true, write: true });
