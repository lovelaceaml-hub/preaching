import type { NextRequest } from "next/server";

import { json } from "@/lib/partner/http";
import { roomsRoute } from "@/lib/rooms/http";
import { claimRoomRestorationHold } from "@/lib/rooms/overrides";

export const dynamic = "force-dynamic";

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ holdId: string }> },
) {
  const { holdId } = await context.params;
  return roomsRoute(async (_innerRequest, actor) => {
    return json(await claimRoomRestorationHold(actor, holdId), 201);
  }, { write: true, feature: "priorityWorkflows" })(request);
}
