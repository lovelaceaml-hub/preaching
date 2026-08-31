import { json, partnerCurrentSessionRoute } from "@/lib/partner/http";

export const dynamic = "force-dynamic";

export const POST = partnerCurrentSessionRoute(async () => json({
  error: {
    code: "global_role_write_retired",
    message: "Global role changes are retired. Use the Administrator account workflow. No change was made.",
  },
}, 410), { write: true });
