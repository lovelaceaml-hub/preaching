import { NextRequest } from "next/server";
import { bodyObject, json, partnerAdminRoute, requireRouteActor } from "@/lib/partner/http";
import { replaceAdminInvitation } from "@/lib/partner/admin-invitations";

export const dynamic = "force-dynamic";

function invitationIdFromPath(request: NextRequest): string {
  const parts = request.nextUrl.pathname.split("/").filter(Boolean);
  try {
    return decodeURIComponent(parts[parts.indexOf("invitations") + 1] ?? "");
  } catch {
    return "";
  }
}

export const POST = partnerAdminRoute(async (request, actor) => {
  const result = await replaceAdminInvitation(
    requireRouteActor(actor),
    invitationIdFromPath(request),
    await bodyObject(request),
    request.headers.get("idempotency-key"),
  );
  const response = json(result.body, result.status);
  if (result.replay) response.headers.set("X-Idempotent-Replay", "1");
  return response;
}, { write: true });
