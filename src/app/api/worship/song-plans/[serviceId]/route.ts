import type { NextRequest } from "next/server";

import { bodyObject, json } from "@/lib/partner/http";
import { worshipRoute } from "@/lib/worship/http";
import {
  getWorshipSongPlan,
  saveWorshipSongPlan,
} from "@/lib/worship/service";

export const dynamic = "force-dynamic";

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ serviceId: string }> },
) {
  const { serviceId } = await context.params;
  return worshipRoute(async (_innerRequest, actor) => {
    return json(await getWorshipSongPlan(actor, serviceId));
  })(request);
}

export async function PUT(
  request: NextRequest,
  context: { params: Promise<{ serviceId: string }> },
) {
  const { serviceId } = await context.params;
  return worshipRoute(async (innerRequest, actor) => {
    return json(
      await saveWorshipSongPlan(
        actor,
        serviceId,
        await bodyObject(innerRequest),
      ),
    );
  }, { write: true })(request);
}
