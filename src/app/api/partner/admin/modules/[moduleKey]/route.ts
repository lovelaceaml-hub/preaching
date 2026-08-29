import type { NextRequest } from "next/server";
import { bodyObject, json, partnerRoute, requireRouteActor } from "@/lib/partner/http";
import {
  archiveModule,
  listModuleCatalog,
  updateModuleCatalogEntry,
} from "@/lib/partner/service";
import { PartnerError } from "@/lib/partner/types";

export const dynamic = "force-dynamic";

function keyFromRequest(request: NextRequest): string {
  const parts = request.nextUrl.pathname.split("/").filter(Boolean);
  try {
    return decodeURIComponent(parts.at(-1) ?? "");
  } catch {
    throw new PartnerError("module_not_found", "That module is not in the catalog.", 404);
  }
}

export const GET = partnerRoute(async (request, actor) => {
  const key = keyFromRequest(request);
  const result = await listModuleCatalog(requireRouteActor(actor));
  const catalogModule = result.modules.find((entry) => entry.key === key);
  if (!catalogModule) throw new PartnerError("module_not_found", "That module is not in the catalog.", 404);
  return json(catalogModule);
}, { auth: true });

export const PATCH = partnerRoute(async (request, actor) => {
  const key = keyFromRequest(request);
  const input = await bodyObject(request);
  return json(await updateModuleCatalogEntry(requireRouteActor(actor), { ...input, key }));
}, { auth: true, write: true });

export const DELETE = partnerRoute(async (request, actor) => {
  return json(await archiveModule(requireRouteActor(actor), { key: keyFromRequest(request) }));
}, { auth: true, write: true });
