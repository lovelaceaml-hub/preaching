import type { NextRequest } from "next/server";
import {
  bodyObject,
  json,
  partnerRoute,
  requireRouteActor,
} from "@/lib/partner/http";
import { appointGlobalRole, listGlobalRoles } from "@/lib/partner/service";

export const dynamic = "force-dynamic";

export const GET = partnerRoute(async (_request, actor) => {
  return json(await listGlobalRoles(requireRouteActor(actor)));
}, { auth: true });

export const POST = partnerRoute(async (request: NextRequest, actor) => {
  return json(
    await appointGlobalRole(requireRouteActor(actor), await bodyObject(request)),
    201,
  );
}, { auth: true, write: true });
