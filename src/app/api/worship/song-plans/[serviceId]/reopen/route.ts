import type { NextRequest } from "next/server";

import { requireWorshipPrivilegedStepUp } from "@/app/api/worship/_route-security";
import { bodyObject, json } from "@/lib/partner/http";
import { worshipRoute } from "@/lib/worship/http";
import { reopenWorshipSongPlan } from "@/lib/worship/service";

export const dynamic = "force-dynamic";

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ serviceId: string }> },
) {
  const { serviceId } = await context.params;
  return worshipRoute(async (innerRequest, actor) => {
    await requireWorshipPrivilegedStepUp(
      actor,
      "reopening this worship song plan",
    );
    return json(
      await reopenWorshipSongPlan(
        actor,
        serviceId,
        await bodyObject(innerRequest),
      ),
    );
  }, { write: true })(request);
}
