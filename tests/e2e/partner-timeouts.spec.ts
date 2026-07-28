import { expect, test, type Route } from "@playwright/test";

async function delayedJson(route: Route, value: unknown, delayMs = 20_000) {
  await new Promise((resolve) => setTimeout(resolve, delayMs));
  if (route.request().failure()) return;
  await route.fulfill({
    status: 200,
    contentType: "application/json",
    body: JSON.stringify(value),
  }).catch(() => undefined);
}

test.describe("bounded busy states", () => {
  test.beforeEach(({}, testInfo) => {
    test.skip(testInfo.project.name !== "desktop-chromium", "One browser covers deterministic timeout behavior.");
  });

  test("private Schedule exits a stalled session check with retry and escape controls", async ({ page }) => {
    test.setTimeout(35_000);
    await page.route("**/api/partner/me", (route) => delayedJson(route, {}));

    await page.goto("/partner/schedule");
    await expect(page.getByText("Opening your private schedule…")).toBeVisible();
    await expect(page.getByRole("heading", { name: "Schedule did not open" })).toBeVisible({
      timeout: 15_000,
    });
    await expect(page.getByRole("button", { name: "Try again" })).toBeVisible();
    await expect(page.getByRole("link", { name: "Go to sign in" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Go back" })).toBeVisible();
  });

  test("PIN sign-in exits a stalled verification request", async ({ page }) => {
    test.setTimeout(35_000);
    await page.route("**/api/partner/me", (route) =>
      route.fulfill({
        status: 401,
        contentType: "application/json",
        body: JSON.stringify({ error: { code: "unauthenticated", message: "Sign in to continue." } }),
      }));
    await page.route("**/api/partner/auth/pin/verify", (route) => delayedJson(route, {}));

    await page.goto("/partner/access");
    await page.getByRole("textbox", { name: "Full name", exact: true }).fill("Pilot Member");
    await page.getByLabel("Personal PIN").fill("640275");
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    await expect(page.getByRole("button", { name: "Signing in…" })).toBeVisible();
    await expect(page.locator("p[role='alert']")).toContainText("taking longer than expected", {
      timeout: 15_000,
    });
    await expect(page.getByRole("button", { name: "Sign in", exact: true })).toBeEnabled();
  });

  test("passkey sign-in exits a stalled options request", async ({ page }) => {
    test.setTimeout(35_000);
    await page.route("**/api/partner/me", (route) =>
      route.fulfill({
        status: 401,
        contentType: "application/json",
        body: JSON.stringify({ error: { code: "unauthenticated", message: "Sign in to continue." } }),
      }));
    await page.route("**/api/partner/auth/passkeys/options", (route) => delayedJson(route, {}));

    await page.goto("/partner/access");
    await page.getByRole("button", { name: "Use Face ID or fingerprint" }).click();
    await expect(page.getByRole("button", { name: "Checking…" })).toBeVisible();
    await expect(page.locator("p[role='alert']")).toContainText("taking longer than expected", {
      timeout: 15_000,
    });
    await expect(page.getByRole("button", { name: "Use Face ID or fingerprint" })).toBeEnabled();
  });
});
