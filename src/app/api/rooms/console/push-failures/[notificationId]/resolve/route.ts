import type { NextRequest } from "next/server";

import { bodyObject, json } from "@/lib/partner/http";
import { roomsRoute } from "@/lib/rooms/http";
import { resolveRoomsPushFailure } from "@/lib/rooms/console";

export const dynamic = "force-dynamic";

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ notificationId: string }> },
) {
  const { notificationId } = await context.params;
  return roomsRoute(async (innerRequest, actor) => {
    return json(await resolveRoomsPushFailure(
      actor,
      notificationId,
      await bodyObject(innerRequest),
    ));
  }, { write: true, feature: "priorityWorkflowsOrDayOf" })(request);
}
