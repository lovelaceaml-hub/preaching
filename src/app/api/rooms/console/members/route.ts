import { json } from "@/lib/partner/http";
import { roomsRoute } from "@/lib/rooms/http";
import { listRoomsConsoleMembers } from "@/lib/rooms/console";

export const dynamic = "force-dynamic";

export const GET = roomsRoute(async (_request, actor) => {
  return json(await listRoomsConsoleMembers(actor));
}, { feature: "priorityWorkflowsOrDayOf" });
