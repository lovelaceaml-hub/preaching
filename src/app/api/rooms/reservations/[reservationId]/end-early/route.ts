import type { NextRequest } from "next/server";

import { bodyObject, json } from "@/lib/partner/http";
import { roomsRoute } from "@/lib/rooms/http";
import { endRoomReservationEarly } from "@/lib/rooms/service";

export const dynamic = "force-dynamic";

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ reservationId: string }> },
) {
  const { reservationId } = await context.params;
  return roomsRoute(async (innerRequest, actor) => {
    const body = await bodyObject(innerRequest);
    return json(await endRoomReservationEarly(actor, reservationId, body.end));
  }, { write: true })(request);
}
