import type { NextRequest } from "next/server";

import { bodyObject, json } from "@/lib/partner/http";
import { roomsRoute } from "@/lib/rooms/http";
import {
  getRoomsConsoleReservation,
  updateRoomsConsoleReservation,
} from "@/lib/rooms/console";

export const dynamic = "force-dynamic";

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ reservationId: string }> },
) {
  const { reservationId } = await context.params;
  return roomsRoute(async (_innerRequest, actor) => {
    return json(await getRoomsConsoleReservation(actor, reservationId));
  }, { feature: "priorityWorkflowsOrDayOf" })(request);
}

export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ reservationId: string }> },
) {
  const { reservationId } = await context.params;
  return roomsRoute(async (innerRequest, actor) => {
    return json(await updateRoomsConsoleReservation(
      actor,
      reservationId,
      await bodyObject(innerRequest),
    ));
  }, { write: true, feature: "priorityWorkflowsOrDayOf" })(request);
}
