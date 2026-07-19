import type { NextRequest } from "next/server";
import { json, partnerRoute, requireRouteActor } from "@/lib/partner/http";
import { revokeInvitation } from "@/lib/partner/service";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest, context: { params: Promise<{ key: string }> }) {
  const { key } = await context.params;
  return partnerRoute(async (_request, nullableActor) => {
    return json(await revokeInvitation(requireRouteActor(nullableActor), key));
  }, { auth: true, write: true })(req);
}
