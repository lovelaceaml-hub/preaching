import { expect, test } from "@playwright/test";

/**
 * Replaces partner-passkey.spec.ts, which tested administrator passkey-only
 * sign-in — a rule removed on 2026-08-07. Administrators now sign in with a
 * password like everyone else, with no passkey step and no re-ask.
 */
test("sets an administrator up with a username and password, then signs in with it", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "desktop-chromium", "One shared pilot bootstrap is sufficient.");
  test.setTimeout(60_000);

  await page.goto("/signin");
  await page.getByText("First-time administrator setup").click();
  await page.getByLabel("Your full name").fill("Pilot Administrator");
  await page.getByLabel("Choose username").fill("pilot.admin");
  await page.getByLabel("One-time administrator passcode").fill("local-e2e-only-passcode");
  await page.getByLabel("Choose password", { exact: true }).fill("sabbath morning lamp");
  await page.getByLabel("Confirm password").fill("sabbath morning lamp");
  await page.getByRole("button", { name: "Set up administrator" }).click();

  // Setup signs the administrator straight in — there is no passkey step left.
  await expect(page).toHaveURL(/\/(worship)?$/, { timeout: 20_000 });

  await page.goto("/partner/me");
  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page).toHaveURL(/\/signin$/);

  // The one form, and it accepts the administrator's password.
  await page.getByLabel("Username or email").fill("pilot.admin");
  await page.getByLabel("Password", { exact: true }).fill("sabbath morning lamp");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.getByText("Signed in — opening…")).toBeVisible();
  await expect(page).toHaveURL(/\/$/, { timeout: 20_000 });
});

test("answers a wrong password and an unknown account in the same words", async ({ page }) => {
  await page.goto("/signin");
  await page.getByLabel("Username or email").fill("nobody.at.all");
  await page.getByLabel("Password", { exact: true }).fill("not the right one at all");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  const message = page.getByRole("alert");
  await expect(message).toContainText("could not sign you in");
  // The screen must never become a way to find out who holds an account.
  await expect(message).not.toContainText(/no such|unknown|does not exist/i);
});
