import type { NextRequest } from "next/server";

import { json } from "@/lib/partner/http";
import { worshipRoute } from "@/lib/worship/http";
import { getWorshipDepartmentWorkspace } from "@/lib/worship/service";

export const dynamic = "force-dynamic";

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ departmentId: string }> },
) {
  const { departmentId } = await context.params;
  return worshipRoute(async (innerRequest, actor) => {
    return json(
      await getWorshipDepartmentWorkspace(actor, departmentId, {
        fromDate: innerRequest.nextUrl.searchParams.get("from") ?? undefined,
        throughDate:
          innerRequest.nextUrl.searchParams.get("through") ?? undefined,
      }),
    );
  })(request);
}
