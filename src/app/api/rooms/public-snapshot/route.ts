import { createHash } from "node:crypto";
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
    const body = JSON.stringify(payload);
    const etag = `"${createHash("sha256").update(body).digest("base64url")}"`;
    if (request.headers.get("if-none-match") === etag) {
      return new Response(null, {
        status: 304,
        headers: { ETag: etag, "Cache-Control": "public, max-age=0, must-revalidate" },
      });
    }
    return new Response(body, {
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": "public, max-age=0, must-revalidate",
        ETag: etag,
      },
    });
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
