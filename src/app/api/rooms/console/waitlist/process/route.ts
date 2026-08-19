import { json } from "@/lib/partner/http";
import { roomsRoute } from "@/lib/rooms/http";
import { processRoomsWaitlistNow } from "@/lib/rooms/console";

export const dynamic = "force-dynamic";

export const POST = roomsRoute(async (_request, actor) => {
  return json(await processRoomsWaitlistNow(actor));
}, { write: true, feature: "priorityWorkflows" });
