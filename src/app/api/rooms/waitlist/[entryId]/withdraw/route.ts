import type { NextRequest } from "next/server";

import { json } from "@/lib/partner/http";
import { roomsRoute } from "@/lib/rooms/http";
import { withdrawRoomWaitlist } from "@/lib/rooms/waitlist";

export const dynamic = "force-dynamic";

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ entryId: string }> },
) {
  const { entryId } = await context.params;
  return roomsRoute(async (_innerRequest, actor) => {
    return json(await withdrawRoomWaitlist(actor, entryId));
  }, { write: true, feature: "priorityWorkflows" })(request);
}
