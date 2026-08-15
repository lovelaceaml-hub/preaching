import { json } from "@/lib/partner/http";
import { roomsRoute } from "@/lib/rooms/http";
import { roomsPushPublicKey } from "@/lib/rooms/push";

export const dynamic = "force-dynamic";

export const GET = roomsRoute(async () => {
  return json(await roomsPushPublicKey());
}, { feature: "priorityWorkflowsOrDayOf" });
