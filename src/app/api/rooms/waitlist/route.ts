import { bodyObject, json } from "@/lib/partner/http";
import { roomsRoute } from "@/lib/rooms/http";
import { joinRoomWaitlist, listRoomWaitlist } from "@/lib/rooms/waitlist";

export const dynamic = "force-dynamic";

export const GET = roomsRoute(async (_request, actor) => {
  return json(await listRoomWaitlist(actor));
}, { feature: "priorityWorkflows" });

export const POST = roomsRoute(async (request, actor) => {
  return json(await joinRoomWaitlist(actor, await bodyObject(request)), 201);
}, { write: true, feature: "priorityWorkflows" });
