import type { NextRequest } from "next/server";

import { requireWorshipPrivilegedStepUp } from "@/app/api/worship/_route-security";
import { bodyObject, json } from "@/lib/partner/http";
import { songPlannerRoute } from "@/lib/worship/http";
import { backfillSongSung } from "@/lib/worship/songs";

export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  return songPlannerRoute(
    async (innerRequest, actor) => {
      await requireWorshipPrivilegedStepUp(actor, "backfilling a song's history");
      return json(await backfillSongSung(actor, await bodyObject(innerRequest)));
    },
    { write: true },
  )(request);
}
