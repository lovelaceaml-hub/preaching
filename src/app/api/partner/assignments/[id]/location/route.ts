import type { NextRequest } from "next/server";
import {
  bodyObject,
  json,
  partnerRoute,
  requireRouteActor,
} from "@/lib/partner/http";
import { changeAssignmentLocation } from "@/lib/partner/service";

export const dynamic = "force-dynamic";

export async function PUT(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  const { id } = await context.params;
  return partnerRoute(async (innerRequest, actor) => {
    return json(
      await changeAssignmentLocation(
        requireRouteActor(actor),
        id,
        await bodyObject(innerRequest),
      ),
    );
  }, { auth: true, write: true })(request);
}
