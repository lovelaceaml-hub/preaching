import type { NextRequest } from "next/server";

import { bodyObject, json } from "@/lib/partner/http";
import { roomsRoute } from "@/lib/rooms/http";
import { cancelRoomReservation } from "@/lib/rooms/service";

export const dynamic = "force-dynamic";

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ reservationId: string }> },
) {
  const { reservationId } = await context.params;
  return roomsRoute(async (innerRequest, actor) => {
    const body = await bodyObject(innerRequest);
    return json(await cancelRoomReservation(actor, reservationId, {
      reason: typeof body.reason === "string" ? body.reason : undefined,
    }));
  }, { write: true })(request);
}
