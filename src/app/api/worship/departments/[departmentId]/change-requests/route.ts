import type { NextRequest } from "next/server";

import { json } from "@/lib/partner/http";
import { worshipRoute } from "@/lib/worship/http";
import { listWorshipChangeRequests } from "@/lib/worship/service";

export const dynamic = "force-dynamic";

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ departmentId: string }> },
) {
  const { departmentId } = await context.params;
  return worshipRoute(async (_innerRequest, actor) => {
    return json(await listWorshipChangeRequests(actor, departmentId));
  })(request);
}
