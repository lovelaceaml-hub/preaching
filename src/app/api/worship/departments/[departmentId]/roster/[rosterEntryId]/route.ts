import type { NextRequest } from "next/server";

import { bodyObject, json } from "@/lib/partner/http";
import { worshipRoute } from "@/lib/worship/http";
import {
  archiveWorshipRosterEntry,
  updateWorshipRosterEntry,
} from "@/lib/worship/service";

export const dynamic = "force-dynamic";

export async function PATCH(
  request: NextRequest,
  context: {
    params: Promise<{ departmentId: string; rosterEntryId: string }>;
  },
) {
  const { rosterEntryId } = await context.params;
  return worshipRoute(async (innerRequest, actor) => {
    return json(
      await updateWorshipRosterEntry(
        actor,
        rosterEntryId,
        await bodyObject(innerRequest),
      ),
    );
  }, { write: true })(request);
}

export async function DELETE(
  request: NextRequest,
  context: {
    params: Promise<{ departmentId: string; rosterEntryId: string }>;
  },
) {
  const { rosterEntryId } = await context.params;
  return worshipRoute(async (_innerRequest, actor) => {
    return json(await archiveWorshipRosterEntry(actor, rosterEntryId));
  }, { write: true })(request);
}
