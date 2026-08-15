import type { NextRequest } from "next/server";

import { bodyObject, json } from "@/lib/partner/http";
import { acknowledgeRoomResourceIssue } from "@/lib/rooms/day-of";
import { roomsRoute } from "@/lib/rooms/http";

export const dynamic = "force-dynamic";

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ reportId: string }> },
) {
  const { reportId } = await context.params;
  return roomsRoute(async (innerRequest, actor) => {
    return json(await acknowledgeRoomResourceIssue(
      actor,
      reportId,
      await bodyObject(innerRequest),
    ));
  }, { write: true, feature: "dayOfEnhancements" })(request);
}
