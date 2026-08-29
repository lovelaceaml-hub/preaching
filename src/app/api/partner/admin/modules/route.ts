import type { NextRequest } from "next/server";
import { bodyObject, json, partnerRoute, requireRouteActor } from "@/lib/partner/http";
import {
  archiveModule,
  createModuleCatalogEntry,
  listModuleCatalog,
  restoreModule,
  updateModuleCatalogEntry,
} from "@/lib/partner/service";

export const dynamic = "force-dynamic";

export const GET = partnerRoute(async (_request, actor) => {
  return json(await listModuleCatalog(requireRouteActor(actor)));
}, { auth: true });

export const POST = partnerRoute(async (request: NextRequest, actor) => {
  return json(
    await createModuleCatalogEntry(requireRouteActor(actor), await bodyObject(request)),
    201,
  );
}, { auth: true, write: true });

export const PATCH = partnerRoute(async (request: NextRequest, actor) => {
  const input = await bodyObject(request);
  const result = input.action === "archive"
    ? await archiveModule(requireRouteActor(actor), input)
    : input.action === "restore"
      ? await restoreModule(requireRouteActor(actor), input)
      : await updateModuleCatalogEntry(requireRouteActor(actor), input);
  return json(result);
}, { auth: true, write: true });
