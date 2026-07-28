import type { NextRequest } from "next/server";
import { bodyObject, json, partnerRoute, requireRouteActor } from "@/lib/partner/http";
import { setMembershipActive } from "@/lib/partner/service";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  return partnerRoute(async (request, nullableActor) => {
    const input = await bodyObject(request);
    return json(
      await setMembershipActive(
        requireRouteActor(nullableActor),
        id,
        true,
        input.reason,
        input,
      ),
    );
  }, { auth: true, write: true })(req);
}
