import { NextRequest } from "next/server";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

/**
 * Route binding, not service behaviour.
 *
 * Every Section 5 service function refuses when the child flag is off, but that
 * only helps if the ROUTE is actually wired to the flag. These tests call each
 * exported handler as an UNSIGNED request with `ROOMS_DAY_OF_ENHANCEMENTS_ENABLED`
 * absent and demand a 404 — not the 401 an unsigned request would otherwise
 * get. Deleting a route's `feature: "dayOfEnhancements"` option turns the
 * answer into 401 and fails here, which is the whole point: a disabled surface
 * must be indistinguishable from a missing one, even to a stranger.
 */

const roomsEnvNames = [
  "STUDY_ROOMS_ENABLED",
  "ROOMS_DAY_OF_ENHANCEMENTS_ENABLED",
  "ROOMS_PRIORITY_WORKFLOWS_ENABLED",
  "CRON_SECRET",
] as const;
const originalEnv = Object.fromEntries(
  roomsEnvNames.map((name) => [name, process.env[name]]),
) as Record<(typeof roomsEnvNames)[number], string | undefined>;

const BASE = "https://lvzion.example";

function request(path: string, method = "POST", signed = false): NextRequest {
  return new NextRequest(`${BASE}${path}`, {
    method,
    headers: {
      origin: BASE,
      "content-type": "application/json",
      "idempotency-key": "test-key-flag-off",
      ...(signed ? { cookie: "partner_session=signed-but-disabled" } : {}),
    },
    ...(method === "GET" ? {} : { body: "{}" }),
  });
}

function params<T extends Record<string, string>>(value: T) {
  return { params: Promise.resolve(value) };
}

beforeAll(() => {
  // Study Rooms itself is released; only the Section 5 child flag is off. That
  // is the exact production state this branch must be safe in.
  process.env.STUDY_ROOMS_ENABLED = "true";
  delete process.env.ROOMS_DAY_OF_ENHANCEMENTS_ENABLED;
  delete process.env.ROOMS_PRIORITY_WORKFLOWS_ENABLED;
  process.env.CRON_SECRET = "test-cron-secret";
});

