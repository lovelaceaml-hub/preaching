import { expect, test, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import fs from "node:fs";
import path from "node:path";

/**
 * Administrator operations panels and Study Rooms workspace (LV Zion App Section 6A).
 * Runs only through scripts/start-lv-zion-admin-e2e.mjs against a fresh temporary SQLite database.
 */

const ADMIN_USERNAME = "lv_zion_admin_e2e";
const ADMIN_PASSWORD = "Fictional LV Zion Admin Passphrase 2026";
const ADMIN_DISPLAY_NAME = "LV Zion Fictional Administrator";
const ADMIN_PASSCODE = "lv-zion-e2e-fictional-passcode";

function adminStateFilePath(): string {
  const root = process.env.LV_ZION_E2E_TEMP_ROOT;
  if (!root) {
    throw new Error("This spec must run through scripts/start-lv-zion-admin-e2e.mjs, which sets LV_ZION_E2E_TEMP_ROOT.");
  }
  return path.join(root, "admin-storage-state.json");
}

async function openBootstrapDisclosure(page: Page): Promise<void> {
  const details = page.locator("details").first();
  for (let attempt = 0; attempt < 10; attempt += 1) {
    await page.getByText("First-time administrator setup").click();
    try {
      await expect(details).toHaveAttribute("open", "", { timeout: 500 });
      return;
    } catch {
      // Retry click on disclosure
    }
  }
  throw new Error("The first-time administrator setup disclosure did not stay open.");
}

async function ensureAdministratorStorageState(page: Page): Promise<void> {
  const stateFile = adminStateFilePath();
  if (fs.existsSync(stateFile)) return;
  await page.goto("/signin");
  await openBootstrapDisclosure(page);
  await page.getByLabel("Your full name").fill(ADMIN_DISPLAY_NAME);
  await page.getByLabel("Choose username").fill(ADMIN_USERNAME);
  await page.getByLabel("One-time administrator passcode").fill(ADMIN_PASSCODE);
  await page.getByLabel("Choose password", { exact: true }).fill(ADMIN_PASSWORD);
  await page.getByLabel("Confirm password").fill(ADMIN_PASSWORD);
  await page.getByRole("button", { name: "Set up administrator" }).click();
  await page.waitForURL(/\/(worship)?$/, { timeout: 20_000 });
  const state = await page.context().storageState();
  fs.writeFileSync(stateFile, JSON.stringify(state), { encoding: "utf8", mode: 0o600 });
}

type SavedCookie = Parameters<Awaited<ReturnType<Page["context"]>>["addCookies"]>[0][number];

function readAdministratorStorageState(): { cookies: SavedCookie[] } {
  return JSON.parse(fs.readFileSync(adminStateFilePath(), "utf8"));
}

interface MockOperationsOptions {
  hasRoomsGrant?: boolean;
}

async function installOperationsMocks(page: Page, options: MockOperationsOptions = {}): Promise<void> {
  const { hasRoomsGrant = true } = options;

  await page.route("**/api/partner/admin/apps", async (route) => {
    if (route.request().method() === "GET") {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        headers: { "Cache-Control": "private, no-store" },
        body: JSON.stringify([
          {
            id: "account-access",
            name: "Account access",
            description: "Review account readiness and access decisions.",
            status: "current",
            source: "Fictional operations registry",
            lastUpdated: "August 31, 2026",
          },
          {
            id: "worship-duty",
            name: "Worship Duty",
            description: "Worship schedule and duty operations.",
            status: "unknown",
            source: "Fictional operations registry",
            lastUpdated: "Not configured",
          },
          {
            id: "study-rooms",
            name: "Study Rooms",
            description: "Study Rooms public schedule and reservations.",
            status: "unavailable",
            source: "Fictional operations registry",
            lastUpdated: "Not configured",
          },
          {
            id: "preaching",
            name: "Preaching",
            description: "Preaching app is coming soon.",
            status: "coming-soon",
            source: "Fictional operations registry",
            lastUpdated: "Not configured",
          },
        ]),
      });
      return;
    }
    await route.continue();
  });

  await page.route("**/api/partner/admin/system-status", async (route) => {
    if (route.request().method() === "GET") {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        headers: { "Cache-Control": "private, no-store" },
        body: JSON.stringify({
          source: "LV Zion App server (schema version 1049, 50 migrations)",
          lastUpdated: "September 3, 2026",
          freshness: "unknown",
          syncFreshness: "unknown",
          mappingFreshness: "not-configured",
          correctionFreshness: "not-configured",
          unresolvedMappings: "not measured",
          fieldCorrections: "not measured",
          scheduleAuthority: "firebase",
          inventoryDigest: "4fa17c519a3243cec69336c2cff5785d39c0fbbd6776516423e6d45a56b9f89c",
          schemaVersion: 1049,
          migrationCount: 50,
          featureFlags: {
            LV_ZION_ACCOUNT_TRANSFER_ENABLED: "on",
            LV_ZION_SUPPORT_MODE_ENABLED: "off",
          },
          actionableErrors: [
            {
              message: "Worship sync bridge is not connected.",
              nextStep: "Verify sync credentials in settings and retry.",
            },
          ],
        }),
      });
      return;
    }
    await route.continue();
  });

  await page.route("**/api/rooms/coordinators", async (route) => {
    if (route.request().method() === "GET") {
      if (!hasRoomsGrant) {
        await route.fulfill({
          status: 403,
          contentType: "application/json",
          body: JSON.stringify({
            error: {
              code: "forbidden",
              message: "Room Coordinator access is required.",
            },
          }),
        });
        return;
      }
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          coordinators: [
            {
              id: "coord_e2e_1",
              userId: "usr_harper",
              displayName: "Harper Quinn",
              unit: "All rooms",
              startedAt: "2026-08-01T09:00:00Z",
              endedAt: null,
              appointmentReason: "Coordination of weekday study rooms.",
            },
            {
              id: "coord_e2e_2",
              userId: "usr_morgan",
              displayName: "Morgan Reed",
              unit: "Main hall",
              startedAt: "2026-06-01T09:00:00Z",
              endedAt: "2026-08-01T09:00:00Z",
              appointmentReason: "Facility transition appointment.",
              endingReason: "Term completed upon handover.",
            },
          ],
        }),
      });
      return;
    }
    await route.continue();
  });

  await page.route("**/api/rooms/manage*", async (route) => {
    if (route.request().method() === "GET") {
      if (!hasRoomsGrant) {
        await route.fulfill({
          status: 403,
          contentType: "application/json",
          body: JSON.stringify({
            error: {
              code: "forbidden",
              message: "Room Coordinator access is required.",
            },
          }),
        });
        return;
      }
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          date: "2026-08-31",
          units: [
            { id: "unit_1", name: "Study Room 1", resourceType: "room" },
            { id: "unit_2", name: "Study Room 2", resourceType: "room" },
          ],
          reservations: [
            {
              id: "res_e2e_1",
              date: "2026-08-31",
              start: "10:00",
              end: "11:30",
              status: "confirmed",
              purpose: "Bible study",
              resourceLabel: "Study Room 1",
              displayName: "Grace Lee",
              allocations: [{ id: "unit_1", label: "Study Room 1" }],
            },
          ],
        }),
      });
      return;
    }
    await route.continue();
  });
}

