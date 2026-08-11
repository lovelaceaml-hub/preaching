import type { NextRequest } from "next/server";

import { bodyObject, json } from "@/lib/partner/http";
import { worshipRoute } from "@/lib/worship/http";
import { declineWorshipChangeRequest } from "@/lib/worship/service";

export const dynamic = "force-dynamic";

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ requestId: string }> },
) {
  const { requestId } = await context.params;
  return worshipRoute(async (innerRequest, actor) => {
    return json(
      await declineWorshipChangeRequest(
        actor,
        requestId,
        await bodyObject(innerRequest),
      ),
    );
  }, { write: true })(request);
}
