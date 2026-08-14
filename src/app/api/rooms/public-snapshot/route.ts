import type { NextRequest } from "next/server";

import { withStudyRoomsEnabled } from "@/lib/rooms/http";
import { upcomingRoomDates } from "@/lib/rooms/policy";
import { getPublicRoomsProjection } from "@/lib/rooms/service";
import { RoomsDataError } from "@/lib/rooms/types";

export const dynamic = "force-dynamic";

export const GET = withStudyRoomsEnabled(async (request: NextRequest) => {
  try {
    const date = request.nextUrl.searchParams.get("date") ?? upcomingRoomDates()[0];
    const payload = await getPublicRoomsProjection(date);
    const response = Response.json(payload);
    response.headers.set("Cache-Control", "public, max-age=0, must-revalidate");
    response.headers.delete("Vary");
    return response;
  } catch (error) {
    if (error instanceof RoomsDataError) {
      return Response.json(
        { error: { code: error.code, message: error.message } },
        { status: error.status, headers: { "Cache-Control": "public, max-age=0, must-revalidate" } },
      );
    }
    throw error;
  }
});
