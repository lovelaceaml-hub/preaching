import type { NextRequest } from "next/server";

import { json } from "@/lib/partner/http";
import { acceptRoomReservationTransfer } from "@/lib/rooms/day-of";
import { roomsRoute } from "@/lib/rooms/http";

export const dynamic = "force-dynamic";

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ offerId: string }> },
) {
  const { offerId } = await context.params;
  return roomsRoute(async (_innerRequest, actor) => {
    return json(await acceptRoomReservationTransfer(actor, offerId));
  }, { write: true, feature: "dayOfEnhancements" })(request);
}
