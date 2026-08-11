import { json } from "@/lib/partner/http";
import { worshipRoute } from "@/lib/worship/http";
import {
  createWorshipCalendarFeed,
  revokeWorshipCalendarFeed,
} from "@/lib/worship/member-settings";

export const dynamic = "force-dynamic";

export const POST = worshipRoute(async (_request, actor) =>
  json(await createWorshipCalendarFeed(actor), 201), { write: true });

export const DELETE = worshipRoute(async (_request, actor) =>
  json(await revokeWorshipCalendarFeed(actor)), { write: true });
