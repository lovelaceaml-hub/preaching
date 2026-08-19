import { json } from "@/lib/partner/http";
import { roomsRoute } from "@/lib/rooms/http";
import { upcomingRoomDates } from "@/lib/rooms/policy";
import { getRoomsConsoleQueues } from "@/lib/rooms/console";

export const dynamic = "force-dynamic";

export const GET = roomsRoute(async (request, actor) => {
  const date = request.nextUrl.searchParams.get("date") ?? upcomingRoomDates()[0];
  return json(await getRoomsConsoleQueues(actor, date));
}, { feature: "priorityWorkflowsOrDayOf" });
