import { NextRequest } from "next/server";
import { bodyObject, json, partnerAdminRoute, requireRouteActor } from "@/lib/partner/http";
import { queueAdminRecovery } from "@/lib/partner/admin-accounts";
import { schedulePartnerOutboxProcessing } from "@/lib/partner/outbox";

export const dynamic = "force-dynamic";

function accountIdFromPath(request: NextRequest): string {
  const parts = request.nextUrl.pathname.split("/").filter(Boolean);
  try {
    return decodeURIComponent(parts[parts.indexOf("accounts") + 1] ?? "");
  } catch {
    return "";
  }
}

export const POST = partnerAdminRoute(async (request: NextRequest, actor) => {
  const result = await queueAdminRecovery(
    requireRouteActor(actor),
    accountIdFromPath(request),
    await bodyObject(request),
    request.headers.get("idempotency-key"),
  );
  const response = json(result.body, result.status);
  if (result.status >= 200 && result.status < 300) schedulePartnerOutboxProcessing();
  if (result.replay) response.headers.set("X-Idempotent-Replay", "1");
  return response;
}, { write: true });
