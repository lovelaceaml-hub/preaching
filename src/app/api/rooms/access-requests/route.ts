import type { NextRequest } from "next/server";

import { bodyObject, json, partnerRoute, requireRouteActor } from "@/lib/partner/http";
import { PartnerError } from "@/lib/partner/types";
import {
  listRoomAccessRequests,
  requestRoomAccess,
} from "@/lib/rooms/access";
import { withStudyRoomsEnabled } from "@/lib/rooms/http";
import { RoomsDataError } from "@/lib/rooms/types";

export const dynamic = "force-dynamic";

function translateRoomsError(error: unknown): never {
  if (error instanceof RoomsDataError) {
    throw new PartnerError(error.code, error.message, error.status);
  }
  throw error;
}

export const GET = withStudyRoomsEnabled(partnerRoute(async (_request, actor) => {
  try {
    return json(await listRoomAccessRequests(requireRouteActor(actor)));
  } catch (error) {
    return translateRoomsError(error);
  }
}, { auth: true }));

export const POST = withStudyRoomsEnabled(partnerRoute(async (request: NextRequest, actor) => {
  try {
    return json(await requestRoomAccess(requireRouteActor(actor), await bodyObject(request)), 201);
  } catch (error) {
    return translateRoomsError(error);
  }
}, { auth: true, write: true }));
