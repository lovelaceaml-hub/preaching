import { json, partnerCurrentSessionRoute } from "@/lib/partner/http";

export const dynamic = "force-dynamic";

export const POST = partnerCurrentSessionRoute(async () => json({
  error: {
    code: "invitation_route_retired",
    message: "Invitation changes are retired. Use the Administrator account workflow. No change was made.",
  },
}, 410), { write: true });
