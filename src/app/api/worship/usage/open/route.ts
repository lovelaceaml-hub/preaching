import type { NextRequest } from "next/server";

import { bodyObject, json } from "@/lib/partner/http";
import { worshipRoute } from "@/lib/worship/http";
import { recordWorshipOpen } from "@/lib/worship/administration";

export const dynamic = "force-dynamic";

export const POST = worshipRoute(async (request: NextRequest, actor) =>
  json(await recordWorshipOpen(actor, await bodyObject(request))),
{ write: true });
