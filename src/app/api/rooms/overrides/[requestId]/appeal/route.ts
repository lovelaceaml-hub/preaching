import type { NextRequest } from "next/server";

import { bodyObject, json } from "@/lib/partner/http";
import { roomsRoute } from "@/lib/rooms/http";
import { appealRoomOverrideDecision } from "@/lib/rooms/overrides";

export const dynamic = "force-dynamic";

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ requestId: string }> },
) {
  const { requestId } = await context.params;
  return roomsRoute(async (innerRequest, actor) => {
    return json(await appealRoomOverrideDecision(
      actor,
      requestId,
      await bodyObject(innerRequest),
    ), 201);
  }, { write: true, feature: "priorityWorkflows" })(request);
}
