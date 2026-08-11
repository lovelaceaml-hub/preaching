import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

test("temporary public release home opens live schedules while Preaching stays unreleased", async ({ page, request }) => {
  await page.goto("/");

  await expect(page.getByText("Open to view", { exact: true })).toBeVisible();
  // The one question the congregation actually has, answered on every public page.
  await expect(page.getByText(/Member sign-in isn.t open yet/)).toBeVisible();
  await expect(page.getByRole("link", { name: "Sign in" })).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Worship Duty" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Preaching" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Study Rooms" })).toBeVisible();
  await expect(page.getByText("Coming soon", { exact: true }).last()).toBeVisible();

  await expect(page.getByRole("link", { name: /See the schedule/ }).first()).toHaveAttribute("href", "/demo/worship");
  await expect(page.getByRole("link", { name: /See the schedule/ }).last()).toHaveAttribute("href", "/demo/rooms");
  await expect(page.getByRole("heading", { name: "Preaching" }).locator("xpath=ancestor::section[1]").getByRole("link")).toHaveCount(0);
  // No internal plumbing named to the congregation.
  await expect(page.getByText(/Firebase/i)).toHaveCount(0);

  for (const [path, destination] of [
    ["/partner/me", "/demo/preaching"],
    ["/worship", "/demo/worship"],
    ["/rooms", "/demo/rooms"],
    // The lobby display gets the lobby display, not the phone page.
    ["/rooms/tv", "/demo/rooms/tv"],
    // Section 4's front door is built and deployed but deliberately shut:
    // approving a request mails an invitation, and an invitation cannot be
    // accepted while /worship/join redirects. Section 10 opens both at once.
    ["/partner/request-access", "/demo/preaching"],
  ]) {
    const response = await request.get(path, { maxRedirects: 0 });
    expect(response.status()).toBe(307);
    expect(response.headers().location).toBe(destination);
  }

  // The sign-in doors stay OPEN during demo mode (Section 3, commit f4d390e).
  // Closing them locked the app's own administrator out: with the sign-in page
  // redirected there was no way to present a passkey. This assertion read
  // "/partner/access redirects" until Section 5 and was simply stale.
  const signIn = await request.get("/partner/access", { maxRedirects: 0 });
  expect(signIn.status()).toBe(200);

  const legacyScreen = await request.get("/prime-time", { maxRedirects: 0 });
  expect(legacyScreen.status()).toBe(307);
  expect(legacyScreen.headers().location).toBe("/");

  for (const path of ["/api/rooms/tv", "/api/signups", "/api/directory"]) {
    const response = await request.get(path);
    expect(response.status()).toBe(404);
  }

  const privateApi = await request.get("/api/partner/me");
  expect(privateApi.status()).toBe(401);
});

test("the live schedules keep their established Vercel interfaces and Preaching is clearly unreleased", async ({ page, request }) => {
  await page.goto("/demo/worship");
  const appSwitcher = page.getByRole("navigation", { name: "LV Zion apps" });
  await expect(appSwitcher).toBeVisible();
  // Every destination is readable as words. This used to be four unlabelled
  // icon squares — a door glyph does not say "Study Rooms" to somebody opening
  // the link for the first time, and DESIGN.md rules out icon-only tabs.
  for (const label of ["LV Zion", "Worship", "Rooms"]) {
    await expect(appSwitcher.getByText(label, { exact: true })).toBeVisible();
  }
  await expect(appSwitcher.getByText("Preaching", { exact: true })).toHaveCount(0);
  await expect(appSwitcher.getByRole("link", { name: "LV Zion", exact: true })).toHaveAttribute("href", "/");
  await expect(appSwitcher.getByRole("link", { name: "Study Rooms", exact: true })).toHaveAttribute("href", "/demo/rooms");
  // The fixed schedule canvas is pushed down by the MEASURED height of the
  // shared chrome, not by a hard-coded 48px. Labels and the sign-in notice both
  // made that band taller; a literal would let the canvas cover them.
  const noticeBox = await page.getByText(/Member sign-in isn.t open yet/).boundingBox();
  const worshipCanvasBox = await page.locator('[data-public-schedule="true"]').boundingBox();
  expect(noticeBox).not.toBeNull();
  expect(worshipCanvasBox).not.toBeNull();
  expect(worshipCanvasBox!.y).toBeGreaterThanOrEqual(noticeBox!.y + noticeBox!.height - 1);
  await expect(page.getByRole("heading", { name: "Service Timeline" })).toBeVisible();
  await expect(page.getByText("Live schedule", { exact: true })).toBeVisible();
  await expect(page.getByText("Live Firebase schedule · read-only", { exact: true })).toHaveCount(1);
  await expect(page.getByText("Fictional names and schedules", { exact: true })).toHaveCount(0);
  await expect(page.locator("iframe")).toHaveCount(0);
  const preachingDemo = await request.get("/demo/preaching");
  expect(preachingDemo.ok()).toBe(true);
  expect(await preachingDemo.text()).toContain("Sample information only");
  // The sample week is derived, never a literal that goes stale on the shelf.
  expect(await preachingDemo.text()).not.toContain("July 20");

  await page.goto("/demo/rooms");
  await expect(page.getByTestId("rooms-availability-heading")).toBeVisible();
  await expect(page.getByText("Live Firebase schedule · read-only", { exact: true })).toHaveCount(1);
  await expect(page.getByText("Reserving a room needs a member account.", { exact: false })).toBeVisible();
  await expect(page.getByRole("button", { name: "My reservations" })).toHaveCount(0);
  // A one-tab bar whose only destination is the open page is not navigation;
  // it was a floating panel covering the timeline underneath it.
  await expect(page.getByRole("navigation", { name: "Study Rooms navigation" })).toHaveCount(0);
  await expect(page.locator("iframe")).toHaveCount(0);
});

test("the frozen public Worship demo remains unchanged and accessible", async ({ page }) => {
  await page.goto("/demo/worship");
  await expect(page.locator('[data-public-schedule="true"]')).toBeVisible();
  await expect(page.getByRole("heading", { name: "Service Timeline" })).toBeVisible();
  await expect(page.getByText("Live schedule", { exact: true })).toBeVisible();
  await expect(page.getByText("Live Firebase schedule · read-only", { exact: true })).toHaveCount(1);
  await expect(page.getByText("Fictional names and schedules", { exact: true })).toHaveCount(0);
  const results = await new AxeBuilder({ page }).analyze();
  expect(
    results.violations.filter((violation) =>
      ["critical", "serious"].includes(violation.impact ?? ""),
    ),
  ).toEqual([]);
});

test("every public page a stranger can reach is free of serious accessibility violations", async ({ page }) => {
  // These are the pages the congregation is looking at today, and the only
  // pages most of them will ever see. Section 5 rebuilt the chrome on all of
  // them, so the chrome is what this is really guarding: the app switcher went
  // from four unlabelled icons to real text, and the sign-in notice was added
  // above a fixed-position canvas that used to assume nothing sat there.
  for (const path of ["/", "/demo/worship", "/demo/preaching", "/demo/rooms", "/demo/rooms/tv"]) {
    await page.goto(path);
    const results = await new AxeBuilder({ page }).analyze();
    const serious = results.violations.filter((violation) =>
      ["critical", "serious"].includes(violation.impact ?? ""),
    );
    expect(serious, `${path}: ${serious.map((item) => item.id).join(", ")}`).toEqual([]);
  }
});
