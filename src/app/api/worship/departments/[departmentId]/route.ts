import type { NextRequest } from "next/server";

import { bodyObject, json } from "@/lib/partner/http";
import { requireRecentPasskey } from "@/lib/partner/reauth";
import { worshipRoute } from "@/lib/worship/http";
import {
  archiveWorshipDepartment,
  deleteUnusedWorshipDepartment,
  updateWorshipDepartment,
} from "@/lib/worship/service";

export const dynamic = "force-dynamic";

export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ departmentId: string }> },
) {
  const { departmentId } = await context.params;
  return worshipRoute(async (innerRequest, actor) => {
    await requireRecentPasskey(actor, "updating this worship department");
    return json(
      await updateWorshipDepartment(
        actor,
        departmentId,
        await bodyObject(innerRequest),
      ),
    );
  }, { write: true })(request);
}

export async function DELETE(
  request: NextRequest,
  context: { params: Promise<{ departmentId: string }> },
) {
  const { departmentId } = await context.params;
  return worshipRoute(async (innerRequest, actor) => {
    await requireRecentPasskey(actor, "removing this worship department");
    const permanent =
      innerRequest.nextUrl.searchParams.get("permanent") === "1";
    return json(
      permanent
        ? await deleteUnusedWorshipDepartment(actor, departmentId)
        : await archiveWorshipDepartment(actor, departmentId),
    );
  }, { write: true })(request);
}
