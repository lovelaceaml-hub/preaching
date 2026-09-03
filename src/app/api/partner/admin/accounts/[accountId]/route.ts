import { NextRequest } from "next/server";
import { bodyObject, json, partnerAdminRoute } from "@/lib/partner/http";
import { getAdminAccount, updateAdminAccount } from "@/lib/partner/admin-accounts";
import { requireRouteActor } from "@/lib/partner/http";

export const dynamic = "force-dynamic";

function accountIdFromPath(request: NextRequest): string {
  const parts = request.nextUrl.pathname.split("/").filter(Boolean);
  try {
    return decodeURIComponent(parts[parts.indexOf("accounts") + 1] ?? "");
  } catch {
    return "";
  }
}

export const GET = partnerAdminRoute(async (request) => {
  return json(await getAdminAccount(accountIdFromPath(request)));
});

export const PATCH = partnerAdminRoute(async (request: NextRequest, actor) => {
  const result = await updateAdminAccount(
    requireRouteActor(actor),
    accountIdFromPath(request),
    await bodyObject(request),
    request.headers.get("idempotency-key"),
  );
  const response = json(result.body, result.status);
  if (result.replay) response.headers.set("X-Idempotent-Replay", "1");
  return response;
}, { write: true });
