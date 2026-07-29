import { json, partnerRoute, requireRouteActor } from "@/lib/partner/http";
import {
  createCalendarFeed,
  revokeCalendarFeed,
} from "@/lib/partner/calendar-feed";

export const dynamic = "force-dynamic";

export const POST = partnerRoute(async (_req, nullableActor) => {
  return json(await createCalendarFeed(requireRouteActor(nullableActor)), 201);
}, { auth: true, write: true });

export const DELETE = partnerRoute(async (_req, nullableActor) => {
  return json(await revokeCalendarFeed(requireRouteActor(nullableActor)));
}, { auth: true, write: true });
