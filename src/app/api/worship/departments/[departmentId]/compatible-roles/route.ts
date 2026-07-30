import type { NextRequest } from "next/server";

import { bodyObject, json } from "@/lib/partner/http";
import { requireRecentPasskey } from "@/lib/partner/reauth";
import { worshipRoute } from "@/lib/worship/http";
import {
  listWorshipCompatibleRolePairs,
  replaceWorshipCompatibleRolePairs,
} from "@/lib/worship/service";

export const dynamic = "force-dynamic";

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ departmentId: string }> },
) {
  const { departmentId } = await context.params;
  return worshipRoute(async (_innerRequest, actor) => {
    return json(await listWorshipCompatibleRolePairs(actor, departmentId));
  })(request);
}

export async function PUT(
  request: NextRequest,
  context: { params: Promise<{ departmentId: string }> },
) {
  const { departmentId } = await context.params;
  return worshipRoute(async (innerRequest, actor) => {
    await requireRecentPasskey(actor, "changing compatible worship duties");
    return json(
      await replaceWorshipCompatibleRolePairs(
        actor,
        departmentId,
        await bodyObject(innerRequest),
      ),
    );
  }, { write: true })(request);
}
