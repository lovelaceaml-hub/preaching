import type { NextRequest } from "next/server";
import { bodyObject, json, partnerRoute, requireRouteActor } from "@/lib/partner/http";
import { reviewReusableJoinApplication } from "@/lib/partner/join-link-service";

export const dynamic = "force-dynamic";

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  const { id } = await context.params;
  return partnerRoute(async (request, nullableActor) => {
    return json(
      await reviewReusableJoinApplication(
        requireRouteActor(nullableActor),
        id,
        await bodyObject(request),
      ),
    );
  }, { auth: true, write: true })(req);
}
