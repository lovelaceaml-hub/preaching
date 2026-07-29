import type { NextRequest } from "next/server";
import { bodyObject, json, partnerRoute, requireRouteActor } from "@/lib/partner/http";
import { updateSupportRequest } from "@/lib/partner/support";

export const dynamic = "force-dynamic";

export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  const { id } = await context.params;
  return partnerRoute(async (innerRequest, actor) => {
    return json(await updateSupportRequest(
      requireRouteActor(actor),
      id,
      await bodyObject(innerRequest),
    ));
  }, { auth: true, write: true })(request);
}
