import { json, partnerAdminRoute } from "@/lib/partner/http";
import { listAdminAudit } from "@/lib/partner/admin-accounts";

export const dynamic = "force-dynamic";

export const GET = partnerAdminRoute(async (request) => {
  return json(await listAdminAudit({
    accountId: request.nextUrl.searchParams.get("accountId") ?? undefined,
    action: request.nextUrl.searchParams.get("action") ?? undefined,
    cursor: request.nextUrl.searchParams.get("cursor") ?? undefined,
    limit: request.nextUrl.searchParams.get("limit") ?? undefined,
  }));
});
