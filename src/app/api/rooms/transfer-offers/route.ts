import { json } from "@/lib/partner/http";
import { listRoomTransferOffers } from "@/lib/rooms/day-of";
import { roomsRoute } from "@/lib/rooms/http";

export const dynamic = "force-dynamic";

export const GET = roomsRoute(async (_request, actor) => {
  return json(await listRoomTransferOffers(actor));
}, { feature: "dayOfEnhancements" });
