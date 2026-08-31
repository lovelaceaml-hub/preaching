import { json, partnerCurrentSessionRoute } from "@/lib/partner/http";

export const dynamic = "force-dynamic";

export const DELETE = partnerCurrentSessionRoute(async () => json({
  error: {
    code: "permanent_deletion_retired",
    message: "Permanent deletion is retired. Use the Administrator account workflow for a non-destructive review.",
  },
}, 410), { write: true });
