import { NextRequest } from "next/server";
import { bodyObject, json, partnerAdminRoute, requireRouteActor } from "@/lib/partner/http";
import { mutateAdminAccountLifecycle } from "@/lib/partner/admin-accounts";

export const dynamic = "force-dynamic";

function accountIdFromPath(request: NextRequest): string {
  const parts = request.nextUrl.pathname.split("/").filter(Boolean);
  try {
    return decodeURIComponent(parts[parts.indexOf("accounts") + 1] ?? "");
  } catch {
    return "";
  }
}

async function handle(request: NextRequest, actor: Parameters<typeof requireRouteActor>[0]) {
  const result = await mutateAdminAccountLifecycle(
    requireRouteActor(actor),
    accountIdFromPath(request),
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
