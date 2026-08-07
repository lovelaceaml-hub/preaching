import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

test("approved member journey works by phone and desktop", async ({ page }) => {
  const initialViewport = page.viewportSize();
  await page.goto("/rooms-preview?screen=availability");
  await expect(page.locator("[data-prototype-screen='availability']")).toBeVisible();

  if ((page.viewportSize()?.width ?? 0) <= 700) {
    const mobileSchedule = page.getByTestId("mobile-room-schedule");
    await expect(mobileSchedule).toBeVisible();
    await expect(page.getByTestId("room-timeline-label")).toHaveText("Full day · 9:00 AM–11:00 PM");
    await expect(mobileSchedule.locator("[data-mobile-start]")).toHaveCount(22);
    await expect(mobileSchedule.locator("[data-mobile-service]")).toHaveCount(3);
    await expect(mobileSchedule.locator("[data-mobile-service='Morning service']")).toContainText("9:00 AM–10:00 AM");
    await expect(mobileSchedule.locator("[data-mobile-service='Afternoon service']")).toContainText("3:00 PM–4:00 PM");
    await expect(mobileSchedule.locator("[data-mobile-service='Evening service']")).toContainText("8:00 PM–9:00 PM");
    const compactPhoneMetrics = await page.evaluate(() => {
      const heading = document.querySelector("[data-testid='rooms-availability-heading']") as HTMLElement;
      const resourceButtons = [...document.querySelectorAll("[aria-label='Resource type'] button")] as HTMLElement[];
      const morningService = document.querySelector("[data-mobile-service='Morning service']") as HTMLElement;
      return {
        headingHeight: heading.getBoundingClientRect().height,
        headingFits: heading.scrollWidth <= heading.clientWidth,
        resourceHeights: resourceButtons.map((button) => button.getBoundingClientRect().height),
        morningServiceHeight: morningService.getBoundingClientRect().height,
      };
    });
    expect(compactPhoneMetrics.headingFits).toBe(true);
    expect(compactPhoneMetrics.headingHeight).toBeLessThanOrEqual(22);
    expect(compactPhoneMetrics.resourceHeights.every((height) => height <= 48)).toBe(true);
    expect(compactPhoneMetrics.morningServiceHeight).toBeLessThanOrEqual(48);
    await expect(mobileSchedule.locator("[data-mobile-start='22:30']")).toBeVisible();
    const elenaReservation = mobileSchedule.locator("[data-mobile-reservation='rrsv_preview_1']");
    await expect(elenaReservation).toHaveAttribute("data-duration-slots", "4");
    await expect(elenaReservation).toContainText("Elena M.");
    await expect(elenaReservation).toContainText("Contact");
    await expect(elenaReservation).toContainText("10a–12p");
    const graceReservation = mobileSchedule.locator("[data-mobile-reservation='rrsv_preview_grace']");
    await expect(graceReservation).toContainText("Grace L.");
    await expect(graceReservation).toContainText("Contact");
    await expect(graceReservation).toContainText("10–10:30a");
    await expect(page.getByRole("button", { name: "Choose 10:00 AM start; 1 of 4 study rooms open. Numbered unit assigned after confirmation." })).toBeVisible();
    await expect(page.getByRole("button", { name: "Later" })).toBeHidden();
    await page.getByRole("button", { name: "Next eligible day" }).click();
    await expect(page.getByTestId("room-timeline-label")).toHaveText("Full day · 10:00 AM–11:00 PM");
    await expect(mobileSchedule.locator("[data-mobile-start]")).toHaveCount(24);
    await expect(mobileSchedule.locator("[data-mobile-service]")).toHaveCount(1);
    await expect(mobileSchedule.locator("[data-mobile-service='Evening service']")).toContainText("8:00 PM–9:00 PM");
    await page.getByRole("button", { name: "Previous eligible day" }).click();
    await expect(page.getByTestId("room-timeline-label")).toHaveText("Full day · 9:00 AM–11:00 PM");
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
