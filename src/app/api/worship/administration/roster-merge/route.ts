import type { NextRequest } from "next/server";

import { bodyObject, json } from "@/lib/partner/http";
import { worshipRoute } from "@/lib/worship/http";
import { mergeWorshipRosterEntries } from "@/lib/worship/service";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export const POST = worshipRoute(async (request: NextRequest, actor) =>
  json(await mergeWorshipRosterEntries(actor, await bodyObject(request))),
{ write: true });
