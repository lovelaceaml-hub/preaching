import type { NextRequest } from "next/server";
import { json, partnerRoute, requireRouteActor } from "@/lib/partner/http";
import { previewMemberDelete } from "@/lib/partner/service";

export const dynamic = "force-dynamic";

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  const { id } = await context.params;
  return partnerRoute(async (_innerRequest, nullableActor) => {
    return json(await previewMemberDelete(
      requireRouteActor(nullableActor),
      { membershipId: id },
    ));
  }, { auth: true, write: true })(request);
}
