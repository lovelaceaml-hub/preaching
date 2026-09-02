import { afterEach, describe, expect, it } from "vitest";
import { unstable_doesMiddlewareMatch } from "next/experimental/testing/server";
import { NextRequest } from "next/server";
import { config, proxy } from "./proxy";

const previousEnabled = process.env.PREACHING_COMPANION_ENABLED;
const previousPublicDemo = process.env.LV_ZION_PUBLIC_DEMO;
const previousLegacy = process.env.LEGACY_PRIME_TIME_ENABLED;
const previousVercel = process.env.VERCEL;
const previousVercelEnv = process.env.VERCEL_ENV;
const previousUiPreview = process.env.LV_ZION_UI_PREVIEW;

afterEach(() => {
  if (previousEnabled === undefined) delete process.env.PREACHING_COMPANION_ENABLED;
  else process.env.PREACHING_COMPANION_ENABLED = previousEnabled;
  if (previousPublicDemo === undefined) delete process.env.LV_ZION_PUBLIC_DEMO;
  else process.env.LV_ZION_PUBLIC_DEMO = previousPublicDemo;
  if (previousLegacy === undefined) delete process.env.LEGACY_PRIME_TIME_ENABLED;
  else process.env.LEGACY_PRIME_TIME_ENABLED = previousLegacy;
  if (previousVercel === undefined) delete process.env.VERCEL;
  else process.env.VERCEL = previousVercel;
  if (previousVercelEnv === undefined) delete process.env.VERCEL_ENV;
  else process.env.VERCEL_ENV = previousVercelEnv;
  if (previousUiPreview === undefined) delete process.env.LV_ZION_UI_PREVIEW;
  else process.env.LV_ZION_UI_PREVIEW = previousUiPreview;
});

const PREVIEW_ROUTE_PATHS = [
  "/companion-directions",
  "/companion-directions/implementation-states",
  "/companion-directions/sample-direction",
  "/rooms-preview",
  "/worship-test",
  "/worship-directions",
  "/worship-directions/sample-direction",
  "/partner-preview",
  "/rooms-directions",
  "/rooms-directions/sample-direction",
  "/worship-preview",
  "/lv-zion-admin-preview",
] as const;

function previewRequest(pathname: string, host = "lvzion.example"): NextRequest {
  const request = new NextRequest(`https://${host}${pathname}`);
  request.headers.set("host", host);
  return request;
}

describe("non-production preview request boundary", () => {
  it("matches every preview and direction route family", () => {
    for (const url of PREVIEW_ROUTE_PATHS) {
      expect(unstable_doesMiddlewareMatch({ config, nextConfig: {}, url })).toBe(true);
    }
  });

  it("returns a private empty 404 for every remote preview request", () => {
    process.env.LV_ZION_PUBLIC_DEMO = "false";
    delete process.env.VERCEL;
    delete process.env.VERCEL_ENV;

    for (const path of PREVIEW_ROUTE_PATHS) {
      const response = proxy(previewRequest(path));
      expect(response.status, path).toBe(404);
      expect(response.headers.get("cache-control"), path).toBe(
        "private, no-store, max-age=0",
      );
      expect(response.headers.get("location"), path).toBeNull();
      expect(response.headers.get("x-middleware-next"), path).toBeNull();
    }
  });

  it("ignores a spoofed forwarded loopback host", () => {
    delete process.env.VERCEL;
    delete process.env.VERCEL_ENV;
    const request = previewRequest("/worship-preview");
    request.headers.set("x-forwarded-host", "127.0.0.1:3218");

    const response = proxy(request);
    expect(response.status).toBe(404);
    expect(response.headers.get("cache-control")).toBe(
      "private, no-store, max-age=0",
    );
  });

  it("allows exact loopback Hosts outside Vercel", () => {
    delete process.env.VERCEL;
    delete process.env.VERCEL_ENV;

    for (const host of ["localhost:3218", "127.0.0.1:3218", "[::1]:3218"]) {
      const response = proxy(previewRequest("/worship-test", host));
      expect(response.status, host).toBe(200);
      expect(response.headers.get("x-middleware-next"), host).toBe("1");
    }
  });

  it("allows the Administrator preview only on a flagged Vercel preview deployment", () => {
    process.env.VERCEL_ENV = "preview";
    process.env.LV_ZION_UI_PREVIEW = "true";
    expect(proxy(previewRequest("/lv-zion-admin-preview", "lv-zion-git-preview-lovelaceaml.vercel.app")).status).toBe(200);
    expect(proxy(previewRequest("/lv-zion-admin-preview", "lvzion.vercel.app")).status).toBe(404);
    process.env.LV_ZION_UI_PREVIEW = "false";
    expect(proxy(previewRequest("/lv-zion-admin-preview", "lv-zion-git-preview-lovelaceaml.vercel.app")).status).toBe(404);
  });

  it("denies loopback requests when Vercel marks the runtime", () => {
    for (const environment of [
      { VERCEL: "1" },
      { VERCEL_ENV: "production" },
    ]) {
      process.env.VERCEL = environment.VERCEL ?? "";
      process.env.VERCEL_ENV = environment.VERCEL_ENV ?? "";
      const response = proxy(previewRequest("/worship-preview", "127.0.0.1:3218"));
      expect(response.status).toBe(404);
      expect(response.headers.get("cache-control")).toBe(
        "private, no-store, max-age=0",
      );
    }
  });
});

