import { bodyObject, json } from "@/lib/partner/http";
import { roomsRoute } from "@/lib/rooms/http";
import { listRoomOverrideQueue, submitRoomOverrideRequest } from "@/lib/rooms/overrides";

export const dynamic = "force-dynamic";

export const GET = roomsRoute(async (_request, actor) => {
  return json(await listRoomOverrideQueue(actor));
}, { feature: "priorityWorkflows" });

export const POST = roomsRoute(async (request, actor) => {
  return json(await submitRoomOverrideRequest(actor, await bodyObject(request)), 201);
}, { write: true, feature: "priorityWorkflows" });
