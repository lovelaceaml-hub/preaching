import type { NextRequest } from "next/server";

import { json } from "@/lib/partner/http";
import { songPlannerRoute } from "@/lib/worship/http";
import { getSongPlannerSnapshot } from "@/lib/worship/songs";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  return songPlannerRoute(async (_innerRequest, actor) =>
    json(await getSongPlannerSnapshot(actor)),
  )(request);
}
