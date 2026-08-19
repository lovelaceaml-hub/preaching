import { json } from "@/lib/partner/http";
import { roomsRoute } from "@/lib/rooms/http";
import { getRoomsConsoleSummary } from "@/lib/rooms/console";

export const dynamic = "force-dynamic";

export const GET = roomsRoute(async (request, actor) => {
  return json(await getRoomsConsoleSummary(
    actor,
    request.nextUrl.searchParams.get("days") ?? 30,
  ));
}, { feature: "priorityWorkflowsOrDayOf" });
