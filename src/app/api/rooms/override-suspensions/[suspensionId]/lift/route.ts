import type { NextRequest } from "next/server";

import { bodyObject, json } from "@/lib/partner/http";
import { roomsRoute } from "@/lib/rooms/http";
import { liftRoomOverrideSuspension } from "@/lib/rooms/overrides";

export const dynamic = "force-dynamic";

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ suspensionId: string }> },
) {
  const { suspensionId } = await context.params;
  return roomsRoute(async (innerRequest, actor) => {
    return json(await liftRoomOverrideSuspension(
      actor,
      suspensionId,
      await bodyObject(innerRequest),
    ));
  }, { write: true, feature: "priorityWorkflows" })(request);
}
