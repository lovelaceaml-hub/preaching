import { json } from "@/lib/partner/http";
import { listRoomCheckInStatus } from "@/lib/rooms/day-of";
import { roomsRoute } from "@/lib/rooms/http";
import { lasVegasDate } from "@/lib/rooms/policy";

export const dynamic = "force-dynamic";

/**
 * Coordinator-only. "Not checked in" exists nowhere else: no member projection
 * carries it, and nothing in the app acts on it.
 *
 * The default is TODAY, not the next eligible booking day. This surface serves
 * only the day that is actually running, so defaulting to the next Tuesday or
 * Saturday made the bare URL fail with a 400 on every day that is neither —
 * most of the week. On a quiet day the honest answer is an empty list.
 */
export const GET = roomsRoute(async (request, actor) => {
  const requested = new URL(request.url).searchParams.get("date");
  if (requested !== null && !/^\d{4}-\d{2}-\d{2}$/.test(requested)) {
    return json(
      { error: { code: "invalid_date", message: "Use a YYYY-MM-DD date." } },
      400,
    );
  }
  return json(await listRoomCheckInStatus(actor, requested ?? lasVegasDate()));
}, { feature: "dayOfEnhancements" });
