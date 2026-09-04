import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { readFileSync } from "node:fs";
import path from "node:path";
import pixelmatch from "pixelmatch";
import lvZionDesignFidelityConfig from "../../lv-zion-app-design-fidelity.config.mjs";
// The project intentionally avoids adding a type dependency for this test-only image helper.
// @ts-expect-error pngjs does not ship declarations in the approved dependency set.
import { PNG } from "pngjs";

const { maxDiffPixelRatio, pixelThreshold } = lvZionDesignFidelityConfig;

const phoneReference = path.join(
  process.cwd(),
  "docs/design/lv-zion-app/fidelity/approved/member-home-phone.png",
);
const desktopReference = path.join(
  process.cwd(),
  "docs/design/lv-zion-app/fidelity/approved/member-home-desktop.png",
);

function fixturePath(fixture: string, state?: string): string {
  const params = new URLSearchParams({ fixture });
  if (state) params.set("state", state);
  return `/?${params.toString()}`;
}

async function expectNoHorizontalOverflow(page: Page) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(1);
}

async function expectNoAxeViolations(page: Page, surface: string) {
  const results = await new AxeBuilder({ page }).analyze();
  expect(results.violations, `${surface} has accessibility violations`).toEqual([]);
}

test.describe("LV Zion member home", () => {
  test("matches the approved phone or desktop Current LV Zion target", async ({ page }, testInfo) => {
    await page.goto(fixturePath("member"));
    await expect(page.locator("[data-design-ready]")).toBeVisible();
    await expect(page.getByRole("heading", { name: "Your service and ministry work, in one place." })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Worship Duty" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Preaching" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Study Rooms" })).toBeVisible();
    await expect(page.getByText("See the read-only schedule for Tuesday and Saturday.")).toBeVisible();
    const heroDescription = page.getByText(
      "Worship Duty is available and Study Rooms has a read-only schedule. Preaching will appear here when its release is ready.",
      { exact: true },
    );
    await expect(heroDescription).toHaveCSS("font-size", "16px");

    const referencePath = testInfo.project.name === "phone-chromium" ? phoneReference : desktopReference;
    const reference = PNG.sync.read(readFileSync(referencePath));
    const actual = PNG.sync.read(await page.screenshot());
    expect(actual.width).toBe(reference.width);
    expect(actual.height).toBe(reference.height);
    const diff = new PNG({ width: actual.width, height: actual.height });
    const changedPixels = pixelmatch(
      reference.data,
      actual.data,
      diff.data,
      actual.width,
      actual.height,
      { threshold: pixelThreshold },
    );
    expect(changedPixels / (actual.width * actual.height)).toBeLessThanOrEqual(maxDiffPixelRatio);
  });

  test("renders the catalog state explanations without unsafe routes", async ({ page }) => {
    await page.goto(fixturePath("member"));
    await expect(page.locator('[data-module-key="worship"]')).toHaveAttribute("data-module-state", "granted");
    await expect(page.locator('[data-module-key="preaching"]')).toHaveAttribute("data-module-state", "coming-soon");
    await expect(page.locator('[data-module-key="rooms"]')).toHaveAttribute("data-module-state", "granted");
    await expect(page.locator('[data-module-key="preaching"] [data-module-action]')).not.toHaveAttribute("href");

    await page.goto(fixturePath("account-only"), { waitUntil: "commit" });
    await expect(page.locator("[data-design-ready]")).toBeVisible();
    await expect(page.getByText("No apps yet. Ask your coordinator.")).toBeVisible();
    await expect(page.locator('[data-module-key="rooms"]')).toHaveAttribute("data-module-state", "informational-request");
    await expect(page.locator('[data-module-key="rooms"]').getByText("This information does not create an access request.")).toBeVisible();
    const informationalAction = page.locator('[data-module-key="rooms"] [data-module-action]');
    await expect(informationalAction).toHaveAttribute("aria-disabled", "true");
    await expect(informationalAction).not.toHaveAttribute("href");
    await expect(informationalAction).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
    await expect(informationalAction).toHaveCSS("border-radius", "0px");

    await page.goto(fixturePath("denied"), { waitUntil: "commit" });
    await expect(page.locator("[data-design-ready]")).toBeVisible();
    await expect(page.locator('[data-module-key="worship"]')).toHaveAttribute("data-module-state", "denied");
    await expect(page.getByText("An administrator has not made this module available to your account.")).toBeVisible();

    await page.goto(fixturePath("archived"), { waitUntil: "commit" });
    await expect(page.locator("[data-design-ready]")).toBeVisible();
    await expect(page.locator('[data-module-key="rooms"]')).toHaveAttribute("data-module-state", "archived");

    await page.goto(fixturePath("unavailable"), { waitUntil: "commit" });
    await expect(page.locator("[data-design-ready]")).toBeVisible();
    await expect(page.getByText("No apps yet. Ask your coordinator.")).toHaveCount(0);
    await expect(page.locator('[data-module-key="worship"]')).toHaveAttribute("data-module-state", "unavailable");
    await expect(page.locator('[data-module-key="rooms"]')).toHaveAttribute("data-module-state", "unavailable");
  });

  test("shows Administrator only for the server-derived administrator fixture", async ({ page }) => {
    await page.goto(fixturePath("member"), { waitUntil: "commit" });
    await expect(page.locator("[data-design-ready]")).toBeVisible();
    await expect(page.locator("[data-admin-entry]")).toHaveCount(0);
    await page.goto(fixturePath("admin"), { waitUntil: "commit" });
    await expect(page.locator("[data-design-ready]")).toBeVisible();
    await expect(page.locator("[data-admin-entry]")).toBeVisible();
    await expect(page.locator("[data-admin-entry]")).toHaveAttribute("href", "/manage");
  });

  for (const state of ["loading", "empty", "error", "success", "offline"] as const) {
    test(`keeps the approved shell in ${state} state`, async ({ page }) => {
      await page.goto(fixturePath("member", state), { waitUntil: "commit" });
      await expect(page.locator(`[data-home-status="${state}"]`)).toBeVisible();
      await expect(page.getByRole("heading", { name: "Worship Duty" })).toBeVisible();
      await expect(page.locator("[data-design-ready]")).toBeVisible();
      await expectNoHorizontalOverflow(page);
      await expect(page.getByText("No apps yet. Ask your coordinator.")).toHaveCount(0);
      const status = page.locator(`[data-home-status="${state}"]`);
      if (state === "error" || state === "offline") {
        await expect(status).not.toHaveAttribute("aria-live");
      } else {
        await expect(status).toHaveAttribute("aria-live", "polite");
      }
      if (state === "error" || state === "offline") {
        await expect(page.getByRole("button", { name: state === "error" ? "Retry" : "Retry when online" })).toBeVisible();
        await expectNoAxeViolations(page, `member home ${state} state`);
      }
    });
  }

  test("keeps signed-out module navigation fail closed", async ({ page }) => {
    let meInterceptCount = 0;
    await page.route("**/api/partner/me", async (route) => {
      meInterceptCount += 1;
      await route.fulfill({
        status: 401,
        contentType: "application/json",
        body: JSON.stringify({ error: { code: "unauthenticated", message: "Sign in required." } }),
      });
    });
    // Signed-in Worship and Rooms no longer render the shared switcher, so this
    // fail-closed check moves to /partner, which still does and still renders
    // for a signed-out visitor.
    await page.goto("/partner");
    await expect(page.getByRole("navigation", { name: "LV Zion apps" })).toBeVisible();
    await expect.poll(() => meInterceptCount).toBeGreaterThanOrEqual(1);
    await expect(page.locator('a[href="/worship"]')).toHaveCount(0);
    await expect(page.locator('a[href="/rooms"]')).toHaveCount(0);

    await page.goto(fixturePath("signed-out"));
    await expect(page.getByRole("navigation", { name: "LV Zion apps" })).toHaveCount(0);
    await expect(page.getByRole("link", { name: "Sign in to open" }).first()).toHaveAttribute(
      "href",
      "/signin?returnTo=%2Fworship",
    );
  });

  test("keeps auth pages to one main landmark with the LV Zion identity", async ({ page }) => {
    for (const route of ["/signin", "/signup"]) {
      await page.goto(route);
      await expect(page.locator("main")).toHaveCount(1);
      await expect(page.getByRole("link", { name: "LV Zion" })).toBeVisible();
      await expect(page.getByRole("heading", { name: route === "/signin" ? "Sign in" : "Create your account" })).toBeVisible();
      await expectNoAxeViolations(page, route);
    }
  });

  test("keeps signup verification pending as a durable next step", async ({ page }) => {
    await page.route("**/api/partner/auth/signup", async (route) => {
      await route.fulfill({
        status: 201,
        contentType: "application/json",
        body: JSON.stringify({ authenticated: true }),
      });
    });
    await page.goto("/signup");
    await page.locator("#signup-email").fill("avery@example.test");
    await page.locator("#signup-username").fill("avery-sample");
    await page.locator("#signup-password").fill("fictional signup password");
    await page.locator("#signup-confirm-password").fill("fictional signup password");
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("#signup-verification-pending")).toBeVisible();
    await expect(page.locator("#signup-verification-pending")).toHaveCSS("font-size", "16px");
    await expect(page.getByText("New accounts start with zero modules.")).toBeVisible();
    await expect(page.locator("#signup-password")).toHaveValue("");
    await expect(page.locator("#signup-confirm-password")).toHaveValue("");
    const completedButton = page.getByRole("button", { name: "Account created" });
    await expect(completedButton).not.toHaveAttribute("aria-busy", "true");
    await expect(completedButton).not.toContainText("Creating account");
    await expectNoAxeViolations(page, "signup verification pending");
  });

  test("keeps forgot-password disclosure focus, expanded state, and errors accessible", async ({ page }) => {
    await page.goto("/signin");
    const toggle = page.getByRole("button", { name: "Forgot password?" });
    await expect(toggle).toHaveAttribute("aria-expanded", "false");
    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-expanded", "true");
    await expect(page.locator("#forgot-password-panel")).toBeVisible();
    await expect(page.locator("#forgot-email")).toBeFocused();
    await page.getByRole("button", { name: "Close" }).click();
    await expect(toggle).toBeFocused();

    await toggle.click();
    await page.route("**/api/partner/auth/email/link", async (route) => {
      await route.fulfill({
        status: 429,
        contentType: "application/json",
        body: JSON.stringify({ error: { code: "rate_limited", message: "Try again later." } }),
      });
    });
    await page.locator("#forgot-email").fill("avery@example.test");
    await page.getByRole("button", { name: "Email me a reset link" }).click();
    await expect(page.locator("#forgot-error")).toContainText("Try again later.");
    await expectNoAxeViolations(page, "expanded forgot password error");
  });

  test("keeps keyboard order, visible focus, and 44px actions", async ({ page }) => {
    await page.goto(fixturePath("member"), { waitUntil: "commit" });
    await expect(page.locator("[data-design-ready]")).toBeVisible();
    await page.keyboard.press("Tab");
    await expect(page.locator(":focus")).toHaveText("Skip to apps");
    await page.keyboard.press("Tab");
    await expect(page.locator(":focus")).toHaveText("LV Zion");
    const worshipAction = page.getByRole("link", { name: "Open Worship Duty" });
    await page.keyboard.press("Tab");
    await page.keyboard.press("Tab");
    await expect(worshipAction).toBeFocused();
    const outline = await worshipAction.evaluate((element) => getComputedStyle(element).outlineStyle);
    expect(outline).not.toBe("none");
    const actionBox = await worshipAction.boundingBox();
    expect(actionBox?.height ?? 0).toBeGreaterThanOrEqual(44);
    const accountBox = await page.getByRole("link", { name: "Avery Sample" }).boundingBox();
    expect(accountBox?.height ?? 0).toBeGreaterThanOrEqual(44);
  });

  test("respects reduced motion and has no axe violations", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto(fixturePath("member"), { waitUntil: "commit" });
    await expect(page.locator("[data-design-ready]")).toBeVisible();
    const durations = await page.locator("*").evaluateAll((elements) =>
      elements.map((element) => getComputedStyle(element).transitionDuration)
        .filter((value) => value !== "0s")
        .map((value) => value.endsWith("ms") ? Number.parseFloat(value) : Number.parseFloat(value) * 1000),
    );
    expect(durations.every((value) => value <= 0.01)).toBe(true);
    await expectNoAxeViolations(page, "ready member home");
  });

  test("reflows at 200 percent text size", async ({ page }) => {
    await page.goto(fixturePath("member"), { waitUntil: "commit" });
    await expect(page.locator("[data-design-ready]")).toBeVisible();
    await page.evaluate(() => {
      document.documentElement.style.fontSize = "200%";
    });
    await expectNoHorizontalOverflow(page);
    await expect(page.getByRole("heading", { name: "Study Rooms" })).toBeVisible();
  });

  test("reflows at a separate 320 CSS pixel viewport", async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 844 });
    await page.goto(fixturePath("member"));
    await expectNoHorizontalOverflow(page);
    await expect(page.getByRole("heading", { name: "Worship Duty" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Preaching" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Study Rooms" })).toBeVisible();
  });
});
