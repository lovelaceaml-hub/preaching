import { bodyObject, json } from "@/lib/partner/http";
import { roomsRoute } from "@/lib/rooms/http";
import { findRoomOverrideAlternatives } from "@/lib/rooms/overrides";

export const dynamic = "force-dynamic";

// A read that takes a body: the client asks what else would work before the
// override form opens. No retry key, because nothing is written.
export const POST = roomsRoute(async (request, actor) => {
  return json(await findRoomOverrideAlternatives(actor, await bodyObject(request)));
}, { write: true, requireIdempotency: false, feature: "priorityWorkflows" });
