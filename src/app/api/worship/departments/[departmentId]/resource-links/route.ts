import type { NextRequest } from "next/server";

import { bodyObject, json } from "@/lib/partner/http";
import { worshipRoute } from "@/lib/worship/http";
import {
  createWorshipResourceLink,
  listWorshipResourceLinks,
} from "@/lib/worship/service";

export const dynamic = "force-dynamic";

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ departmentId: string }> },
) {
  const { departmentId } = await context.params;
  return worshipRoute(async (_innerRequest, actor) => {
    return json(await listWorshipResourceLinks(actor, departmentId));
  })(request);
}

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ departmentId: string }> },
) {
  const { departmentId } = await context.params;
  return worshipRoute(async (innerRequest, actor) => {
    return json(
      await createWorshipResourceLink(
        actor,
        departmentId,
        await bodyObject(innerRequest),
      ),
      201,
    );
  }, { write: true })(request);
}
