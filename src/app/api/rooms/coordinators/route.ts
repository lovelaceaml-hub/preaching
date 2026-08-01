import { bodyObject, json } from "@/lib/partner/http";
import { roomsRoute } from "@/lib/rooms/http";
import {
  appointRoomCoordinator,
  endRoomCoordinatorAppointment,
  listRoomCoordinators,
} from "@/lib/rooms/service";

export const dynamic = "force-dynamic";

export const GET = roomsRoute(async (_request, actor) => {
  return json(await listRoomCoordinators(actor));
});

export const POST = roomsRoute(async (request, actor) => {
  return json(await appointRoomCoordinator(actor, await bodyObject(request)), 201);
}, { write: true });

export const DELETE = roomsRoute(async (request, actor) => {
  const body = await bodyObject(request);
  const appointmentId = typeof body.appointmentId === "string" ? body.appointmentId : "";
  return json(await endRoomCoordinatorAppointment(actor, appointmentId, body));
}, { write: true });
