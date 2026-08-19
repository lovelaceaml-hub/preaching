import type { NextRequest } from "next/server";

import { json } from "@/lib/partner/http";
import { roomsRoute } from "@/lib/rooms/http";
import { getRoomsManualHold } from "@/lib/rooms/console";

export const dynamic = "force-dynamic";

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ holdId: string }> },
) {
  const { holdId } = await context.params;
  return roomsRoute(async (_innerRequest, actor) => {
    return json(await getRoomsManualHold(actor, holdId));
  })(request);
}
