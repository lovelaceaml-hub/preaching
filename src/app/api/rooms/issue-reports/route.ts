import { bodyObject, json } from "@/lib/partner/http";
import { listRoomResourceIssues, reportRoomResourceIssue } from "@/lib/rooms/day-of";
import { roomsRoute } from "@/lib/rooms/http";

export const dynamic = "force-dynamic";

export const GET = roomsRoute(async (_request, actor) => {
  return json(await listRoomResourceIssues(actor));
}, { feature: "dayOfEnhancements" });

export const POST = roomsRoute(async (request, actor) => {
  return json(await reportRoomResourceIssue(actor, await bodyObject(request)), 201);
}, { write: true, feature: "dayOfEnhancements" });
