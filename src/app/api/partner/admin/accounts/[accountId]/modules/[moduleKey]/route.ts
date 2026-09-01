import { NextRequest } from "next/server";
import { bodyObject, json, partnerAdminRoute, requireRouteActor } from "@/lib/partner/http";
import { mutateAdminModule } from "@/lib/partner/admin-accounts";

export const dynamic = "force-dynamic";

function paramsFromPath(request: NextRequest): { accountId: string; moduleKey: string } {
  const parts = request.nextUrl.pathname.split("/").filter(Boolean);
  const accountIndex = parts.indexOf("accounts");
  try {
    return {
      accountId: decodeURIComponent(parts[accountIndex + 1] ?? ""),
      moduleKey: decodeURIComponent(parts[accountIndex + 3] ?? ""),
    };
  } catch {
    return { accountId: "", moduleKey: "" };
  }
}

async function handle(request: NextRequest, actor: Parameters<typeof requireRouteActor>[0]) {
  const { accountId, moduleKey } = paramsFromPath(request);
  const result = await mutateAdminModule(
    requireRouteActor(actor),
    accountId,
    moduleKey,
    await bodyObject(request),
    request.headers.get("idempotency-key"),
  );
  const response = json(result.body, result.status);
  if (result.replay) response.headers.set("X-Idempotent-Replay", "1");
  return response;
}

export const POST = partnerAdminRoute(async (request, actor) => {
  return handle(request, actor);
}, { write: true });

export const PATCH = partnerAdminRoute(async (request, actor) => {
  return handle(request, actor);
}, { write: true });
