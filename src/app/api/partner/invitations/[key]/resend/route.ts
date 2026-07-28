import type { NextRequest } from "next/server";
import { bodyObject, json, partnerRoute, requireRouteActor } from "@/lib/partner/http";
import { resendInvitation } from "@/lib/partner/service";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest, context: { params: Promise<{ key: string }> }) {
  const { key } = await context.params;
  return partnerRoute(async (request, nullableActor) => {
    return json(
      await resendInvitation(
        requireRouteActor(nullableActor),
        key,
        await bodyObject(request),
      ),
      201,
    );
  }, { auth: true, write: true })(req);
}
