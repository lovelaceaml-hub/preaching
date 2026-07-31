import type { NextRequest } from "next/server";

import { bodyObject, json } from "@/lib/partner/http";
import { requireRecentPasskey } from "@/lib/partner/reauth";
import { confirmWorshipRoster } from "@/lib/worship/db";
import { worshipRoute } from "@/lib/worship/http";
import { WorshipDataError } from "@/lib/worship/types";

export const dynamic = "force-dynamic";

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ departmentId: string }> },
) {
  const { departmentId } = await context.params;
  return worshipRoute(async (innerRequest, actor) => {
    const body = await bodyObject(innerRequest);
    const expectedRevision = Number(body.expectedRevision);
    if (!Number.isInteger(expectedRevision) || expectedRevision < 1) {
      throw new WorshipDataError(
        "invalid_roster_revision",
        "Review the current roster before confirming it.",
      );
    }
    await requireRecentPasskey(actor, "confirming this department roster");
    return json(
      await confirmWorshipRoster(
        actor.user.id,
        departmentId,
        expectedRevision,
      ),
    );
  }, { write: true })(request);
}