describe("Preaching Companion route kill switch", () => {
  it("matches every member-facing module screen so demo mode can safely redirect it", () => {
    for (const url of [
      "/partner",
      "/partner/schedule",
      "/partner/availability",
      "/partner/places",
      "/partner/contacts",
      "/partner/contacts/contact_123",
      "/partner/assignments/assignment_123/report",
      "/partner/access",
      "/partner/me",
      "/partner/manage",
      "/worship",
      "/worship/join/example",
      "/rooms",
      "/rooms/tv",
      "/prime-time",
      "/board",
      "/locations",
      "/manage",
      "/me",
      "/admin",
      "/dispatch",
      "/api/directory",
      "/api/signups",
      "/api/admin",
      "/api/rooms/tv",
      // /api/partner/:path* now matches too, so the legacy Preaching API
      // closure guard below actually runs on every /api/partner/* request,
      // including shared ones like /api/partner/me that the guard leaves
      // open.
      "/api/partner/me",
    ]) {
      expect(unstable_doesMiddlewareMatch({ config, nextConfig: {}, url })).toBe(true);
    }

    for (const url of [
      // The neutral auth pages are server pages that decide for themselves:
      // /signin bounces the already-signed-in, /signup likewise. Neither is
      // matched, and /signup in particular MUST NOT be — it used to be the
      // legacy Prime Time sign-up wizard, which this middleware redirects home.
      "/signin",
      "/signup",
    ]) {
      expect(unstable_doesMiddlewareMatch({ config, nextConfig: {}, url })).toBe(false);
    }
  });

  it("returns 404 when disabled and passes matched requests through when enabled", () => {
    process.env.LV_ZION_PUBLIC_DEMO = "false";
    process.env.PREACHING_COMPANION_ENABLED = "false";
    expect(proxy(new NextRequest("http://localhost/partner")).status).toBe(404);

    process.env.PREACHING_COMPANION_ENABLED = "true";
    const enabledResponse = proxy(new NextRequest("http://localhost/partner"));
    expect(enabledResponse.status).toBe(200);
    expect(enabledResponse.headers.get("x-middleware-next")).toBe("1");
  });

  it("returns 404 for the bare schedule route when Companion is not enabled", () => {
    process.env.LV_ZION_PUBLIC_DEMO = "false";
    delete process.env.PREACHING_COMPANION_ENABLED;

    expect(
      proxy(new NextRequest("http://localhost/partner/schedule")).status,
    ).toBe(404);
  });

  it("redirects browser module routes to separate public demos while leaving APIs out of scope", () => {
    process.env.LV_ZION_PUBLIC_DEMO = "true";

    // Was /partner/access until August 6, 2026. That page is now deliberately
    // left open during demo mode — see "the sign-in doors stay open" below.
    expect(proxy(new NextRequest("http://localhost/partner/me")).headers.get("location")).toBe("http://localhost/me");
    expect(proxy(new NextRequest("http://localhost/partner/manage?tab=access")).headers.get("location")).toBe("http://localhost/manage?tab=access");
    expect(proxy(new NextRequest("http://localhost/worship")).headers.get("location")).toBe("http://localhost/demo/worship");
    // The lobby display goes to the lobby display, not the phone page. Section
    // 10 points the physical screen in the church lobby at /rooms/tv, so that
    // URL has to land on something a wall screen can be read from.
    expect(proxy(new NextRequest("http://localhost/rooms/tv")).headers.get("location")).toBe("http://localhost/demo/rooms/tv");
    expect(proxy(new NextRequest("http://localhost/rooms")).headers.get("location")).toBe("http://localhost/demo/rooms");
    expect(proxy(new NextRequest("http://localhost/rooms/anything-else")).headers.get("location")).toBe("http://localhost/demo/rooms");
    expect(proxy(new NextRequest("http://localhost/prime-time")).headers.get("location")).toBe("http://localhost/");
    expect(proxy(new NextRequest("http://localhost/api/rooms/tv")).status).toBe(404);
    expect(proxy(new NextRequest("http://localhost/api/signups")).status).toBe(404);
  });

  it("preserves an opaque account detail when redirecting legacy Administrator URLs", () => {
    process.env.LV_ZION_PUBLIC_DEMO = "false";
    const accountId = "usr_11111111111111111111111111111111";
    expect(proxy(new NextRequest(`http://localhost/partner/manage?tab=accounts&account=${accountId}`)).headers.get("location"))
      .toBe(`http://localhost/manage?tab=accounts&account=${accountId}`);
    expect(proxy(new NextRequest("http://localhost/partner/manage?tab=accounts&account=casey%40example.test")).headers.get("location"))
      .toBe("http://localhost/manage?tab=accounts");
    expect(proxy(new NextRequest(`http://localhost/partner/manage?tab=overview&account=${accountId}`)).headers.get("location"))
      .toBe("http://localhost/manage?tab=overview");
  });

  it("normalizes direct canonical management URLs without leaking invalid account state", () => {
    process.env.LV_ZION_PUBLIC_DEMO = "false";
    const accountId = "usr_11111111111111111111111111111111";

    for (const tab of ["accounts", "access"]) {
      const response = proxy(
        new NextRequest(`http://localhost/manage?tab=${tab}&account=${accountId}`),
      );
      expect(response.headers.get("location"), tab).toBeNull();
      expect(response.headers.get("x-middleware-next"), tab).toBe("1");
    }

    expect(
      proxy(new NextRequest(`http://localhost/manage?tab=overview&account=${accountId}`))
        .headers.get("location"),
    ).toBe("http://localhost/manage?tab=overview");
    expect(
      proxy(new NextRequest(`http://localhost/manage?tab=invalid&account=${accountId}`))
        .headers.get("location"),
    ).toBe("http://localhost/manage");
    expect(
      proxy(new NextRequest("http://localhost/manage?tab=accounts&account=casey%40example.test"))
        .headers.get("location"),
    ).toBe("http://localhost/manage?tab=accounts");
  });
});

