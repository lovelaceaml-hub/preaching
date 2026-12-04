import { expect, test } from "@playwright/test";

// Prime Time stays shut (Anthony, 2026-08-07, confirmed 2026-11-04). These tests
// run with LEGACY_PRIME_TIME_ENABLED unset, as production does. Turning that
// switch back on is covered in src/proxy.test.ts.

const CLOSED_SCREENS = ["/prime-time", "/board", "/locations", "/admin", "/dispatch"];
const CLOSED_APIS = ["/api/signups", "/api/directory", "/api/admin"];

test("closed Prime Time screens send people to the main address", async ({ request }) => {
  for (const path of CLOSED_SCREENS) {
    const response = await request.get(path, { maxRedirects: 0 });
    expect(response.status(), path).toBe(307);
    expect(response.headers().location, path).toBe("/");
  }
});

test("closed Prime Time APIs answer 404 and are not cached", async ({ request }) => {
  for (const path of CLOSED_APIS) {
    const response = await request.get(path);
    expect(response.status(), path).toBe(404);
    expect(response.headers()["cache-control"], path).toContain("no-store");
  }
});

test("closed Prime Time APIs ignore a query token, an owner token and a passcode", async ({ request }) => {
  const roster = await request.get("/api/signups?view=roster");
  expect(roster.status()).toBe(404);

  const queryToken = await request.get("/api/signups?token=fictional-owner-token");
  expect(queryToken.status()).toBe(404);

  const headerToken = await request.get("/api/signups", {
    headers: { "x-owner-token": "fictional-owner-token" },
  });
  expect(headerToken.status()).toBe(404);

  const login = await request.post("/api/admin", {
    data: { action: "login", passcode: "local-e2e-only-passcode" },
  });
  expect(login.status()).toBe(404);
  expect(login.headers()["set-cookie"]).toBeUndefined();
});