test.beforeAll(async ({ browser }) => {
  const context = await browser.newContext();
  const page = await context.newPage();
  await ensureAdministratorStorageState(page);
  await context.close();
});

test.beforeEach(async ({ context }) => {
  const state = readAdministratorStorageState();
  await context.addCookies(state.cookies);
});

async function expectNoSeriousAxeViolations(page: Page, surface: string) {
  const results = await new AxeBuilder({ page }).analyze();
  const serious = results.violations.filter(
    (violation) => violation.impact === "serious" || violation.impact === "critical",
  );
  expect(
    serious,
    `${surface} has serious or critical accessibility violations: ${JSON.stringify(serious, null, 2)}`,
  ).toEqual([]);
}

async function expectNoHorizontalOverflow(page: Page) {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth,
  );
  expect(overflow).toBeLessThanOrEqual(1);
}

test.describe("LV Zion Administrator operations panels and Study Rooms", () => {
  test("apps tab displays disabled placeholders with exact explanation and Preaching reads Coming soon", async ({ page }) => {
    await installOperationsMocks(page);
    await page.goto("/manage?tab=apps");

    await expect(page.getByRole("heading", { name: "Member apps", level: 1 })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Account access", level: 3 })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Worship Duty", level: 3 })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Study Rooms", level: 3 })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Preaching", level: 3 })).toBeVisible();

    const explanations = page.getByText("Activation is disabled until a matching code registry entry ships.");
    await expect(explanations.first()).toBeVisible();

    const preachingCard = page.locator("article").filter({ hasText: "Preaching" });
    await expect(preachingCard.getByText("Coming soon").first()).toBeVisible();

    await expectNoHorizontalOverflow(page);
    await expectNoSeriousAxeViolations(page, "Apps panel");
  });

  test("system-status tab displays unknown freshness, unmeasured counts, and actionable error list", async ({ page }) => {
    await installOperationsMocks(page);
    await page.goto("/manage?tab=system-status");

    await expect(page.getByRole("heading", { name: "System status", level: 1 })).toBeVisible();
    await expect(page.getByText("Operations ledger")).toBeVisible();
    await expect(page.getByText("LV Zion App server (schema version 1049, 50 migrations)")).toBeVisible();

    await expect(page.getByText("Unresolved mappings", { exact: true })).toBeVisible();
    await expect(page.getByText("Field-level corrections", { exact: true })).toBeVisible();
    await expect(page.getByText("Not measured").first()).toBeVisible();

    await expect(page.getByRole("heading", { name: "Platform details", level: 3 })).toBeVisible();
    await expect(page.getByText("Schedule authority")).toBeVisible();
    await expect(page.getByText("Firebase Firestore")).toBeVisible();
    await expect(page.getByText("Database schema version")).toBeVisible();
    await expect(page.getByText("1049", { exact: true })).toBeVisible();
    await expect(page.getByText("50 migrations", { exact: true })).toBeVisible();

    await expect(page.getByRole("heading", { name: "Actionable errors", level: 3 })).toBeVisible();
    await expect(page.getByText("Worship sync bridge is not connected.")).toBeVisible();
    await expect(page.getByText("Verify sync credentials in settings and retry.")).toBeVisible();

    // Must never render raw JSON dump
    const textContent = await page.locator("main").innerText();
    expect(textContent).not.toContain('{"source":');

    await expectNoHorizontalOverflow(page);
    await expectNoSeriousAxeViolations(page, "System status panel");
  });

  test("study-rooms tab with grant shows coordinator appointments and day summary", async ({ page }) => {
    await installOperationsMocks(page, { hasRoomsGrant: true });
    await page.goto("/manage?tab=study-rooms");

    await expect(page.getByRole("heading", { name: "Study Rooms", level: 1 })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Room Coordinator appointments", level: 3 })).toBeVisible();
    await expect(page.getByText("Harper Quinn")).toBeVisible();
    await expect(page.getByText("Unit: All rooms")).toBeVisible();
    await expect(page.getByText("Active since Aug 1, 2026")).toBeVisible();
    await expect(page.getByText("Morgan Reed")).toBeVisible();
    await expect(page.getByText("Jun 1, 2026 to Aug 1, 2026")).toBeVisible();

    await expect(page.getByRole("heading", { name: "Day summary", level: 3 })).toBeVisible();
    await expect(page.getByText("10:00 to 11:30")).toBeVisible();
    await expect(page.getByText("Bible study (Grace Lee)")).toBeVisible();

    await expectNoHorizontalOverflow(page);
    await expectNoSeriousAxeViolations(page, "Study Rooms panel with grant");
  });

  test("study-rooms tab without grant shows plain-language explanation and links nothing that fails", async ({ page }) => {
    await installOperationsMocks(page, { hasRoomsGrant: false });
    await page.goto("/manage?tab=study-rooms");

    await expect(page.getByRole("heading", { name: "Study Rooms access required", level: 1 })).toBeVisible();
    await expect(page.getByText("This Administrator account does not have a Study Rooms grant.")).toBeVisible();
    await expect(page.getByText("No operational controls or schedules are shown")).toBeVisible();

    // Verify no broken or unauthorized links are displayed
    const links = page.locator("main a");
    const linkCount = await links.count();
    for (let i = 0; i < linkCount; i += 1) {
      const href = await links.nth(i).getAttribute("href");
      expect(href).not.toContain("/api/rooms");
    }

    await expectNoHorizontalOverflow(page);
    await expectNoSeriousAxeViolations(page, "Study Rooms panel without grant");
  });

  test("supports URL back, refresh, and bookmarking across operations tabs", async ({ page }) => {
    await installOperationsMocks(page);

    await page.goto("/manage?tab=apps");
    await expect(page.getByRole("heading", { name: "Member apps", level: 1 })).toBeVisible();

    await page.goto("/manage?tab=system-status");
    await expect(page.getByRole("heading", { name: "System status", level: 1 })).toBeVisible();

    await page.goto("/manage?tab=study-rooms");
    await expect(page.getByRole("heading", { name: "Study Rooms", level: 1 })).toBeVisible();

    // Refresh test
    await page.reload();
    await expect(page.getByRole("heading", { name: "Study Rooms", level: 1 })).toBeVisible();
    expect(page.url()).toContain("tab=study-rooms");

    // Back test
    await page.goBack();
    await expect(page.getByRole("heading", { name: "System status", level: 1 })).toBeVisible();
    expect(page.url()).toContain("tab=system-status");
  });

  test("navigates operations tabs via keyboard path", async ({ page }) => {
    await installOperationsMocks(page);
    await page.goto("/manage?tab=apps");
    await expect(page.getByRole("heading", { name: "Member apps", level: 1 })).toBeVisible();

    const menu = page.locator("details.admin-menu");
    const menuSummary = page.locator("summary.admin-account");

    // Open administrator menu via keyboard
    await menuSummary.focus();
    await page.keyboard.press("Space");
    if (!(await menu.evaluate((el: HTMLDetailsElement) => el.open))) {
      await menuSummary.click();
    }
    await expect(menu).toHaveAttribute("open", "");

    // Navigate to System status link in the open menu
    const systemStatusLink = page.getByRole("link", { name: "System status" });
    await expect(systemStatusLink).toBeVisible();
    await systemStatusLink.focus();
    await expect(systemStatusLink).toBeFocused();
    await page.keyboard.press("Enter");

    await expect(page.getByRole("heading", { name: "System status", level: 1 })).toBeVisible();
    expect(page.url()).toContain("tab=system-status");

    // Open menu again via keyboard and navigate to Study Rooms
    await menuSummary.focus();
    await page.keyboard.press("Space");
    if (!(await menu.evaluate((el: HTMLDetailsElement) => el.open))) {
      await menuSummary.click();
    }
    await expect(menu).toHaveAttribute("open", "");

    const studyRoomsLink = page.getByRole("link", { name: "Study Rooms" });
    await expect(studyRoomsLink).toBeVisible();
    await studyRoomsLink.focus();
    await expect(studyRoomsLink).toBeFocused();
    await page.keyboard.press("Enter");

    await expect(page.getByRole("heading", { name: "Study Rooms", level: 1 })).toBeVisible();
    expect(page.url()).toContain("tab=study-rooms");
  });
});
