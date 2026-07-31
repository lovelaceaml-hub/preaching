import type { NextRequest } from "next/server";

import { json } from "@/lib/partner/http";
import { worshipRoute } from "@/lib/worship/http";
import { cancelWorshipChangeRequest } from "@/lib/worship/service";

export const dynamic = "force-dynamic";

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ requestId: string }> },
) {
  const { requestId } = await context.params;
  return worshipRoute(async (_innerRequest, actor) => {
    return json(await cancelWorshipChangeRequest(actor, requestId));
  }, { write: true })(request);
}
