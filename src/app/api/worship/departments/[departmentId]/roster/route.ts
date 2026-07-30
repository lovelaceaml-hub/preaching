import type { NextRequest } from "next/server";

import { bodyObject, json } from "@/lib/partner/http";
import { requireRecentPasskey } from "@/lib/partner/reauth";
import { worshipRoute } from "@/lib/worship/http";
import {
  createWorshipRosterEntry,
  listWorshipRoster,
} from "@/lib/worship/service";

export const dynamic = "force-dynamic";

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ departmentId: string }> },
) {
  const { departmentId } = await context.params;
  return worshipRoute(async (innerRequest, actor) => {
    return json(
      await listWorshipRoster(actor, departmentId, {
        includeArchived:
          innerRequest.nextUrl.searchParams.get("includeArchived") === "1",
      }),
    );
  })(request);
}

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ departmentId: string }> },
) {
  const { departmentId } = await context.params;
  return worshipRoute(async (innerRequest, actor) => {
    await requireRecentPasskey(actor, "adding this worship roster member");
    return json(
      await createWorshipRosterEntry(actor, {
        ...(await bodyObject(innerRequest)),
        departmentId,
      }),
      201,
    );
  }, { write: true })(request);
}
