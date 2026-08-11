import { bodyObject, json } from "@/lib/partner/http";
import type { NextRequest } from "next/server";
import { worshipRoute } from "@/lib/worship/http";
import { revealWorshipSensitiveDetail } from "@/lib/worship/service";

export const dynamic = "force-dynamic";

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ detailType: string; detailId: string }> },
) {
  const { detailType, detailId } = await context.params;
  return worshipRoute(
    async (innerRequest, actor) => {
      const body = await bodyObject(innerRequest);
      return json(
        await revealWorshipSensitiveDetail(actor, {
          detailType,
          detailId,
          purpose: body.purpose,
        }),
      );
    },
    { write: true },
  )(request);
}