describe("the sign-in doors stay open during public demo mode", () => {
  it("lets a signed-out person reach sign-in and the pages links land on", () => {
    process.env.LV_ZION_PUBLIC_DEMO = "true";
    for (const path of ["/partner/access", "/partner/email", "/partner/recover/abc123"]) {
      const response = proxy(new NextRequest(`https://lvzion.example${path}`));
      expect(response.status, path).toBe(200);
      expect(response.headers.get("location"), path).toBeNull();
    }
  });

  it("still redirects every member surface, including the ones next to those doors", () => {
    process.env.LV_ZION_PUBLIC_DEMO = "true";
    for (const path of [
      "/partner",
      "/partner/me",
      "/partner/manage",
      "/partner/schedule",
      "/partner/contacts",
      // Neighbours of an open path must not be opened by a prefix match.
      "/partner/access-log",
      "/partner/emails",
      "/partner/join/abc123",
    ]) {
      const response = proxy(new NextRequest(`https://lvzion.example${path}`));
      if (path === "/partner/me") {
        expect(response.headers.get("location"), path).toContain("/me");
      } else if (path === "/partner/manage") {
        expect(response.headers.get("location"), path).toContain("/manage");
      } else {
        expect(response.headers.get("location"), path).toContain("/demo/preaching");
      }
    }
  });

  it("leaves Worship and Rooms redirected exactly as before", () => {
    process.env.LV_ZION_PUBLIC_DEMO = "true";
    expect(
      proxy(new NextRequest("https://lvzion.example/worship")).headers.get("location"),
    ).toContain("/demo/worship");
    expect(
      proxy(new NextRequest("https://lvzion.example/rooms")).headers.get("location"),
    ).toContain("/demo/rooms");
  });
});

