import type { NextRequest } from "next/server";

import { bodyObject, json } from "@/lib/partner/http";
import { roomsRoute } from "@/lib/rooms/http";
import { upcomingRoomDates } from "@/lib/rooms/policy";
import {
  createRoomsManualHold,
  listRoomsManualHolds,
} from "@/lib/rooms/console";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const date = request.nextUrl.searchParams.get("date") ?? upcomingRoomDates()[0];
  return roomsRoute(async (_innerRequest, actor) => {
    return json(await listRoomsManualHolds(actor, date));
  })(request);
}

export const POST = roomsRoute(async (request, actor) => {
  return json(await createRoomsManualHold(actor, await bodyObject(request)), 201);
}, { write: true, feature: "priorityWorkflowsOrDayOf" });
