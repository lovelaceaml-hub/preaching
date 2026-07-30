import type { NextRequest } from "next/server";

import { json, partnerRoute, requireRouteActor } from "@/lib/partner/http";
import { deferMinistryContactDeletion } from "@/lib/partner/ministry-service";

export const dynamic = "force-dynamic";

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  const { id } = await context.params;
  return partnerRoute(async (_request, nullableActor) => {
    return json(
      await deferMinistryContactDeletion(
        requireRouteActor(nullableActor),
        id,
      ),
    );
  }, { auth: true, write: true })(req);
}