describe("a signed-in member is not shown the demo", () => {
  function signedIn(path: string): NextRequest {
    const request = new NextRequest(`https://lvzion.example${path}`);
    request.cookies.set("__Host-lv_zion_session", "opaque-token");
    return request;
  }

  it("lets a session through to the real Preaching pages", () => {
    process.env.LV_ZION_PUBLIC_DEMO = "true";
    for (const path of ["/partner", "/partner/me", "/partner/manage"]) {
      const response = proxy(signedIn(path));
      if (path === "/partner/me") {
        expect(response.headers.get("location"), path).toContain("/me");
      } else if (path === "/partner/manage") {
        expect(response.headers.get("location"), path).toContain("/manage");
      } else {
        expect(response.headers.get("location"), path).toBeNull();
      }
    }
  });

  it("still shows the public the demo", () => {
    process.env.LV_ZION_PUBLIC_DEMO = "true";
    expect(
      proxy(new NextRequest("https://lvzion.example/partner/me")).headers.get("location"),
    ).toContain("/me");
  });

  it("keeps Worship and Rooms on the demo even for a signed-in member", () => {
    // Both render live schedule data server-side and have not been through the
    // go-live verification, so a session is not enough to open them yet.
    process.env.LV_ZION_PUBLIC_DEMO = "true";
    expect(proxy(signedIn("/worship")).headers.get("location")).toContain("/demo/worship");
    expect(proxy(signedIn("/rooms")).headers.get("location")).toContain("/demo/rooms");
  });

  it("treats an empty cookie as signed out", () => {
    process.env.LV_ZION_PUBLIC_DEMO = "true";
    const request = new NextRequest("https://lvzion.example/partner/me");
    request.cookies.set("__Host-lv_zion_session", "");
    expect(proxy(request).headers.get("location")).toContain("/me");
  });
});

/**
 * Section 10 — what the go-live flip must NOT hand back to the public.
 *
 * The legacy Prime Time app was live and owner-approved before August 1, 2026,
 * and public demo mode then hid it. That hiding was a side effect, not a
 * decision: turning `LV_ZION_PUBLIC_DEMO` off would have reopened eleven paths
 * nobody had reviewed for a public launch, including an API with no
 * authentication at all and one that accepts an anonymous write.
 */
describe("the legacy Prime Time app closes on its own switch, not on demo mode", () => {
  it("stays shut once demo mode is off", () => {
    process.env.LV_ZION_PUBLIC_DEMO = "false";
    delete process.env.LEGACY_PRIME_TIME_ENABLED;

    // "/signup" left this list on 2026-08-07: it is now LV Zion's own open
    // account form, so re-enabling Prime Time brings back ten paths, not
    // eleven. Its sign-up wizard is gone for good.
    for (const path of [
      "/prime-time",
      "/board",
      "/locations",
      "/admin",
      "/dispatch",
    ]) {
      expect(
        proxy(new NextRequest(`https://lvzion.example${path}`)).headers.get("location"),
        path,
      ).toBe("https://lvzion.example/");
    }

    for (const path of ["/api/directory", "/api/signups", "/api/admin"]) {
      expect(proxy(new NextRequest(`https://lvzion.example${path}`)).status, path).toBe(404);
    }
  });

  it("fails closed on anything other than the exact string true", () => {
    process.env.LV_ZION_PUBLIC_DEMO = "false";
    for (const value of ["", "false", "TRUE", "1", "yes"]) {
      process.env.LEGACY_PRIME_TIME_ENABLED = value;
      expect(
        proxy(new NextRequest("https://lvzion.example/api/directory")).status,
        value,
      ).toBe(404);
    }
  });

  it("comes back in full when Anthony switches it on, so nothing is deleted", () => {
    process.env.LV_ZION_PUBLIC_DEMO = "false";
    process.env.LEGACY_PRIME_TIME_ENABLED = "true";

    for (const path of ["/prime-time", "/board", "/locations", "/admin"]) {
      const response = proxy(new NextRequest(`https://lvzion.example${path}`));
      expect(response.headers.get("location"), path).toBeNull();
      expect(response.status, path).toBe(200);
    }
    for (const path of ["/api/directory", "/api/signups", "/api/admin"]) {
      expect(proxy(new NextRequest(`https://lvzion.example${path}`)).status, path).toBe(200);
    }
  });
});

