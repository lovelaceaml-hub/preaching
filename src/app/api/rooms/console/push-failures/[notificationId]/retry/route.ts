import type { NextRequest } from "next/server";

import { json } from "@/lib/partner/http";
import { roomsRoute } from "@/lib/rooms/http";
import { retryRoomsPushDelivery } from "@/lib/rooms/console";

export const dynamic = "force-dynamic";

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ notificationId: string }> },
) {
  const { notificationId } = await context.params;
  return roomsRoute(async (_innerRequest, actor) => {
    return json(await retryRoomsPushDelivery(actor, notificationId));
  }, { write: true, feature: "priorityWorkflowsOrDayOf" })(request);
}
