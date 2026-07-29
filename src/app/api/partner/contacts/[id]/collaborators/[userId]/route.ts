import type { NextRequest } from "next/server";
import { json, partnerRoute, requireRouteActor } from "@/lib/partner/http";
import { removeMinistryCollaborator } from "@/lib/partner/ministry-service";

export const dynamic = "force-dynamic";

export async function DELETE(
  req: NextRequest,
  context: { params: Promise<{ id: string; userId: string }> },
) {
  const { id, userId } = await context.params;
  return partnerRoute(async (_request, nullableActor) => {
    return json(
      await removeMinistryCollaborator(
        requireRouteActor(nullableActor),
        id,
        userId,
      ),
    );
  }, { auth: true, write: true })(req);
}
