import { json, partnerAdminRoute } from "@/lib/partner/http";
import { getSafeOperationsStatus } from "@/lib/partner/operations-status";

export const dynamic = "force-dynamic";

export const GET = partnerAdminRoute(async () => {
  const status = await getSafeOperationsStatus();
  const response = json(status);
  response.headers.set("Cache-Control", "private, no-store");
  return response;
});
