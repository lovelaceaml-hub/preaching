import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

test("approved member journey works by phone and desktop", async ({ page }) => {
  const initialViewport = page.viewportSize();
  await page.goto("/rooms-preview?screen=availability");
  await expect(page.locator("[data-prototype-screen='availability']")).toBeVisible();

  if ((page.viewportSize()?.width ?? 0) <= 700) {
    const mobileSchedule = page.getByTestId("mobile-room-schedule");
    await expect(mobileSchedule).toBeVisible();
    await expect(mobileSchedule.locator("[data-mobile-start]")).toHaveCount(5);
    await expect(mobileSchedule.locator("[data-mobile-start='10:00'] [data-mobile-unit]")).toHaveCount(4);
    await expect(mobileSchedule.locator("[data-mobile-unit='room-4']").first()).toContainText("Open");
    const laterButton = page.getByRole("button", { name: "Later" });
    while (await laterButton.isEnabled()) await laterButton.click();
    await expect(mobileSchedule.locator("[data-mobile-start='22:30']")).toBeVisible();
    await expect(page.getByTestId("room-window-label")).toHaveText("8:30 PM–11:00 PM");
    const earlierButton = page.getByRole("button", { name: "Earlier" });
    while (await earlierButton.isEnabled()) await earlierButton.click();
    await expect(mobileSchedule.locator("[data-mobile-start='10:00']")).toBeVisible();
    await expect(page.getByTestId("room-window-label")).toHaveText("10:00 AM–12:30 PM");
    await page.setViewportSize({ width: 320, height: 640 });
    const narrowDimensions = await page.evaluate(() => ({
      documentWidth: document.documentElement.scrollWidth,
      viewportWidth: window.innerWidth,
    }));
    expect(narrowDimensions.documentWidth).toBeLessThanOrEqual(narrowDimensions.viewportWidth);
    if (initialViewport) await page.setViewportSize(initialViewport);
  }

  await page.locator("[data-contract-action='open-span-start']:visible").click();
  await expect(page.locator("[data-prototype-screen='end-time']")).toBeVisible();
  await page.locator("[data-contract-action='rooms-ending']").nth(1).click();
  await expect(page.locator("[data-prototype-screen='details']")).toBeVisible();
  await page.getByRole("button", { name: "New Member" }).click();
  await page.locator("[data-contract-action='rooms-confirm']").click();
  await expect(page.locator("[data-prototype-screen='success']")).toContainText("Reservation confirmed");
  await page.locator("[data-contract-action='rooms-open-mine']").click();
  await expect(page.locator("[data-prototype-screen='mine']")).toContainText("Across your signed-in devices");

  const dimensions = await page.evaluate(() => ({
    documentWidth: document.documentElement.scrollWidth,
    viewportWidth: window.innerWidth,
  }));
  expect(dimensions.documentWidth).toBeLessThanOrEqual(dimensions.viewportWidth);
});

test("approved empty, loading, error, success, and manage references remain reachable", async ({ page }) => {
  for (const screen of ["empty", "loading", "error", "success"] as const) {
    await page.goto(`/rooms-preview?screen=${screen}`);
    await expect(page.locator(`[data-prototype-screen='${screen}']`)).toBeVisible();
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
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      headers: { ETag: '"rooms-e2e"' },
      body: JSON.stringify({
        date: "2026-08-01",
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
  await expect(page.getByText("Reconnecting")).toBeVisible();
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
