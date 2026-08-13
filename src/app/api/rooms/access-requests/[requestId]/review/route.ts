import type { NextRequest } from "next/server";

import { bodyObject, json, partnerRoute, requireRouteActor } from "@/lib/partner/http";
import { PartnerError } from "@/lib/partner/types";
import { reviewRoomAccessRequest } from "@/lib/rooms/access";
import { withStudyRoomsEnabled } from "@/lib/rooms/http";
import { RoomsDataError } from "@/lib/rooms/types";

export const dynamic = "force-dynamic";

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ requestId: string }> },
) {
  const { requestId } = await context.params;
  return withStudyRoomsEnabled(partnerRoute(async (innerRequest, actor) => {
    try {
      return json(await reviewRoomAccessRequest(
        requireRouteActor(actor),
        requestId,
        await bodyObject(innerRequest),
      ));
    } catch (error) {
      if (error instanceof RoomsDataError) {
        throw new PartnerError(error.code, error.message, error.status);
      }
      throw error;
    }
  }, { auth: true, write: true }))(request);
}
