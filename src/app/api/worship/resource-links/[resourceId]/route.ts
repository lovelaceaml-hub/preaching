import type { NextRequest } from "next/server";

import { json } from "@/lib/partner/http";
import { worshipRoute } from "@/lib/worship/http";
import { archiveWorshipResourceLink } from "@/lib/worship/service";

export const dynamic = "force-dynamic";

export async function DELETE(
  request: NextRequest,
  context: { params: Promise<{ resourceId: string }> },
) {
  const { resourceId } = await context.params;
  return worshipRoute(async (_innerRequest, actor) => {
    return json(await archiveWorshipResourceLink(actor, resourceId));
  }, { write: true })(request);
}
