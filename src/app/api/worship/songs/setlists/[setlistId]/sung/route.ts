import type { NextRequest } from "next/server";

import { requireWorshipPrivilegedStepUp } from "@/app/api/worship/_route-security";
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
      await requireWorshipPrivilegedStepUp(actor, "marking this service sung");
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
      await requireWorshipPrivilegedStepUp(actor, "undoing this mark-sung");
      return json(await undoSongSetlistSung(actor, setlistId));
    },
    { write: true },
  )(request);
}
