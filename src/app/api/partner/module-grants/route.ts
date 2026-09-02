import { json, partnerCurrentSessionRoute } from "@/lib/partner/http";

export const dynamic = "force-dynamic";

const retiredResponse = async () => json({
  error: {
    code: "module_grant_route_retired",
    message: "Module grant changes are retired. Use the Administrator account workflow. No change was made.",
  },
}, 410);

export const GET = partnerCurrentSessionRoute(retiredResponse);

export const PATCH = partnerCurrentSessionRoute(retiredResponse, { write: true });
