import {
  json,
  partnerAdminRoute,
  partnerCurrentSessionRoute,
  requireRouteActor,
} from "@/lib/partner/http";
import { listGlobalRoles } from "@/lib/partner/service";

export const dynamic = "force-dynamic";

export const GET = partnerAdminRoute(async (_request, actor) => {
  return json(await listGlobalRoles(requireRouteActor(actor)));
});

export const POST = partnerCurrentSessionRoute(async () => json({
  error: {
    code: "global_role_write_retired",
    message: "Global role changes are retired. Use the Administrator account workflow. No change was made.",
  },
}, 410), { write: true });
