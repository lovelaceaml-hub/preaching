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
    await expect(page.getByText("Checking your secure sign-in…")).toBeVisible();
    await expect(page.getByRole("heading", { name: "Schedule did not open" })).toBeVisible({
      timeout: 15_000,
    });
    await expect(page.getByRole("button", { name: "Try again" })).toBeVisible();
    await expect(page.getByRole("link", { name: "Go to sign in" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Go back" })).toBeVisible();
  });

  test("sign-in exits a stalled request instead of stranding the member", async ({ page }) => {
    test.setTimeout(45_000);
    await page.route("**/api/partner/auth/signin", (route) => delayedJson(route, {}));

    await page.goto("/signin");
    await page.getByLabel("Username or email").fill("pilot.member");
    await page.getByLabel("Password", { exact: true }).fill("sabbath morning lamp");
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    await expect(page.getByRole("button", { name: "Signing in…" })).toBeVisible();
    // The button must come back. A form that stays disabled forever is the
    // launch-day complaint this whole section exists to fix.
    await expect(page.locator("p[role='alert']")).toContainText("connection", {
      timeout: 25_000,
    });
    await expect(page.getByRole("button", { name: "Sign in", exact: true })).toBeEnabled();
  });

  test("sign-up exits a stalled request instead of stranding the visitor", async ({ page }) => {
    test.setTimeout(45_000);
    await page.route("**/api/partner/auth/signup", (route) => delayedJson(route, {}));

    await page.goto("/signup");
    await page.getByLabel("Email address").fill("stalled@example.com");
    await page.getByLabel("Choose a username").fill("stalled.visitor");
    await page.getByLabel("Choose a password", { exact: true }).fill("sabbath morning lamp");
    await page.getByLabel("Confirm password").fill("sabbath morning lamp");
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.getByRole("button", { name: "Creating account…" })).toBeVisible();
    await expect(page.locator("p[role='alert']")).toContainText("connection", {
      timeout: 25_000,
    });
    await expect(page.getByRole("button", { name: "Create account" })).toBeEnabled();
  });

  test("makes exactly one /api/partner/me request on initial load of the signed-in shell", async ({ page }) => {
    let meCount = 0;
    await page.route("**/api/partner/me", async (route) => {
      meCount += 1;
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          user: { displayName: "Jordan Member", username: "jordan_member" },
          scopes: {
            isAppAdmin: false,
            managedGroupIds: [],
            managedUnitIds: [],
          },
        }),
      });
    });

    await page.goto("/partner");
    await expect(page.locator("[data-design-ready]")).toBeVisible();
    expect(meCount).toBe(1);
  });
});
