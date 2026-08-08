import type { NextRequest } from "next/server";

import { bodyObject, json } from "@/lib/partner/http";
import { worshipRoute } from "@/lib/worship/http";
import { importWorshipRosterCsv } from "@/lib/worship/service";

export const dynamic = "force-dynamic";

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ departmentId: string }> },
) {
  const { departmentId } = await context.params;
  return worshipRoute(async (innerRequest, actor) => {
    return json(
      await importWorshipRosterCsv(actor, {
        ...(await bodyObject(innerRequest)),
        departmentId,
      }),
    );
  }, { write: true })(request);
}
