import { bodyObject, json } from "@/lib/partner/http";
import { roomsRoute } from "@/lib/rooms/http";
import { upcomingRoomDates } from "@/lib/rooms/policy";
import {
  approveLegacyRoomReservation,
  cancelRoomReservation,
  createManagedRoomReservation,
  endRoomReservationEarly,
  getRoomsManagementSnapshot,
} from "@/lib/rooms/service";
import { RoomsDataError } from "@/lib/rooms/types";
import { isRoomsMemberBookingEnabled } from "@/lib/rooms/flags";

export const dynamic = "force-dynamic";

export const GET = roomsRoute(async (request, actor) => {
  const date = request.nextUrl.searchParams.get("date") ?? upcomingRoomDates()[0];
  return json(await getRoomsManagementSnapshot(actor, date));
});

export const POST = roomsRoute(async (request, actor) => {
  const body = await bodyObject(request);
  const action = typeof body.action === "string" ? body.action : "direct-add";
  const reservationId = typeof body.reservationId === "string" ? body.reservationId : "";
  if (action === "direct-add") {
    if (!isRoomsMemberBookingEnabled()) {
      throw new RoomsDataError("not_found", "Resource not found.", 404);
    }
    return json(await createManagedRoomReservation(actor, body), 201);
  }
  if (action === "approve-legacy") {
    return json(await approveLegacyRoomReservation(actor, reservationId));
  }
  if (action === "cancel") {
    return json(await cancelRoomReservation(actor, reservationId, {
      manager: true,
      reason: typeof body.reason === "string" ? body.reason : undefined,
    }));
  }
  if (action === "end-early") {
    return json(await endRoomReservationEarly(actor, reservationId, body.end, { manager: true }));
  }
  throw new RoomsDataError("invalid_action", "Choose a valid Room Coordinator action.");
}, { write: true });
