import { expect, test } from "@playwright/test";

function currentPlanningMonday() {
  const losAngelesDate = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Los_Angeles",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
  const date = new Date(`${losAngelesDate}T12:00:00Z`);
  const day = date.getUTCDay();
  date.setUTCDate(date.getUTCDate() + (day === 0 ? 1 : day >= 5 ? 8 - day : 1 - day));
  return date.toISOString().slice(0, 10);
}

test("public signup responses expose occupancy without names or groups", async ({ request }) => {
  const response = await request.get(`/api/signups?date=${currentPlanningMonday()}`);
  expect(response.ok()).toBe(true);
  expect(response.headers()["cache-control"]).toContain("no-store");
  const payload = await response.json();
  expect(Array.isArray(payload.signups)).toBe(true);
  for (const signup of payload.signups) {
    expect(Object.keys(signup).sort()).toEqual(["locationId", "slot"]);
  }
});

test("coordinator rosters require an authenticated, revocable session", async ({ request }) => {
  const date = currentPlanningMonday();
  const denied = await request.get(`/api/signups?date=${date}&view=roster`);
  expect(denied.status()).toBe(401);

  const login = await request.post("/api/admin", {
    data: { action: "login", passcode: "local-e2e-only-passcode" },
  });
  expect(login.ok()).toBe(true);
  expect(login.headers()["set-cookie"]).toContain("__Host-preaching_admin_session=");
  expect(login.headers()["set-cookie"]).toContain("HttpOnly");

  const allowed = await request.get(`/api/signups?date=${date}&view=roster`);
  expect(allowed.ok()).toBe(true);
  expect(Array.isArray((await allowed.json()).signups)).toBe(true);

  const logout = await request.post("/api/admin", { data: { action: "logout" } });
  expect(logout.ok()).toBe(true);
  const revoked = await request.get(`/api/signups?date=${date}&view=roster`);
  expect(revoked.status()).toBe(401);
});

test("owner tokens are accepted only in a private request header", async ({ request }) => {
  const queryResponse = await request.get("/api/signups?token=fictional-owner-token");
  expect(queryResponse.status()).toBe(400);

  const headerResponse = await request.get("/api/signups", {
    headers: { "x-owner-token": "fictional-owner-token" },
  });
  expect(headerResponse.ok()).toBe(true);
  expect((await headerResponse.json()).signups).toEqual([]);
});
