import { createHash } from "node:crypto";
import type { NextRequest } from "next/server";

import { getPublicRoomsSchedule } from "@/lib/firebase-public-schedules";
import { publicRoomsTvSnapshot } from "@/lib/public-schedule-adapters";
import { isPublicDemoMode } from "@/lib/public-demo";

export const dynamic = "force-dynamic";

/**
 * The lobby display's feed while public demo mode is on.
 *
 * `/api/rooms/tv` reads LV Zion's own Postgres reservations, and demo mode
 * closes it — correctly, because those reservations have not been through the
 * Section 10 release verification. But the physical screen in the lobby still
 * has to show something, and what it must show is exactly what the public Rooms
 * page shows: the published Firebase lobby feed. Two surfaces reading two
 * different sources is how a wall display and a phone start disagreeing about
 * who has Room 2.
 *
 * It carries the same shape, the same ETag treatment, and no more information
 * than the page beside it. When demo mode is off this route has no reason to
 * exist and answers 404, so nothing can quietly keep reading Firebase after the
 * Section 11 retirement.
 */
export async function GET(request: NextRequest) {
  if (!isPublicDemoMode()) {
    return new Response(null, {
      status: 404,
      headers: { "Cache-Control": "private, no-store, max-age=0" },
    });
  }

  const bookings = await getPublicRoomsSchedule();
  if (bookings === null) {
    return Response.json(
      { error: { code: "schedule_unavailable", message: "The lobby schedule is unavailable." } },
      { status: 503, headers: { "Cache-Control": "public, max-age=0, must-revalidate" } },
    );
  }

  const requested = request.nextUrl.searchParams.get("date");
  const payload = publicRoomsTvSnapshot(bookings, requested);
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
}
