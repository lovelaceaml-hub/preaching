import { NextResponse, type NextRequest } from "next/server";

import { bodyObject } from "@/lib/partner/http";
import { buildRoomCalendarExport } from "@/lib/rooms/day-of";
import { roomsRoute } from "@/lib/rooms/http";

export const dynamic = "force-dynamic";

/**
 * Deliberately a POST even though it reads a reservation: building the export
 * records privacy evidence (whether the owner chose to include their purpose),
 * and only a write goes through `partnerRoute`'s same-origin check.
 *
 * `requireIdempotency: false` is load-bearing, not laziness. The shared retry
 * machinery replays a stored RESPONSE for a repeated key, and a member who taps
 * "Add to calendar" twice — once with the purpose, once without — must get the
 * file they just asked for, not a replay of the previous one. A repeated
 * download is harmless, so the retry key buys nothing and would cost
 * correctness. The client therefore calls this with a plain `fetch`, never
 * through `partnerFetch`.
 */
export async function POST(
  request: NextRequest,
  context: { params: Promise<{ reservationId: string }> },
) {
  const { reservationId } = await context.params;
  return roomsRoute(async (innerRequest, actor) => {
    const body = await bodyObject(innerRequest);
    const file = await buildRoomCalendarExport(actor, reservationId, body);
    return new NextResponse(file.body, {
      status: 200,
      headers: {
        "Content-Type": file.contentType,
        "Content-Disposition": `attachment; filename="${file.filename}"`,
        "Cache-Control": "no-store",
      },
    });
  }, { write: true, requireIdempotency: false, feature: "dayOfEnhancements" })(request);
}
