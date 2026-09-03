import type { NextRequest } from "next/server";

import { bodyObject, json } from "@/lib/partner/http";
import { cancelWorshipAuthoredService } from "@/lib/worship/authoring";
import { worshipAuthoringRoute } from "@/lib/worship/http";

export const dynamic = "force-dynamic";

/**
 * Cancel an authored service. The row survives with state `cancelled` and a
 * new version, so the members who already saw the service can be told it is
 * off and the history stays readable. A reason is required.
 */
export async function POST(
  request: NextRequest,
  context: { params: Promise<{ serviceId: string }> },
) {
  const { serviceId } = await context.params;
  return worshipAuthoringRoute(async (innerRequest, actor) => {
    const result = await cancelWorshipAuthoredService(
      actor,
      serviceId,
      await bodyObject(innerRequest),
      innerRequest.headers.get("idempotency-key"),
    );
    const response = json(result.body, result.status);
    if (result.replay) response.headers.set("X-Idempotent-Replay", "1");
    return response;
  }, { write: true })(request);
}
