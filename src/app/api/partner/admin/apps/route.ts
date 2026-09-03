import { json, partnerAdminRoute } from "@/lib/partner/http";
import { getSafeAppsStatus } from "@/lib/partner/operations-status";

export const dynamic = "force-dynamic";

export const GET = partnerAdminRoute(async () => {
  const apps = await getSafeAppsStatus();
  const response = json(apps);
  response.headers.set("Cache-Control", "private, no-store");
  return response;
});