/**
 * The lobby feed is the one path in the old "public data API" list that has to
 * OPEN at the flip. A physical screen in the church lobby reads it, and closing
 * it would blank that screen — which is the opposite of what Section 10 is for.
 */
describe("the Study Rooms lobby feed opens with the flip", () => {
  it("is closed while the demo TV is serving instead", () => {
    process.env.LV_ZION_PUBLIC_DEMO = "true";
    expect(proxy(new NextRequest("https://lvzion.example/api/rooms/tv")).status).toBe(404);
  });

  it("is open once demo mode is off, even with the legacy app shut", () => {
    process.env.LV_ZION_PUBLIC_DEMO = "false";
    delete process.env.LEGACY_PRIME_TIME_ENABLED;
    const response = proxy(new NextRequest("https://lvzion.example/api/rooms/tv"));
    expect(response.status).toBe(200);
    expect(response.headers.get("x-middleware-next")).toBe("1");
  });
});

/**
 * A demo page is a stand-in. Once the real thing is open, it has to hand over —
 * not keep answering with a week-old Firebase feed beside the live app.
 */
/**
 * The Preaching-only closure inventory (docs/PLAN-LV-ZION-APP.md, Section 6A):
 * legacy Partner API wrapper families hard-404 while the Companion catalog
 * flag is off, the same as their page counterparts. Shared account, admin,
 * support, notification, recovery, invitation, and organization routes are
 * never caught by this guard.
 */
describe("legacy Preaching API wrappers hard-404 while the catalog flag is off", () => {
  const LEGACY_PREACHING_API_PREFIXES = [
    "assignments",
    "availability",
    "calendar",
    "calendar-export",
    "calendar-feed",
    "contacts",
    "group-join-links",
    "join-applications",
    "leaders",
    "locations",
    "ministry",
    "planning-weeks",
    "preaching-profile",
    "reminders",
    "self-assignments",
    "suggestions",
    "twilio",
  ] as const;

  it("matches every legacy Preaching API family under the proxy config so the guard actually runs", () => {
    for (const prefix of LEGACY_PREACHING_API_PREFIXES) {
      const url = `/api/partner/${prefix}`;
      expect(
        unstable_doesMiddlewareMatch({ config, nextConfig: {}, url }),
        url,
      ).toBe(true);
    }
  });

  it("404s each of the 17 legacy families, with a subpath, while the flag is off", () => {
    process.env.LV_ZION_PUBLIC_DEMO = "false";
    delete process.env.PREACHING_COMPANION_ENABLED;

    for (const prefix of LEGACY_PREACHING_API_PREFIXES) {
      for (const path of [`/api/partner/${prefix}`, `/api/partner/${prefix}/example_id`]) {
        const response = proxy(new NextRequest(`https://lvzion.example${path}`));
        expect(response.status, path).toBe(404);
        expect(response.headers.get("cache-control"), path).toBe(
          "private, no-store, max-age=0",
        );
        expect(response.headers.get("x-middleware-next"), path).toBeNull();
      }
    }
  });

  it("fails closed on anything other than the exact string true", () => {
    process.env.LV_ZION_PUBLIC_DEMO = "false";
    for (const value of ["", "false", "TRUE", "1", "yes"]) {
      process.env.PREACHING_COMPANION_ENABLED = value;
      expect(
        proxy(new NextRequest("https://lvzion.example/api/partner/assignments")).status,
        value,
      ).toBe(404);
    }
  });

  it("passes each family through once the catalog flag is exactly true", () => {
    process.env.LV_ZION_PUBLIC_DEMO = "false";
    process.env.PREACHING_COMPANION_ENABLED = "true";

    for (const prefix of LEGACY_PREACHING_API_PREFIXES) {
      const response = proxy(new NextRequest(`https://lvzion.example/api/partner/${prefix}`));
      expect(response.status, prefix).toBe(200);
      expect(response.headers.get("x-middleware-next"), prefix).toBe("1");
    }
  });

  it("matches on a path segment, not a substring, so a neighboring name is left open", () => {
    process.env.LV_ZION_PUBLIC_DEMO = "false";
    delete process.env.PREACHING_COMPANION_ENABLED;

    for (const path of [
      "/api/partner/contactsx",
      "/api/partner/assignmentsarchive",
      "/api/partner/leadersboard",
    ]) {
      const response = proxy(new NextRequest(`https://lvzion.example${path}`));
      expect(response.status, path).not.toBe(404);
    }
  });

  it("never 404s a shared route from this guard, flag on or off", () => {
    const sharedPaths = [
      "/api/partner/organization",
      "/api/partner/organization/archive",
      "/api/partner/organization/bulk",
      "/api/partner/support",
      "/api/partner/support/support_123",
      "/api/partner/auth/signin",
      "/api/partner/auth/bootstrap",
      "/api/partner/auth/enroll",
      "/api/partner/admin/accounts",
      "/api/partner/admin/audit",
      "/api/partner/admin/modules",
      "/api/partner/admin/invitations",
      "/api/partner/admin/support-sessions/home",
      "/api/partner/admin/support-sessions/start",
      "/api/partner/admin/support-sessions/context",
      "/api/partner/admin/support-sessions/exit",
      "/api/partner/admin/system-status",
      "/api/partner/admin/apps",
      "/api/partner/invitations",
      "/api/partner/invitations/invitation_key_123",
      "/api/partner/recovery/token_123",
      "/api/partner/recovery/accept",
      "/api/partner/notifications",
      "/api/partner/phone/preferences",
      "/api/partner/phone/verification",
      "/api/partner/me",
      "/api/partner/members",
      "/api/partner/memberships",
      "/api/partner/global-roles",
      "/api/partner/module-grants",
      "/api/partner/access-requests",
      "/api/partner/access-requests/confirm",
      "/api/partner/audit",
    ];

    process.env.LV_ZION_PUBLIC_DEMO = "false";
    delete process.env.PREACHING_COMPANION_ENABLED;
    for (const path of sharedPaths) {
      expect(
        proxy(new NextRequest(`https://lvzion.example${path}`)).status,
        path,
      ).not.toBe(404);
    }

    process.env.PREACHING_COMPANION_ENABLED = "true";
    for (const path of sharedPaths) {
      expect(
        proxy(new NextRequest(`https://lvzion.example${path}`)).status,
        path,
      ).not.toBe(404);
    }
  });
});

