import { afterEach, describe, expect, it } from "vitest";
import { unstable_doesMiddlewareMatch } from "next/experimental/testing/server";
import { NextRequest } from "next/server";
import { config, proxy } from "./proxy";

const previousEnabled = process.env.PREACHING_COMPANION_ENABLED;
const previousPublicDemo = process.env.LV_ZION_PUBLIC_DEMO;

afterEach(() => {
  if (previousEnabled === undefined) delete process.env.PREACHING_COMPANION_ENABLED;
  else process.env.PREACHING_COMPANION_ENABLED = previousEnabled;
  if (previousPublicDemo === undefined) delete process.env.LV_ZION_PUBLIC_DEMO;
  else process.env.LV_ZION_PUBLIC_DEMO = previousPublicDemo;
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
      "/signup",
      "/board",
      "/locations",
      "/me",
      "/admin",
      "/dispatch",
      "/api/directory",
      "/api/signups",
      "/api/admin",
      "/api/rooms/tv",
    ]) {
      expect(unstable_doesMiddlewareMatch({ config, nextConfig: {}, url })).toBe(true);
    }

    for (const url of [
      "/api/partner/me",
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

  it("redirects browser module routes to separate public demos while leaving APIs out of scope", () => {
    process.env.LV_ZION_PUBLIC_DEMO = "true";

    // Was /partner/access until August 6, 2026. That page is now deliberately
    // left open during demo mode — see "the sign-in doors stay open" below.
    expect(proxy(new NextRequest("http://localhost/partner/me")).headers.get("location")).toBe("http://localhost/demo/preaching");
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
      expect(response.headers.get("location"), path).toContain("/demo/preaching");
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
      expect(response.headers.get("location"), path).toBeNull();
    }
  });

  it("still shows the public the demo", () => {
    process.env.LV_ZION_PUBLIC_DEMO = "true";
    expect(
      proxy(new NextRequest("https://lvzion.example/partner/me")).headers.get("location"),
    ).toContain("/demo/preaching");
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
    expect(proxy(request).headers.get("location")).toContain("/demo/preaching");
  });
});
