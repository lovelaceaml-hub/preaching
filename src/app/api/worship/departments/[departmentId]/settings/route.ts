import type { NextRequest } from "next/server";

import { bodyObject, json } from "@/lib/partner/http";
import { requireRecentPasskey } from "@/lib/partner/reauth";
import { worshipRoute } from "@/lib/worship/http";
import {
  getWorshipDepartmentSettings,
  saveWorshipDepartmentSettings,
} from "@/lib/worship/service";

export const dynamic = "force-dynamic";

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ departmentId: string }> },
) {
  const { departmentId } = await context.params;
  return worshipRoute(async (_innerRequest, actor) => {
    return json(await getWorshipDepartmentSettings(actor, departmentId));
  })(request);
}

export async function PUT(
  request: NextRequest,
  context: { params: Promise<{ departmentId: string }> },
) {
  const { departmentId } = await context.params;
  return worshipRoute(async (innerRequest, actor) => {
    await requireRecentPasskey(actor, "saving these worship instructions");
    return json(
      await saveWorshipDepartmentSettings(actor, {
        ...(await bodyObject(innerRequest)),
        departmentId,
      }),
    );
  }, { write: true })(request);
}
