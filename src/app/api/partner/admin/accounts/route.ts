import { json, partnerAdminRoute } from "@/lib/partner/http";
import { listAdminAccounts } from "@/lib/partner/admin-accounts";

export const dynamic = "force-dynamic";

export const GET = partnerAdminRoute(async (request) => {
  return json(await listAdminAccounts({
    status: request.nextUrl.searchParams.get("status") ?? undefined,
    cursor: request.nextUrl.searchParams.get("cursor") ?? undefined,
    limit: request.nextUrl.searchParams.get("limit") ?? undefined,
  }));
});
