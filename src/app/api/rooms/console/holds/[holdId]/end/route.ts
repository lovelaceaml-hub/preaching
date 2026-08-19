import type { NextRequest } from "next/server";

import { bodyObject, json } from "@/lib/partner/http";
import { roomsRoute } from "@/lib/rooms/http";
import { endRoomsManualHold } from "@/lib/rooms/console";

export const dynamic = "force-dynamic";

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ holdId: string }> },
) {
  const { holdId } = await context.params;
  return roomsRoute(async (innerRequest, actor) => {
    return json(await endRoomsManualHold(actor, holdId, await bodyObject(innerRequest)));
  }, { write: true })(request);
}
