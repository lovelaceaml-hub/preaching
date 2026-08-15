import { bodyObject, json } from "@/lib/partner/http";
import { roomsRoute } from "@/lib/rooms/http";
import { suspendRoomOverridePrivileges } from "@/lib/rooms/overrides";

export const dynamic = "force-dynamic";

export const POST = roomsRoute(async (request, actor) => {
  return json(await suspendRoomOverridePrivileges(actor, await bodyObject(request)), 201);
}, { write: true, feature: "priorityWorkflows" });
