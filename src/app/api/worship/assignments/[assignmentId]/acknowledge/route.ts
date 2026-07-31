import type { NextRequest } from "next/server";

import { json } from "@/lib/partner/http";
import { worshipRoute } from "@/lib/worship/http";
import { acknowledgeWorshipAssignment } from "@/lib/worship/service";

export const dynamic = "force-dynamic";

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ assignmentId: string }> },
) {
  const { assignmentId } = await context.params;
  return worshipRoute(async (_innerRequest, actor) => {
    return json(await acknowledgeWorshipAssignment(actor, assignmentId));
  }, { write: true })(request);
}
