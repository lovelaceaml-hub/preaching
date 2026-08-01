import { json } from "@/lib/partner/http";
import { roomsRoute } from "@/lib/rooms/http";
import { upcomingRoomDates } from "@/lib/rooms/policy";
import { getRoomsSnapshot } from "@/lib/rooms/service";

export const dynamic = "force-dynamic";

export const GET = roomsRoute(async (request, actor) => {
  const date = request.nextUrl.searchParams.get("date") ?? upcomingRoomDates()[0];
  return json(await getRoomsSnapshot(actor, date));
});
