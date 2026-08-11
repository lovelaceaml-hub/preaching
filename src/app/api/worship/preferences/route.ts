import { bodyObject, json } from "@/lib/partner/http";
import { worshipRoute } from "@/lib/worship/http";
import {
  getWorshipMemberPreferences,
  saveWorshipMemberPreferences,
} from "@/lib/worship/member-settings";

export const dynamic = "force-dynamic";

export const GET = worshipRoute(async (_request, actor) =>
  json(await getWorshipMemberPreferences(actor)));

export const PUT = worshipRoute(async (request, actor) =>
  json(await saveWorshipMemberPreferences(actor, await bodyObject(request))),
{ write: true });
