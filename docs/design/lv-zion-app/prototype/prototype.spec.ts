import { expect, test } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";

const memberHome = "/docs/design/lv-zion-app/prototype/index.html?flow=member&screen=home";
const adminEntry = "/docs/design/lv-zion-app/prototype/index.html?flow=admin&authority=confirmed&screen=entry";
const stateUrl = (state: string, flow = "member") =>
  `/docs/design/lv-zion-app/prototype/index.html?flow=${flow}${flow === "admin" ? "&authority=confirmed" : ""}&state=${state}`;

test.describe("LV Zion App Section 1B prototype", () => {
  test("member journey reaches a visible success and returns home", async ({ page }) => {
    await page.goto(memberHome);
    await expect(page.locator("[data-prototype-screen='member-home']")).toBeVisible();
    await page.getByRole("link", { name: "Open Worship Duty" }).click();
    await expect(page.locator("[data-prototype-screen='member-service']")).toBeVisible();
    await page.getByRole("link", { name: "Review duty" }).click();
    await expect(page.locator("[data-prototype-screen='member-confirm']")).toBeVisible();
    await page.getByRole("link", { name: "Keep this duty" }).click();
    await expect(page.locator("[data-prototype-screen='member-success']")).toBeVisible();
    await expect(page.getByRole("heading", { name: "Your duty is confirmed." })).toBeVisible();
    await page.getByRole("link", { name: "Return to LV Zion App" }).click();
    await expect(page.locator("[data-prototype-screen='member-home']")).toBeVisible();
  });

  test("administrator journey requires confirmed fictional server authority", async ({ page }) => {
    await page.goto("/docs/design/lv-zion-app/prototype/index.html?flow=admin&screen=entry");
    await expect(page.locator("[data-prototype-screen='admin-blocked']")).toBeVisible();
    await page.goto(adminEntry);
    await expect(page.locator("[data-prototype-screen='admin-entry']")).toBeVisible();
    await expect(page.getByText("Server authority confirmed")).toBeVisible();
    await expect(page.locator("body")).not.toContainText("Avery Sample");
    await page.getByRole("link", { name: "Open Administrator" }).click();
    await expect(page.locator("[data-prototype-screen='admin-dashboard']")).toBeVisible();
    await page.getByRole("link", { name: "Review account access" }).click();
    await expect(page.locator("[data-prototype-screen='admin-accounts']")).toBeVisible();
    await page.getByRole("link", { name: "Open module work" }).click();
    await expect(page.locator("[data-prototype-screen='admin-modules']")).toBeVisible();
    await page.getByRole("link", { name: "Save preview note" }).click();
    await expect(page.locator("[data-prototype-screen='admin-success']")).toBeVisible();
    await expect(page.locator("body")).not.toContainText("Avery Sample");
  });

  for (const state of ["loading", "empty", "error", "success", "offline"]) {
    test(`member ${state} state is reachable and recoverable`, async ({ page }) => {
      await page.goto(stateUrl(state));
      await expect(page.locator(`[data-prototype-screen='${state}']`)).toBeVisible();
      await expect(page.locator("#state-title")).toBeVisible();
      if (state === "empty") {
        await page.getByRole("link", { name: "View the read-only schedule" }).click();
        await expect(page.locator("[data-prototype-screen='member-rooms']")).toBeVisible();
      } else {
        await page.getByRole("link", { name: /Continue with safe shell|Retry$|Retry when online|Return to LV Zion App/ }).click();
        await expect(page.locator("[data-prototype-screen='member-home']")).toBeVisible();
      }
    });
  }

  test("administrator offline state keeps a safe shell without member names", async ({ page }) => {
    await page.goto(stateUrl("offline", "admin").replace("&authority=confirmed", ""));
    await expect(page.locator("[data-prototype-screen='admin-blocked']")).toBeVisible();
    await page.goto(stateUrl("offline", "admin"));
    await expect(page.locator("[data-prototype-screen='offline']")).toBeVisible();
    await expect(page.getByText("Administrator preview").first()).toBeVisible();
    await expect(page.locator("body")).not.toContainText("Avery Sample");
  });

  test("keyboard focus, labels, and reduced motion remain available", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto(memberHome);
    await page.keyboard.press("Tab");
    await expect(page.locator(":focus")).toHaveAttribute("href", "#main-content");
    await page.keyboard.press("Tab");
    await expect(page.locator(":focus")).toHaveAttribute("href", /index\.html\?flow=member&screen=home/);
    await page.keyboard.press("Tab");
    await expect(page.locator(":focus")).toHaveAttribute("href", /screen=account/);
    await expect(page.locator("html")).toHaveAttribute("data-motion", "reduced");
    await expect(page.locator("body")).toHaveAccessibleName("");
  });

  test("member and administrator screens pass automated accessibility checks", async ({ page }) => {
    for (const url of [memberHome, adminEntry, stateUrl("error"), stateUrl("offline", "admin")]) {
      await page.goto(url);
      const results = await new AxeBuilder({ page }).analyze();
      expect(results.violations, `${url} has accessibility violations`).toEqual([]);
    }
  });
});
