import type { NextRequest } from "next/server";

import { bodyObject, json } from "@/lib/partner/http";
import { requireRecentPasskey } from "@/lib/partner/reauth";
import { worshipRoute } from "@/lib/worship/http";
import { setWorshipSongPlanVisibility } from "@/lib/worship/service";

export const dynamic = "force-dynamic";

export async function PUT(
  request: NextRequest,
  context: { params: Promise<{ serviceId: string }> },
) {
  const { serviceId } = await context.params;
  return worshipRoute(async (innerRequest, actor) => {
    await requireRecentPasskey(actor, "changing song-plan visibility");
    return json(
      await setWorshipSongPlanVisibility(
        actor,
        serviceId,
        await bodyObject(innerRequest),
      ),
    );
  }, { write: true })(request);
}
