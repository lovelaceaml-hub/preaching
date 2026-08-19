import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

test("approved member journey works by phone and desktop", async ({ page }) => {
  await page.goto("/rooms-preview?screen=availability");
  await expect(page.getByRole("heading", { name: /Choose an open span/i })).toBeVisible();
  await expect(page.getByText("Full-day schedule")).toBeVisible();
  await page.getByRole("button", { name: /Choose 10:00 AM start/ }).last().click();
  await expect(page.getByRole("heading", { name: /How long do you need/i })).toBeVisible();
  await page.getByRole("button", { name: /Continue/ }).click();
  await expect(page.getByRole("heading", { name: /Tell us what this is for/i })).toBeVisible();
  await page.getByRole("button", { name: "New Member" }).click();
  await page.getByRole("button", { name: /Review reservation/ }).click();
  await expect(page.getByRole("heading", { name: /Is this right/i })).toBeVisible();
  await page.getByRole("button", { name: /Confirm reservation/ }).click();
  await expect(page.getByRole("heading", { name: /Your span is held/i })).toBeVisible();
  await page.getByRole("button", { name: /Open My Reservations/ }).click();
  await expect(page.getByRole("heading", { name: /Your spans, in one place/i })).toBeVisible();
  const dimensions = await page.evaluate(() => ({
    documentWidth: document.documentElement.scrollWidth,
    viewportWidth: window.innerWidth,
  }));
  expect(dimensions.documentWidth).toBeLessThanOrEqual(dimensions.viewportWidth);
});

test("approved empty, loading, error, success, and manage references remain reachable", async ({ page }) => {
  for (const screen of ["empty", "loading", "error", "success"] as const) {
    await page.goto(`/rooms-preview?screen=${screen}`);
    const selector = screen === "empty" || screen === "success"
      ? `[data-unified-state='${screen}']`
      : `[data-prototype-screen='${screen}']`;
    await expect(page.locator(selector)).toBeVisible();
  }
  await page.goto("/rooms-preview?role=coordinator&screen=manage");
  await expect(page.locator("[data-prototype-screen='manage']")).toContainText("Protected workspace");
  await page.getByRole("button", { name: "Add reservation" }).click();
  await expect(page.getByLabel("Reservation owner")).toBeVisible();
  await expect(page.getByLabel("Private coordinator note")).toBeVisible();
  await page.getByRole("button", { name: "Close form" }).click();
  await page.locator("article").first().getByRole("button", { name: "Manage", exact: true }).click();
  await expect(page.getByText("Set out the welcome Bible before the study.")).toBeVisible();
  await expect(page.getByRole("button", { name: "End early" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Cancel reservation" })).toBeVisible();
  await page.getByRole("button", { name: "Protected workspace" }).click();
  await expect(page.getByRole("button", { name: "Appoint coordinator" })).toBeVisible();
});

test("Open Span preview has no serious accessibility violations", async ({ page }) => {
  await page.goto("/rooms-preview?screen=availability");
  const results = await new AxeBuilder({ page }).analyze();
  expect(results.violations.filter((violation) => ["critical", "serious"].includes(violation.impact ?? ""))).toEqual([]);
});

test("public TV stays privacy-filtered and keeps its last schedule offline", async ({ page, context }, testInfo) => {
  await page.route("**/api/rooms/tv?**", async (route) => {
    // Echo back the day the board actually asked for. This used to answer with
    // a hard-coded "2026-08-01", which stopped being an upcoming eligible day
    // the moment that Saturday passed — RoomsTv then correctly rejected the
    // payload as the wrong day and the test failed for a reason that had
    // nothing to do with privacy filtering.
    const requestedDate = new URL(route.request().url()).searchParams.get("date") ?? "";
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      headers: { ETag: '"rooms-e2e"' },
      body: JSON.stringify({
        date: requestedDate,
        reservations: [
          { unitId: "room-1", start: "10:00", end: "11:30", name: "Elena M.", purpose: "Contact study" },
          { unitId: "room-2", start: "16:00", end: "17:00", name: "Isaac V.", purpose: "Meeting" },
        ],
      }),
    });
  });
  await page.goto("/rooms/tv");
  await expect(page.getByRole("heading", { name: "Study Rooms at a glance." })).toBeVisible();
  await expect(page.getByText("Elena M.").first()).toBeVisible();
  await expect(page.locator("body")).not.toContainText("privateNote");
  await expect(page.locator("body")).not.toContainText("Whiteboard 1");
  await expect(page.locator("body")).not.toContainText("TV 1");

  await context.setOffline(true);
  await page.evaluate(() => window.dispatchEvent(new Event("offline")));
  await expect(page.getByText("Offline · last verified")).toBeVisible();
  await expect(page.getByText("Elena M.").first()).toBeVisible();
  await context.setOffline(false);

  if (testInfo.project.name === "desktop-chromium") {
    for (const viewport of [{ width: 1280, height: 720 }, { width: 1920, height: 1080 }]) {
      await page.setViewportSize(viewport);
      const dimensions = await page.evaluate(() => ({
        documentWidth: document.documentElement.scrollWidth,
        viewportWidth: window.innerWidth,
        documentHeight: document.documentElement.scrollHeight,
        viewportHeight: window.innerHeight,
      }));
      expect(dimensions.documentWidth).toBeLessThanOrEqual(dimensions.viewportWidth);
      expect(dimensions.documentHeight).toBeLessThanOrEqual(dimensions.viewportHeight);
    }
  }
});

test("coordinator operations console renders every queue and passes Axe on phone and desktop", async ({ page }, testInfo) => {
  const viewport = testInfo.project.name === "phone-chromium"
    ? { width: 390, height: 844 }
    : { width: 1440, height: 900 };
  await page.setViewportSize(viewport);
  await page.goto("/rooms-preview?role=coordinator&screen=console");
  await expect(page.getByRole("heading", { name: "See the whole day at once." })).toBeVisible();

  for (const label of [
    "Access requests",
    "Priority overrides",
    "Appeals",
    "Waitlist offers",
    "Transfers",
    "Resource issues",
    "Push failures",
    "Restorations",
    "Misuse",
  ]) {
    await expect(page.getByRole("button", { name: new RegExp(label) })).toBeVisible();
  }

  await expect(page.getByRole("region", { name: /Study rooms full-day coordinator schedule/i })).toBeVisible();
  const holdCell = page.getByRole("region", { name: /full-day coordinator schedule/i }).getByRole("button", { name: /Projector safety check hold/ }).first();
  await expect(holdCell).toContainText("Hold");

  await page.getByRole("button", { name: "TUE 4 AUG" }).click();
  await expect(page.getByRole("button", { name: "TUE 4 AUG" })).toHaveAttribute("aria-pressed", "true");
  await page.getByRole("button", { name: /Push failures/ }).click();
  await page.getByRole("button", { name: "Edit reservation" }).click();
  await expect(page.getByRole("heading", { name: "Edit reservation" })).toBeVisible();
  await expect(page.getByText("Started — only the private note can change")).toBeVisible();

  const dimensions = await page.evaluate(() => ({ documentWidth: document.documentElement.scrollWidth, viewportWidth: window.innerWidth }));
  expect(dimensions.documentWidth).toBeLessThanOrEqual(dimensions.viewportWidth);
  const results = await new AxeBuilder({ page }).analyze();
  expect(results.violations.filter((violation) => ["critical", "serious"].includes(violation.impact ?? ""))).toEqual([]);
});
