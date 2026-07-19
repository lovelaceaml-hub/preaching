import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

test.beforeEach(async ({ page }) => {
  await page.goto("/partner-preview");
  await page.evaluate(() => window.localStorage.clear());
  await page.reload();
  await expect(page.getByText("Sample data only — nothing here changes a real schedule.")).toBeVisible();
});

test("keeps the preview sample-only and usable with assistive technology", async ({ page }) => {
  await expect(page.getByRole("heading", { name: "Prepare the week of July 20–23" })).toBeVisible();
  await expect(page.getByRole("combobox", { name: "View as" })).toHaveValue("group-leader");

  const accessibility = await new AxeBuilder({ page }).analyze();
  expect(accessibility.violations).toEqual([]);
});

test("generates, reviews, and publishes fictional cross-group teams", async ({ page }) => {
  await page.getByRole("button", { name: "2 Coverage" }).click();
  await page.getByRole("checkbox", { name: /Include other groups/ }).check();
  await page.getByRole("button", { name: "Generate team suggestions" }).click();

  await expect(page.getByRole("heading", { name: "3 team suggestions" })).toBeVisible();
  await expect(page.getByText("Bridge handoff", { exact: true })).toBeVisible();
  await expect(page.getByText("Handoff through Nathan", { exact: true })).toBeVisible();

  while (await page.getByRole("button", { name: "Apply", exact: true }).count()) {
    await page.getByRole("button", { name: "Apply", exact: true }).first().click();
  }
  await page.getByRole("button", { name: "Review week", exact: true }).click();
  await expect(page.getByText("3 of 3 approved")).toBeVisible();

  await page.getByRole("button", { name: "Review publication" }).click();
  await page.getByRole("button", { name: "Confirm and publish sample week" }).click();
  await expect(page.getByRole("heading", { name: "Week published" })).toBeVisible();
  await expect(page.getByText("This receipt exists only in your browser preview. No real members were contacted.")).toBeVisible();
});

test("applies the unit-leader and app-admin permission boundary", async ({ page }) => {
  const role = page.getByRole("combobox", { name: "View as" });

  await role.selectOption("unit-leader");
  await page.getByRole("button", { name: "2 Coverage" }).click();
  await expect(page.getByRole("button", { name: "Generate team suggestions" })).toBeEnabled();
  await page.getByRole("button", { name: "Generate team suggestions" }).click();
  await expect(page.getByRole("heading", { name: "2 team suggestions" })).toBeVisible();
  await page.getByRole("button", { name: "Apply", exact: true }).first().click();
  await page.getByRole("button", { name: "Review week", exact: true }).click();
  await expect(page.getByRole("button", { name: "Review publication" })).toBeDisabled();

  await role.selectOption("app-admin");
  await page.getByRole("button", { name: "2 Coverage" }).click();
  await expect(page.getByRole("button", { name: "Generate team suggestions" })).toBeDisabled();
});