describe("the demo pages hand over once the app is open", () => {
  it("sends each demo page to the real module after the flip", () => {
    process.env.LV_ZION_PUBLIC_DEMO = "false";
    process.env.PREACHING_COMPANION_ENABLED = "true";
    const cases: Array<[string, string]> = [
      ["/demo/worship", "/worship"],
      ["/demo/rooms", "/rooms"],
      ["/demo/rooms/tv", "/rooms/tv"],
      ["/demo/preaching", "/partner"],
    ];
    for (const [from, to] of cases) {
      expect(
        proxy(new NextRequest(`https://lvzion.example${from}`)).headers.get("location"),
        from,
      ).toBe(`https://lvzion.example${to}`);
    }
  });

  it("sends the Preaching demo home while Companion is closed, never to a 404", () => {
    process.env.LV_ZION_PUBLIC_DEMO = "false";
    process.env.PREACHING_COMPANION_ENABLED = "off";
    expect(
      proxy(new NextRequest("https://lvzion.example/demo/preaching")).headers.get("location"),
    ).toBe("https://lvzion.example/");
  });

  it("rescues the lobby screen, which was pointed at a demo URL for a week", () => {
    process.env.LV_ZION_PUBLIC_DEMO = "false";
    // /api/demo/rooms/tv answers 404 once demo mode is off, so without this the
    // wall display renders an empty board rather than the church's schedule.
    expect(
      proxy(new NextRequest("https://lvzion.example/demo/rooms/tv")).headers.get("location"),
    ).toBe("https://lvzion.example/rooms/tv");
  });

  it("leaves the demo pages alone while demo mode is on", () => {
    process.env.LV_ZION_PUBLIC_DEMO = "true";
    for (const path of ["/demo/worship", "/demo/rooms", "/demo/rooms/tv", "/demo/preaching"]) {
      const response = proxy(new NextRequest(`https://lvzion.example${path}`));
      expect(response.headers.get("location"), path).toBeNull();
      expect(response.status, path).toBe(200);
    }
  });
});
