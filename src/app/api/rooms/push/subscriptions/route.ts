import { bodyObject, json } from "@/lib/partner/http";
import { roomsRoute } from "@/lib/rooms/http";
import {
  revokeRoomsPushSubscription,
  saveRoomsPushSubscription,
  roomsPushSubscriptionStatus,
} from "@/lib/rooms/push";

export const dynamic = "force-dynamic";

export const POST = roomsRoute(async (request, actor) => {
  const body = await bodyObject(request);
  if (body.action === "status") {
    return json(await roomsPushSubscriptionStatus(actor.user.id, body.endpoint));
  }
  return json(await saveRoomsPushSubscription(actor.user.id, body.subscription ?? body));
}, { write: true, feature: "priorityWorkflowsOrDayOf" });

export const DELETE = roomsRoute(async (request, actor) => {
  const body = await bodyObject(request);
  return json(await revokeRoomsPushSubscription(actor.user.id, body.endpoint));
}, { write: true, feature: "priorityWorkflowsOrDayOf" });
