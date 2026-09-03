import { bodyObject, json, partnerAdminRoute, requireRouteActor } from "@/lib/partner/http";
import { createAdminInvitation, listAdminInvitations } from "@/lib/partner/admin-invitations";

export const dynamic = "force-dynamic";

export const GET = partnerAdminRoute(async (request) => {
  return json(await listAdminInvitations({
    status: request.nextUrl.searchParams.get("status") ?? undefined,
    accountId: request.nextUrl.searchParams.get("accountId") ?? undefined,
    cursor: request.nextUrl.searchParams.get("cursor") ?? undefined,
    limit: request.nextUrl.searchParams.get("limit") ?? undefined,
  }));
});

export const POST = partnerAdminRoute(async (request, actor) => {
  const result = await createAdminInvitation(
    requireRouteActor(actor),
    await bodyObject(request),
    request.headers.get("idempotency-key"),
  );
  const response = json(result.body, result.status);
  if (result.replay) response.headers.set("X-Idempotent-Replay", "1");
  return response;
}, { write: true });
