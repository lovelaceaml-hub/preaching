import { json } from "@/lib/partner/http";
import { roomsRoute } from "@/lib/rooms/http";
import { listRoomRestorationHolds } from "@/lib/rooms/overrides";

export const dynamic = "force-dynamic";

export const GET = roomsRoute(async (_request, actor) => {
  return json(await listRoomRestorationHolds(actor));
}, { feature: "priorityWorkflows" });
