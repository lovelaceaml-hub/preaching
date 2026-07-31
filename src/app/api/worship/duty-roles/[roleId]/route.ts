import type { NextRequest } from "next/server";

import { bodyObject, json } from "@/lib/partner/http";
import { requireRecentPasskey } from "@/lib/partner/reauth";
import { worshipRoute } from "@/lib/worship/http";
import {
  archiveWorshipDutyRole,
  deleteUnusedWorshipDutyRole,
  updateWorshipDutyRole,
} from "@/lib/worship/service";

export const dynamic = "force-dynamic";

export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ roleId: string }> },
) {
  const { roleId } = await context.params;
  return worshipRoute(async (innerRequest, actor) => {
    await requireRecentPasskey(actor, "updating this worship duty role");
    return json(
      await updateWorshipDutyRole(
        actor,
        roleId,
        await bodyObject(innerRequest),
      ),
    );
  }, { write: true })(request);
}

export async function DELETE(
  request: NextRequest,
  context: { params: Promise<{ roleId: string }> },
) {
  const { roleId } = await context.params;
  return worshipRoute(async (innerRequest, actor) => {
    await requireRecentPasskey(actor, "removing this worship duty role");
    const permanent =
      innerRequest.nextUrl.searchParams.get("permanent") === "1";
    return json(
      permanent
        ? await deleteUnusedWorshipDutyRole(actor, roleId, {
          expectedSheetRevision:
            innerRequest.nextUrl.searchParams.get("expectedSheetRevision"),
        })
        : await archiveWorshipDutyRole(actor, roleId, {
          expectedSheetRevision:
            innerRequest.nextUrl.searchParams.get("expectedSheetRevision"),
        }),
    );
  }, { write: true })(request);
}
