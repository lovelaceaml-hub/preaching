import { json, partnerCurrentSessionRoute } from "@/lib/partner/http";

export const dynamic = "force-dynamic";

const retiredResponse = async () => json({
  error: {
    code: "invitation_route_retired",
    message: "Invitation changes are retired. Use the Administrator account workflow. No change was made.",
  },
}, 410);

export const GET = partnerCurrentSessionRoute(retiredResponse);

export const POST = partnerCurrentSessionRoute(retiredResponse, { write: true });
