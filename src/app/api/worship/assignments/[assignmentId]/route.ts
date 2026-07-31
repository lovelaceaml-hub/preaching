import type { NextRequest } from "next/server";

import { json } from "@/lib/partner/http";
import { requireRecentPasskey } from "@/lib/partner/reauth";
import { worshipRoute } from "@/lib/worship/http";
import { cancelWorshipAssignment } from "@/lib/worship/service";

export const dynamic = "force-dynamic";

export async function DELETE(
  request: NextRequest,
  context: { params: Promise<{ assignmentId: string }> },
) {
  const { assignmentId } = await context.params;
  return worshipRoute(async (_innerRequest, actor) => {
    await requireRecentPasskey(actor, "removing this worship assignment");
    return json(await cancelWorshipAssignment(actor, assignmentId));
  }, { write: true })(request);
}
