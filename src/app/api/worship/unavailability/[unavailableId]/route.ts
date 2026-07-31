import type { NextRequest } from "next/server";

import { json } from "@/lib/partner/http";
import { worshipRoute } from "@/lib/worship/http";
import { revokeWorshipUnavailability } from "@/lib/worship/service";

export const dynamic = "force-dynamic";

export async function DELETE(
  request: NextRequest,
  context: { params: Promise<{ unavailableId: string }> },
) {
  const { unavailableId } = await context.params;
  return worshipRoute(async (_innerRequest, actor) => {
    return json(await revokeWorshipUnavailability(actor, unavailableId));
  }, { write: true })(request);
}
