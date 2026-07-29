import type { NextRequest } from "next/server";
import {
  bodyObject,
  json,
  partnerRoute,
  requireRouteActor,
} from "@/lib/partner/http";
import { deleteMember } from "@/lib/partner/service";

export const dynamic = "force-dynamic";

export async function DELETE(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  const { id } = await context.params;
  return partnerRoute(async (innerRequest, nullableActor) => {
    const input = await bodyObject(innerRequest);
    return json(await deleteMember(
      requireRouteActor(nullableActor),
      { ...input, membershipId: id },
    ));
  }, { auth: true, write: true })(request);
}
