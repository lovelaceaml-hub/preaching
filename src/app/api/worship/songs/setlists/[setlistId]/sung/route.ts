import type { NextRequest } from "next/server";

import { json } from "@/lib/partner/http";
import { songPlannerRoute } from "@/lib/worship/http";
import {
  markSongSetlistSung,
  undoSongSetlistSung,
} from "@/lib/worship/songs";

export const dynamic = "force-dynamic";

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ setlistId: string }> },
) {
  const { setlistId } = await context.params;
  return songPlannerRoute(
    async (_innerRequest, actor) => {
      return json(await markSongSetlistSung(actor, setlistId));
    },
    { write: true },
  )(request);
}

export async function DELETE(
  request: NextRequest,
  context: { params: Promise<{ setlistId: string }> },
) {
  const { setlistId } = await context.params;
  return songPlannerRoute(
    async (_innerRequest, actor) => {
      return json(await undoSongSetlistSung(actor, setlistId));
    },
    { write: true },
  )(request);
}
