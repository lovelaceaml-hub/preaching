import type { NextRequest } from "next/server";

import { bodyObject, json } from "@/lib/partner/http";
import { roomsRoute } from "@/lib/rooms/http";
import { revokeRoomsTransferAsCoordinator } from "@/lib/rooms/console";

export const dynamic = "force-dynamic";

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ offerId: string }> },
) {
  const { offerId } = await context.params;
  return roomsRoute(async (innerRequest, actor) => {
    return json(await revokeRoomsTransferAsCoordinator(
      actor,
      offerId,
      await bodyObject(innerRequest),
    ));
  }, { write: true, feature: "dayOfEnhancements" })(request);
}
