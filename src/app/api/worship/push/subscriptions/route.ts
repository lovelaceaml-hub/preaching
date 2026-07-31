import { bodyObject, json } from "@/lib/partner/http";
import { worshipRoute } from "@/lib/worship/http";
import {
  revokeWorshipPushSubscription,
  saveWorshipPushSubscription,
} from "@/lib/worship/push";

export const dynamic = "force-dynamic";

export const POST = worshipRoute(async (request, actor) => {
  const body = await bodyObject(request);
  const subscription = body.subscription ?? body;
  return json(
    await saveWorshipPushSubscription(actor.user.id, subscription),
    201,
  );
}, { write: true });

export const DELETE = worshipRoute(async (request, actor) => {
  const body = await bodyObject(request);
  return json(
    await revokeWorshipPushSubscription(actor.user.id, body.endpoint),
  );
}, { write: true });
