import type { NextRequest } from "next/server";

import { json } from "@/lib/partner/http";
import { roomsRoute } from "@/lib/rooms/http";
import { claimRoomWaitlistOffer } from "@/lib/rooms/waitlist";

export const dynamic = "force-dynamic";

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ offerId: string }> },
) {
  const { offerId } = await context.params;
  return roomsRoute(async (_innerRequest, actor) => {
    return json(await claimRoomWaitlistOffer(actor, offerId), 201);
  }, { write: true, feature: "priorityWorkflows" })(request);
}
