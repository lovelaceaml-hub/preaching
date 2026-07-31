import type { NextRequest } from "next/server";

import { bodyObject, json } from "@/lib/partner/http";
import { worshipRoute } from "@/lib/worship/http";
import { submitWorshipChangeRequest } from "@/lib/worship/service";

export const dynamic = "force-dynamic";

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ assignmentId: string }> },
) {
  const { assignmentId } = await context.params;
  return worshipRoute(async (innerRequest, actor) => {
    return json(
      await submitWorshipChangeRequest(
        actor,
        assignmentId,
        await bodyObject(innerRequest),
      ),
      201,
    );
  }, { write: true })(request);
}
