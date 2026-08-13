import { bodyObject, json } from "@/lib/partner/http";
import { roomsRoute } from "@/lib/rooms/http";
import { createRoomReservation } from "@/lib/rooms/service";

export const dynamic = "force-dynamic";

export const POST = roomsRoute(async (request, actor) => {
  return json(await createRoomReservation(actor, await bodyObject(request)), 201);
}, { write: true, feature: "memberBooking" });
