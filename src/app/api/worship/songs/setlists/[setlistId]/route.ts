import type { NextRequest } from "next/server";

import { bodyObject, json } from "@/lib/partner/http";
import { songPlannerRoute } from "@/lib/worship/http";
import { saveSongSetlist } from "@/lib/worship/songs";

export const dynamic = "force-dynamic";

export async function PUT(
  request: NextRequest,
  context: { params: Promise<{ setlistId: string }> },
) {
  const { setlistId } = await context.params;
  return songPlannerRoute(
    async (innerRequest, actor) => {
      return json(
        await saveSongSetlist(actor, setlistId, await bodyObject(innerRequest)),
      );
    },
    { write: true },
  )(request);
}