afterAll(() => {
  for (const name of roomsEnvNames) {
    const value = originalEnv[name];
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
});

describe.sequential("Study Rooms day-of route bindings", () => {
  it("answers 404 for every day-of route while the child flag is off", async () => {
    const reservationParams = params({ reservationId: "rrsv_missing" });
    const cases: Array<[string, Promise<Response>]> = [
      [
        "check-in",
        import("@/app/api/rooms/reservations/[reservationId]/check-in/route")
          .then((route) => route.POST(request("/api/rooms/reservations/rrsv_missing/check-in"), reservationParams)),
      ],
      [
        "extend",
        import("@/app/api/rooms/reservations/[reservationId]/extend/route")
          .then((route) => route.POST(request("/api/rooms/reservations/rrsv_missing/extend"), reservationParams)),
      ],
      [
        "reminder",
        import("@/app/api/rooms/reservations/[reservationId]/reminder/route")
          .then((route) => route.POST(request("/api/rooms/reservations/rrsv_missing/reminder"), reservationParams)),
      ],
      [
        "calendar",
        import("@/app/api/rooms/reservations/[reservationId]/calendar/route")
          .then((route) => route.POST(request("/api/rooms/reservations/rrsv_missing/calendar"), reservationParams)),
      ],
      [
        "transfer",
        import("@/app/api/rooms/reservations/[reservationId]/transfer/route")
          .then((route) => route.POST(request("/api/rooms/reservations/rrsv_missing/transfer"), reservationParams)),
      ],
      [
        "transfer-offers",
        import("@/app/api/rooms/transfer-offers/route")
          .then((route) => route.GET(request("/api/rooms/transfer-offers", "GET"))),
      ],
      [
        "transfer-accept",
        import("@/app/api/rooms/transfer-offers/[offerId]/accept/route")
          .then((route) => route.POST(
            request("/api/rooms/transfer-offers/rtrf_missing/accept"),
            params({ offerId: "rtrf_missing" }),
          )),
      ],
      [
        "transfer-revoke",
        import("@/app/api/rooms/transfer-offers/[offerId]/revoke/route")
          .then((route) => route.POST(
            request("/api/rooms/transfer-offers/rtrf_missing/revoke"),
            params({ offerId: "rtrf_missing" }),
          )),
      ],
      [
        "issue-reports:list",
        import("@/app/api/rooms/issue-reports/route")
          .then((route) => route.GET(request("/api/rooms/issue-reports", "GET"))),
      ],
      [
        "issue-reports:create",
        import("@/app/api/rooms/issue-reports/route")
          .then((route) => route.POST(request("/api/rooms/issue-reports"))),
      ],
      [
        "issue-acknowledge",
        import("@/app/api/rooms/issue-reports/[reportId]/acknowledge/route")
          .then((route) => route.POST(
            request("/api/rooms/issue-reports/riss_missing/acknowledge"),
            params({ reportId: "riss_missing" }),
          )),
      ],
      [
        "day-of",
        import("@/app/api/rooms/day-of/route")
          .then((route) => route.GET(request("/api/rooms/day-of", "GET"))),
      ],
      [
        "check-ins",
        import("@/app/api/rooms/check-ins/route")
          .then((route) => route.GET(request("/api/rooms/check-ins?date=2026-08-01", "GET"))),
      ],
      [
        "waitlist:list",
        import("@/app/api/rooms/waitlist/route")
          .then((route) => route.GET(request("/api/rooms/waitlist", "GET"))),
      ],
      [
        "waitlist:create",
        import("@/app/api/rooms/waitlist/route")
          .then((route) => route.POST(request("/api/rooms/waitlist"))),
      ],
      [
        "waitlist-withdraw",
        import("@/app/api/rooms/waitlist/[entryId]/withdraw/route")
          .then((route) => route.POST(
            request("/api/rooms/waitlist/rwl_missing/withdraw"),
            params({ entryId: "rwl_missing" }),
          )),
      ],
      [
        "waitlist-claim",
        import("@/app/api/rooms/waitlist/offers/[offerId]/claim/route")
          .then((route) => route.POST(
            request("/api/rooms/waitlist/offers/rwlo_missing/claim"),
            params({ offerId: "rwlo_missing" }),
          )),
      ],
      [
        "waitlist-pass",
        import("@/app/api/rooms/waitlist/offers/[offerId]/pass/route")
          .then((route) => route.POST(
            request("/api/rooms/waitlist/offers/rwlo_missing/pass"),
            params({ offerId: "rwlo_missing" }),
          )),
      ],
      [
        "push-config",
        import("@/app/api/rooms/push/config/route")
          .then((route) => route.GET(request("/api/rooms/push/config", "GET"))),
      ],
      [
        "coordinator-live",
        import("@/app/api/rooms/coordinator-live/route")
          .then((route) => route.GET(request("/api/rooms/coordinator-live?date=2026-08-01", "GET"))),
      ],
      [
        "push-subscription",
        import("@/app/api/rooms/push/subscriptions/route")
          .then((route) => route.POST(request("/api/rooms/push/subscriptions"))),
      ],
      [
        "push-subscription-revoke",
        import("@/app/api/rooms/push/subscriptions/route")
          .then((route) => route.DELETE(request("/api/rooms/push/subscriptions"))),
      ],
    ];

    for (const [name, pending] of cases) {
      const response = await pending;
      expect(`${name}:${response.status}`).toBe(`${name}:404`);
    }
    const signedWaitlist = await import("@/app/api/rooms/waitlist/route");
    const signedPush = await import("@/app/api/rooms/push/config/route");
    const signedCoordinator = await import("@/app/api/rooms/coordinator-live/route");
    expect((await signedWaitlist.GET(request("/api/rooms/waitlist", "GET", true))).status).toBe(404);
    expect((await signedPush.GET(request("/api/rooms/push/config", "GET", true))).status).toBe(404);
    expect((await signedCoordinator.GET(request("/api/rooms/coordinator-live?date=2026-08-01", "GET", true))).status).toBe(404);
  });

  it("answers 404 for every child-flag-gated coordinator console route", async () => {
    const reservationParams = params({ reservationId: "rrsv_console_missing" });
    const notificationParams = params({ notificationId: "rnot_console_missing" });
    const offerParams = params({ offerId: "rtrf_console_missing" });
    const cases: Array<[string, Promise<Response>]> = [
      [
        "console-map",
        import("@/app/api/rooms/console/route")
          .then((route) => route.GET(request("/api/rooms/console?date=2026-08-01", "GET"))),
      ],
      [
        "console-queues",
        import("@/app/api/rooms/console/queues/route")
          .then((route) => route.GET(request("/api/rooms/console/queues?date=2026-08-01", "GET"))),
      ],
      [
        "console-summary",
        import("@/app/api/rooms/console/summary/route")
          .then((route) => route.GET(request("/api/rooms/console/summary", "GET"))),
      ],
      [
        "console-members",
        import("@/app/api/rooms/console/members/route")
          .then((route) => route.GET(request("/api/rooms/console/members", "GET"))),
      ],
      [
        "console-reservation-get",
        import("@/app/api/rooms/console/reservations/[reservationId]/route")
          .then((route) => route.GET(request("/api/rooms/console/reservations/rrsv_console_missing", "GET"), reservationParams)),
      ],
      [
        "console-reservation-patch",
        import("@/app/api/rooms/console/reservations/[reservationId]/route")
          .then((route) => route.PATCH(request("/api/rooms/console/reservations/rrsv_console_missing", "PATCH"), reservationParams)),
      ],
      [
        "console-hold-create",
        import("@/app/api/rooms/console/holds/route")
          .then((route) => route.POST(request("/api/rooms/console/holds"))),
      ],
      [
        "console-push-retry",
        import("@/app/api/rooms/console/push-failures/[notificationId]/retry/route")
          .then((route) => route.POST(request("/api/rooms/console/push-failures/rnot_console_missing/retry"), notificationParams)),
      ],
      [
        "console-push-resolve",
        import("@/app/api/rooms/console/push-failures/[notificationId]/resolve/route")
          .then((route) => route.POST(request("/api/rooms/console/push-failures/rnot_console_missing/resolve"), notificationParams)),
      ],
      [
        "console-transfer-revoke",
        import("@/app/api/rooms/console/transfers/[offerId]/revoke/route")
          .then((route) => route.POST(request("/api/rooms/console/transfers/rtrf_console_missing/revoke"), offerParams)),
      ],
      [
        "console-waitlist-process",
        import("@/app/api/rooms/console/waitlist/process/route")
          .then((route) => route.POST(request("/api/rooms/console/waitlist/process"))),
      ],
    ];

    for (const [name, pending] of cases) {
      const response = await pending;
      expect(`${name}:${response.status}`).toBe(`${name}:404`);
    }
  });

  it("requires day-of for transfer revoke even when priority workflows alone are enabled", async () => {
    process.env.ROOMS_PRIORITY_WORKFLOWS_ENABLED = "true";
    delete process.env.ROOMS_DAY_OF_ENHANCEMENTS_ENABLED;
    const route = await import("@/app/api/rooms/console/transfers/[offerId]/revoke/route");
    expect((await route.POST(
      request("/api/rooms/console/transfers/rtrf_console_missing/revoke"),
      params({ offerId: "rtrf_console_missing" }),
    )).status).toBe(404);
    delete process.env.ROOMS_PRIORITY_WORKFLOWS_ENABLED;
  });

  it("requires priority workflows for waitlist processing even when day-of alone is enabled", async () => {
    delete process.env.ROOMS_PRIORITY_WORKFLOWS_ENABLED;
    process.env.ROOMS_DAY_OF_ENHANCEMENTS_ENABLED = "true";
    const route = await import("@/app/api/rooms/console/waitlist/process/route");
    expect((await route.POST(request("/api/rooms/console/waitlist/process"))).status).toBe(404);
    delete process.env.ROOMS_DAY_OF_ENHANCEMENTS_ENABLED;
  });

  it("keeps the three manual-hold routes authenticated and reachable with child flags off", async () => {
    const holdParams = params({ holdId: "rhld_console_missing" });
    const cases: Array<Promise<Response>> = [
      import("@/app/api/rooms/console/holds/route")
        .then((route) => route.GET(request("/api/rooms/console/holds?date=2026-08-01", "GET"))),
      import("@/app/api/rooms/console/holds/[holdId]/route")
        .then((route) => route.GET(request("/api/rooms/console/holds/rhld_console_missing", "GET"), holdParams)),
      import("@/app/api/rooms/console/holds/[holdId]/end/route")
        .then((route) => route.POST(request("/api/rooms/console/holds/rhld_console_missing/end"), holdParams)),
    ];
    for (const pending of cases) {
      expect((await pending).status).toBe(401);
    }
  });

  it("keeps the reminder sweep route unauthorized first and 404 second", async () => {
    const route = await import("@/app/api/internal/rooms-reminders/route");

    // No secret: 401 whether or not the flag is on, so probing this URL never
    // reveals the flag's state.
    const unsigned = await route.POST(request("/api/internal/rooms-reminders"));
    expect(unsigned.status).toBe(401);

    const authorized = () => new NextRequest(`${BASE}/api/internal/rooms-reminders`, {
      method: "POST",
      headers: { authorization: "Bearer test-cron-secret", origin: BASE },
    });

    // Correct secret, flag off: the sweep does not exist.
    expect((await route.POST(authorized())).status).toBe(404);

    // Correct secret, flag on: the sweep runs. It reaches the real
    // `deliverDueRoomReminders`, which needs no database while the flag gate
    // inside it is the first thing consulted — so this asserts the wiring, and
    // the delivery rules themselves are covered by the integration suite.
    process.env.ROOMS_DAY_OF_ENHANCEMENTS_ENABLED = "true";
    try {
      const response = await route.POST(authorized());
      expect([200, 500]).toContain(response.status);
      if (response.status === 200) {
        expect(await response.json()).toEqual({ reminders: { delivered: 0 } });
      }
    } finally {
      delete process.env.ROOMS_DAY_OF_ENHANCEMENTS_ENABLED;
    }
  });

  it("exposes push consent when either Rooms workflow child is enabled", async () => {
    const route = await import("@/app/api/rooms/push/config/route");
    delete process.env.ROOMS_PRIORITY_WORKFLOWS_ENABLED;
    delete process.env.ROOMS_DAY_OF_ENHANCEMENTS_ENABLED;
    expect((await route.GET(request("/api/rooms/push/config", "GET"))).status).toBe(404);

    process.env.ROOMS_PRIORITY_WORKFLOWS_ENABLED = "true";
    expect((await route.GET(request("/api/rooms/push/config", "GET"))).status).not.toBe(404);

    delete process.env.ROOMS_PRIORITY_WORKFLOWS_ENABLED;
    process.env.ROOMS_DAY_OF_ENHANCEMENTS_ENABLED = "true";
    expect((await route.GET(request("/api/rooms/push/config", "GET"))).status).not.toBe(404);

    delete process.env.ROOMS_DAY_OF_ENHANCEMENTS_ENABLED;
  });

  it("exposes the coordinator live projection when either child is enabled", async () => {
    const route = await import("@/app/api/rooms/coordinator-live/route");
    process.env.ROOMS_PRIORITY_WORKFLOWS_ENABLED = "true";
    expect((await route.GET(request("/api/rooms/coordinator-live?date=2026-08-01", "GET"))).status).not.toBe(404);

    delete process.env.ROOMS_PRIORITY_WORKFLOWS_ENABLED;
    process.env.ROOMS_DAY_OF_ENHANCEMENTS_ENABLED = "true";
    expect((await route.GET(request("/api/rooms/coordinator-live?date=2026-08-01", "GET"))).status).not.toBe(404);

    delete process.env.ROOMS_DAY_OF_ENHANCEMENTS_ENABLED;
  });
});
