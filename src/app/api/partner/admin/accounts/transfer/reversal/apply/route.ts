import { NextRequest } from "next/server";
import { bodyObject, json, partnerAdminRoute, requireRouteActor } from "@/lib/partner/http";
import { reverseAccountTransfer } from "@/lib/partner/account-transfer";

export const dynamic = "force-dynamic";

const handlePost = partnerAdminRoute(async (request: NextRequest, actor) => {
  const result = await reverseAccountTransfer(
    requireRouteActor(actor),
    await bodyObject(request) as { transferId: unknown; transferRevision: unknown; reversalRevision: unknown; reason: unknown },
    request.headers.get("idempotency-key"),
  );
  const response = json(result.body, result.status);
  if (result.replay) response.headers.set("X-Idempotent-Replay", "1");
  return response;
}, { write: true });

export const POST = async (request: NextRequest) => {
  if (process.env.LV_ZION_ACCOUNT_TRANSFER_ENABLED !== "true") return json({ error: { code: "not_found", message: "Not found." } }, 404);
  return handlePost(request);
};
