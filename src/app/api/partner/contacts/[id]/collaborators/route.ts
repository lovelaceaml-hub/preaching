import type { NextRequest } from "next/server";
import { bodyObject, json, partnerRoute, requireRouteActor } from "@/lib/partner/http";
import { addMinistryCollaborator } from "@/lib/partner/ministry-service";

export const dynamic = "force-dynamic";

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  const { id } = await context.params;
  return partnerRoute(async (request, nullableActor) => {
    return json(
      await addMinistryCollaborator(
        requireRouteActor(nullableActor),
        id,
        await bodyObject(request),
      ),
    );
  }, { auth: true, write: true })(req);
}
