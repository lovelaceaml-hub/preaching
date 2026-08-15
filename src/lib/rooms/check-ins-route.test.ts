import { NextRequest } from "next/server";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { lasVegasDate, upcomingRoomDates } from "./policy";

/**
 * Which date the coordinator check-ins route asks for when the caller does not
 * name one.
 *
 * `listRoomCheckInStatus` serves only the day that is actually running, so the
 * default has to BE that day. Defaulting to the next eligible booking day meant
 * the bare URL 400'd on every day that is neither a Tuesday nor a Saturday —
 * which is most of the week, and exactly when a coordinator would open it out
 * of habit. The route and the service have to agree about "today"; this test is
 * what keeps them agreeing.
 */

const listRoomCheckInStatus = vi.fn(
  async (_actor: unknown, date: unknown) => ({ date: String(date), reservations: [] }),
);

vi.mock("@/lib/rooms/day-of", () => ({
  listRoomCheckInStatus: (actor: unknown, date: unknown) => listRoomCheckInStatus(actor, date),
}));

// The flag gate and the authorization boundary are covered by
// `routes.flag-off.test.ts` and the integration suite. Here the wrapper is a
// pass-through so the question under test is only which date is passed on.
vi.mock("@/lib/rooms/http", () => ({
  roomsRoute: (handler: (request: NextRequest, actor: unknown) => Promise<Response>) =>
    (request: NextRequest) => handler(request, { user: { id: "usr_coordinator" } }),
}));

/** A Sunday: no Study Rooms booking day, and the case that used to 400. */
const SUNDAY = "2026-08-02T19:00:00.000Z";

beforeAll(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(SUNDAY));
});

afterAll(() => {
  vi.useRealTimers();
  vi.resetModules();
});

describe.sequential("Study Rooms check-ins route date default", () => {
  it("defaults to today, not to the next eligible booking day", async () => {
    const { GET } = await import("@/app/api/rooms/check-ins/route");
    const today = lasVegasDate();
    expect(today).toBe("2026-08-02");
    // The old default. It is a FUTURE date, which the service rejects outright.
    expect(upcomingRoomDates()[0]).not.toBe(today);

    listRoomCheckInStatus.mockClear();
    const response = await GET(new NextRequest("https://lvzion.example/api/rooms/check-ins"));
    expect(response.status).toBe(200);
    expect(listRoomCheckInStatus).toHaveBeenCalledTimes(1);
    expect(listRoomCheckInStatus.mock.calls[0][1]).toBe(today);
    // Nothing is running on a Sunday, and an empty list says so honestly.
    expect(await response.json()).toEqual({ date: today, reservations: [] });
  });

  it("still passes an explicit date through, and still refuses a malformed one", async () => {
    const { GET } = await import("@/app/api/rooms/check-ins/route");
    listRoomCheckInStatus.mockClear();
    await GET(new NextRequest("https://lvzion.example/api/rooms/check-ins?date=2026-08-04"));
    expect(listRoomCheckInStatus.mock.calls[0][1]).toBe("2026-08-04");

    listRoomCheckInStatus.mockClear();
    const bad = await GET(new NextRequest("https://lvzion.example/api/rooms/check-ins?date=yesterday"));
    expect(bad.status).toBe(400);
    expect(listRoomCheckInStatus).not.toHaveBeenCalled();
  });
});
