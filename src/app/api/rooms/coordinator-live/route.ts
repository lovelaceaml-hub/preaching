import { json } from "@/lib/partner/http";
import { roomsRoute } from "@/lib/rooms/http";
import { upcomingRoomDates } from "@/lib/rooms/policy";
import { getRoomsCoordinatorLiveProjection } from "@/lib/rooms/service";

export const dynamic = "force-dynamic";

/** Read-only coordinator board data; mutation details stay on `/api/rooms/manage`. */
export const GET = roomsRoute(async (request, actor) => {
  const date = request.nextUrl.searchParams.get("date") ?? upcomingRoomDates()[0];
  return json(await getRoomsCoordinatorLiveProjection(actor, date));
}, { feature: "priorityWorkflowsOrDayOf" });
