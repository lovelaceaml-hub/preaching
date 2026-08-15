import type { NextRequest } from "next/server";

import { bodyObject, json } from "@/lib/partner/http";
import { setRoomReminderPreference } from "@/lib/rooms/day-of";
import { roomsRoute } from "@/lib/rooms/http";

export const dynamic = "force-dynamic";

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ reservationId: string }> },
) {
  const { reservationId } = await context.params;
  return roomsRoute(async (innerRequest, actor) => {
    return json(await setRoomReminderPreference(
      actor,
      reservationId,
      await bodyObject(innerRequest),
    ));
  }, { write: true, feature: "dayOfEnhancements" })(request);
}
