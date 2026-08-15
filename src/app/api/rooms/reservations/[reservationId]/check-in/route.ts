import type { NextRequest } from "next/server";

import { json } from "@/lib/partner/http";
import { checkInToRoomReservation } from "@/lib/rooms/day-of";
import { roomsRoute } from "@/lib/rooms/http";

export const dynamic = "force-dynamic";

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ reservationId: string }> },
) {
  const { reservationId } = await context.params;
  return roomsRoute(async (_innerRequest, actor) => {
    const result = await checkInToRoomReservation(actor, reservationId);
    // A repeat tap created nothing, so it is not a 201.
    return json(result, result.changed ? 201 : 200);
  }, { write: true, feature: "dayOfEnhancements" })(request);
}
