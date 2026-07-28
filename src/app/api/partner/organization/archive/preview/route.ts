import {
  bodyObject,
  json,
  partnerRoute,
  requireRouteActor,
} from "@/lib/partner/http";
import { previewOrganizationArchive } from "@/lib/partner/service";

export const dynamic = "force-dynamic";

export const POST = partnerRoute(async (request, actor) => {
  return json(
    await previewOrganizationArchive(
      requireRouteActor(actor),
      await bodyObject(request),
    ),
  );
}, { auth: true, write: true });
