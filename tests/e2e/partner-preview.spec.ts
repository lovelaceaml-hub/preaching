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

test("keeps suggestions in the selected group unless the leader expands the age-group scope", async ({ page }) => {
  await page.getByRole("button", { name: "2 Coverage" }).click();
  const otherGroups = page.getByRole("checkbox", { name: /Include other groups/ });

  await expect(otherGroups).not.toBeChecked();
  await expect(page.getByText("Suggestions stay within Group One by default.", { exact: false })).toBeVisible();
  await expect(page.getByText("Another age group is never included.", { exact: false })).toBeVisible();
  await expect(page.getByText(/same unit/i)).toHaveCount(0);
});

test("summarizes every day and expands the complete chronological schedule", async ({ page }) => {
  await page.getByRole("button", { name: "Schedule", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Week schedule" })).toBeVisible();

  const monday = page.getByRole("button", { name: /Monday: 2 teams, 4 people preaching/ });
  const tuesday = page.getByRole("button", { name: /Tuesday: 2 teams, 5 people preaching/ });
  const wednesday = page.getByRole("button", { name: /Wednesday: 0 teams, 0 people preaching/ });
  const thursday = page.getByRole("button", { name: /Thursday: 1 team, 2 people preaching/ });

  await expect(monday).toHaveAttribute("aria-expanded", "true");
  await expect(tuesday).toHaveAttribute("aria-expanded", "false");
  await expect(wednesday).toBeVisible();
  await expect(thursday).toBeVisible();
  await expect(page.getByTestId("schedule-team-monday-group-two")).toContainText("5:00–5:30 PM");
  await expect(page.getByTestId("schedule-team-two-person")).toContainText("5:30–6:30 PM");
  const expandedAccessibility = await new AxeBuilder({ page }).include("#preview-main").analyze();
  expect(expandedAccessibility.violations).toEqual([]);

  await monday.focus();
  await page.keyboard.press("Enter");
  await expect(monday).toHaveAttribute("aria-expanded", "false");
  await page.keyboard.press("Enter");
  await expect(monday).toHaveAttribute("aria-expanded", "true");

  await tuesday.click();
  await expect(monday).toHaveAttribute("aria-expanded", "false");
  await expect(tuesday).toHaveAttribute("aria-expanded", "true");
  await expect(page.getByTestId("schedule-team-tuesday-group-two")).toContainText("5:00–6:00 PM");
  await expect(page.getByTestId("schedule-team-three-person")).toContainText("6:00–7:00 PM");

  await wednesday.click();
  await expect(page.getByText("No preaching teams are scheduled for Wednesday.")).toBeVisible();
  const noHorizontalOverflow = await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
  expect(noHorizontalOverflow).toBe(true);
});

test("keeps private draft teams out of the member schedule", async ({ page }) => {
  await page.getByRole("combobox", { name: "View as" }).selectOption("member");
  await page.getByRole("button", { name: "Schedule", exact: true }).click();

  await expect(page.getByRole("button", { name: /Monday: 1 team, 2 people preaching/ })).toBeVisible();
  await expect(page.getByRole("button", { name: /Wednesday: 0 teams, 0 people preaching/ })).toBeVisible();
  await expect(page.getByText("Draft sample", { exact: true })).toHaveCount(0);
  await expect(page.getByText("Br. Samuel Brooks", { exact: true })).toHaveCount(0);
});

test("lets global schedulers open another age group's day board", async ({ page }) => {
  await page.getByRole("combobox", { name: "View as" }).selectOption("overseer");
  await page.getByRole("button", { name: "Schedule", exact: true }).click();
  const ageGroup = page.getByRole("combobox", { name: "Schedule age group" });

  await ageGroup.selectOption("female-young-adults");
  await expect(page.getByText("Female Young Adults · All groups", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: /Monday: 1 team, 2 people preaching/ })).toBeVisible();
  await expect(page.getByText("Sis. Elena Rodríguez", { exact: true })).toBeVisible();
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
  await expect(page.getByRole("button", { name: /Monday: 2 teams, 4 people preaching/ })).toBeVisible();

  await page.getByRole("button", { name: "Review publication" }).click();
  await page.getByRole("button", { name: "Confirm and publish sample week" }).click();
  await expect(page.getByRole("heading", { name: "Week published" })).toBeVisible();
  await expect(page.getByText("This receipt exists only in your browser preview. No real members were contacted.")).toBeVisible();

  await page.getByRole("button", { name: "Schedule", exact: true }).click();
  const wednesday = page.getByRole("button", { name: /Wednesday: 1 team, 3 people preaching/ });
  await wednesday.click();
  await expect(page.getByText("Handoff through Br. Nathan Kim")).toBeVisible();
  await expect(page.getByText("Nathan Kim's continuous commitment: 5:00–7:00 PM")).toBeVisible();
});

test("publishes only applied suggestions and keeps the rest private", async ({ page }) => {
  await page.getByRole("button", { name: "2 Coverage" }).click();
  await page.getByRole("button", { name: "Generate team suggestions" }).click();
  await page.getByRole("button", { name: "Apply", exact: true }).first().click();
  await page.getByRole("button", { name: "Review week", exact: true }).click();
  await page.getByRole("button", { name: "Review publication" }).click();

  await expect(page.getByText("Unapplied or rejected suggestions stay private.", { exact: false })).toBeVisible();
  await page.getByRole("button", { name: "Confirm and publish sample week" }).click();
  await page.getByRole("button", { name: "Schedule", exact: true }).click();

  await expect(page.getByRole("button", { name: /Monday: 2 teams, 4 people preaching/ })).toBeVisible();
  await expect(page.getByRole("button", { name: /Tuesday: 1 team, 2 people preaching/ })).toBeVisible();
  await expect(page.getByText("Br. Jonah Williams", { exact: true })).toHaveCount(0);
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
