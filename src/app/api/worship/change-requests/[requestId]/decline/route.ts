import type { NextRequest } from "next/server";

import { json } from "@/lib/partner/http";
import { requireRecentPasskey } from "@/lib/partner/reauth";
import { worshipRoute } from "@/lib/worship/http";
import { declineWorshipChangeRequest } from "@/lib/worship/service";

export const dynamic = "force-dynamic";

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ requestId: string }> },
) {
  const { requestId } = await context.params;
  return worshipRoute(async (_innerRequest, actor) => {
    await requireRecentPasskey(actor, "declining this worship duty change");
    return json(await declineWorshipChangeRequest(actor, requestId));
  }, { write: true })(request);
}
