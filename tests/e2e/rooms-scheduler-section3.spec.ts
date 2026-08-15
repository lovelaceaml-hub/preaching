import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

test.describe("Study Rooms Section 3 scheduler", () => {
  test("public and access-request modes keep privacy and date navigation honest", async ({ page }) => {
    await page.goto("/rooms-preview?role=member&screen=availability&journey=public");
    await expect(page.getByRole("heading", { name: /Open or Reserved/i })).toBeVisible();
    await expect(page.getByText("Open", { exact: true }).first()).toBeVisible();
    await expect(page.getByText("Reserved", { exact: true }).first()).toBeVisible();
    await expect(page.locator("body")).not.toContainText("Grace Lee");
    await expect(page.locator("body")).not.toContainText("Contact");

    const dates = page.getByRole("button", { name: /Next|Also eligible/ });
    await dates.nth(1).click();
    await expect(page.locator("#rooms-availability-title")).toBeVisible();
    await expect(page.locator("body")).toContainText("Tuesday");

    await page.goto("/rooms-preview?role=member&screen=availability&journey=access-request");
    await page.getByRole("button", { name: /Request Rooms access/ }).first().click();
    await expect(page.getByRole("heading", { name: /Request access before you reserve/i })).toBeVisible();
    await page.getByLabel(/Why do you need Study Rooms access/i).fill("I need a room for member contact.");
    await page.getByRole("button", { name: /Submit request/ }).click();
    await expect(page.getByRole("heading", { name: /coordinator has your request/i })).toBeVisible();
  });

  test("member mode completes the open-span flow and exposes reservations", async ({ page }) => {
    await page.goto("/rooms-preview?role=member&screen=availability");
    await expect(page.getByRole("heading", { name: /Choose an open span/i })).toBeVisible();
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
    // The preview member owns two upcoming spans, and both must be cancellable;
    // each Cancel button names its own span so they can be told apart.
    await expect(page.getByRole("button", { name: /^Cancel Study Room|^Cancel TV/ })).toHaveCount(2);
    await expect(page.getByText(/Recent updates/)).toBeVisible();
  });

  test("phone and desktop scheduler surfaces do not overflow or raise serious axe findings", async ({ page }) => {
    for (const viewport of [{ width: 390, height: 844 }, { width: 1440, height: 900 }]) {
      await page.setViewportSize(viewport);
      await page.goto("/rooms-preview?role=member&screen=availability");
      const dimensions = await page.evaluate(() => ({
        documentWidth: document.documentElement.scrollWidth,
        viewportWidth: window.innerWidth,
      }));
      expect(dimensions.documentWidth).toBeLessThanOrEqual(dimensions.viewportWidth);
      const results = await new AxeBuilder({ page }).analyze();
      expect(results.violations.filter((item) => ["critical", "serious"].includes(item.impact ?? ""))).toEqual([]);
    }
  });
});
