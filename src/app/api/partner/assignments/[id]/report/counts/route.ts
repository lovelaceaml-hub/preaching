import type { NextRequest } from "next/server";
import { bodyObject, json, partnerRoute, requireRouteActor } from "@/lib/partner/http";
import { adjustAssignmentReportPreachingCount } from "@/lib/partner/ministry-service";

export const dynamic = "force-dynamic";

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  const { id } = await context.params;
  return partnerRoute(async (request, nullableActor) => {
    return json(
      await adjustAssignmentReportPreachingCount(
        requireRouteActor(nullableActor),
        id,
        await bodyObject(request),
      ),
    );
  }, { auth: true, write: true })(req);
}
