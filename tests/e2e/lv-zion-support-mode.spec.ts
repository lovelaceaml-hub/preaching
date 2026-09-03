import { expect, test, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";

async function expectNoAxeViolations(page: Page, surface: string) {
  const results = await new AxeBuilder({ page })
    .exclude("[data-axe-ignore]")
    .analyze();
  expect(results.violations, `${surface} has accessibility violations`).toEqual([]);
}

test.describe("LV Zion support mode", () => {
  test.beforeEach(async ({ context, page }) => {
    await context.addCookies([
      {
        name: "partner_session",
        value: "fictional-session-token",
        domain: "127.0.0.1",
        path: "/",
      },
    ]);

    await page.route("**/api/partner/me", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          user: { displayName: "Elder Admin", username: "elder_admin" },
          scopes: { isAppAdmin: true, ageGroupIds: [], managedGroupIds: [], managedUnitIds: [] },
        }),
      });
    });

    await page.route("**/api/partner/manage", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          viewer: { role: "app_admin", name: "Elder Admin" },
          ageGroups: [],
          groups: [],
          units: [],
        }),
      });
    });

    await page.route("**/api/partner/organization*", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          ageGroups: [
            {
              id: "ag_adults",
              name: "Adults",
              archived: false,
              groups: [],
            },
          ],
        }),
      });
    });
  });

  test("indicates support mode is unavailable when server returns 404", async ({ page }) => {
    await page.route("**/api/partner/admin/support-sessions/**", async (route) => {
      await route.fulfill({
        status: 404,
        contentType: "application/json",
        body: JSON.stringify({ error: { message: "Support sessions disabled." } }),
      });
    });

    await page.route("**/api/partner/admin/accounts/search*", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          accounts: [
            {
              id: "usr_44444444444444444444444444444444",
              displayName: "Jordan Member",
              username: "jordan",
              accountRevision: 1,
            },
          ],
        }),
      });
    });

    await page.goto("/manage?tab=support-mode");
    await expect(page.getByRole("heading", { name: "Support Mode" })).toBeVisible();

    const searchInput = page.getByPlaceholder("Search by display name or email");
    await expect(searchInput).toBeVisible();
    await searchInput.fill("Jordan");
    await page.getByRole("button", { name: "Search" }).click();
    await page.getByRole("button", { name: "Select" }).click();

    const reasonInput = page.getByPlaceholder("Describe what the member needs help understanding");
    await expect(reasonInput).toBeVisible();
    await reasonInput.fill("Helping member access their profile settings");
    await page.getByRole("button", { name: "Start support mode" }).click();
    await expect(page.getByText("Support mode is unavailable. The feature flag is turned off or this account was not found.")).toBeVisible();
  });

  test("starts support mode session and renders persistent banner across navigation", async ({ page }) => {
    let sessionActive = false;

    await page.route("**/api/partner/admin/support-sessions/**", async (route) => {
      const url = new URL(route.request().url());
      if (url.pathname.endsWith("/start")) {
        sessionActive = true;
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({
            session: {
              id: "sup_123",
              actorUserId: "usr_admin_1",
              subjectUserId: "usr_44444444444444444444444444444444",
              reason: "Assisting with calendar access",
              reasonCategory: "account_access",
              scopeKey: "default",
              scope: ["member_home", "worship", "rooms", "module_access"],
              startedAt: new Date().toISOString(),
              expiresAt: new Date(Date.now() + 15 * 60 * 1000).toISOString(),
            },
            subject: {
              accountId: "usr_44444444444444444444444444444444",
              displayName: "Jordan Member",
              memberTitle: "Brother",
            },
          }),
        });
        return;
      }
      if (url.pathname.endsWith("/context")) {
        if (!sessionActive) {
          await route.fulfill({ status: 404, body: "{}" });
          return;
        }
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({
            session: {
              id: "sup_123",
              actorUserId: "usr_admin_1",
              subjectUserId: "usr_44444444444444444444444444444444",
              reason: "Assisting with calendar access",
              reasonCategory: "account_access",
              scopeKey: "default",
              scope: ["member_home", "worship", "rooms", "module_access"],
              startedAt: new Date().toISOString(),
              expiresAt: new Date(Date.now() + 15 * 60 * 1000).toISOString(),
            },
            subject: {
              accountId: "usr_44444444444444444444444444444444",
              displayName: "Jordan Member",
              memberTitle: "Brother",
            },
          }),
        });
        return;
      }
      if (url.pathname.endsWith("/exit")) {
        sessionActive = false;
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({ ok: true }),
        });
        return;
      }
      await route.continue();
    });

    await page.route("**/api/partner/admin/accounts/search*", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          accounts: [
            {
              id: "usr_44444444444444444444444444444444",
              displayName: "Jordan Member",
              username: "jordan",
              accountRevision: 1,
            },
          ],
        }),
      });
    });

    // Start session from management workspace
    await page.goto("/manage?tab=support-mode");
    const searchInput = page.getByPlaceholder("Search by display name or email");
    await expect(searchInput).toBeVisible();
    await searchInput.fill("Jordan");
    await page.getByRole("button", { name: "Search" }).click();
    await page.getByRole("button", { name: "Select" }).click();

    const reasonInput = page.getByPlaceholder("Describe what the member needs help understanding");
    await reasonInput.fill("Assisting with calendar access");
    await page.getByRole("button", { name: "Start support mode" }).click();

    // Verify redirect to home and banner appearance
    await expect(page.getByRole("region", { name: "Support mode active" })).toBeVisible();
    await expect(page.getByRole("main")).toBeVisible();
    await expect(page.getByText("Read-only support mode is active")).toBeVisible();
    await expect(page.getByText("Jordan Member")).toBeVisible();
    await expect(page.getByText("Assisting with calendar access")).toBeVisible();
    await expect(page.getByRole("button", { name: "Exit support mode" })).toBeVisible();

    // Verify accessibility of banner on home
    await expectNoAxeViolations(page, "Member home with support mode active");

    // Click Exit support mode button
    await page.getByRole("button", { name: "Exit support mode" }).click();

    // Banner should be removed
    await expect(page.getByRole("region", { name: "Support mode active" })).not.toBeVisible();
  });

  test("renders read-only state for worship duty without mutating requests", async ({ page }) => {
    let seenCallCount = 0;
    await page.route("**/seen", async (route) => {
      seenCallCount += 1;
      await route.fulfill({ status: 200, body: "{}" });
    });

    await page.route("**/api/partner/admin/support-sessions/context", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          session: {
            id: "sup_123",
            actorUserId: "usr_admin_1",
            subjectUserId: "usr_44444444444444444444444444444444",
            reason: "Read only inspection",
            reasonCategory: "account_access",
            scopeKey: "default",
            scope: ["worship"],
            startedAt: new Date().toISOString(),
            expiresAt: new Date(Date.now() + 15 * 60 * 1000).toISOString(),
          },
          subject: {
            accountId: "usr_44444444444444444444444444444444",
            displayName: "Jordan Member",
          },
        }),
      });
    });

    await page.goto("/worship-preview?role=member");
    await expect(page.getByRole("region", { name: "Support mode active" })).toBeVisible();

    // Verify zero calls to seen endpoint
    expect(seenCallCount).toBe(0);
    await expectNoAxeViolations(page, "Worship duty read only support mode");
  });

  test("renders read-only state for rooms scheduler", async ({ page }) => {
    await page.route("**/api/partner/admin/support-sessions/context", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          session: {
            id: "sup_123",
            actorUserId: "usr_admin_1",
            subjectUserId: "usr_44444444444444444444444444444444",
            reason: "Read only inspection",
            reasonCategory: "account_access",
            scopeKey: "default",
            scope: ["rooms"],
            startedAt: new Date().toISOString(),
            expiresAt: new Date(Date.now() + 15 * 60 * 1000).toISOString(),
          },
          subject: {
            accountId: "usr_44444444444444444444444444444444",
            displayName: "Jordan Member",
          },
        }),
      });
    });

    await page.goto("/rooms-preview");
    await expect(page.getByRole("region", { name: "Support mode active" })).toBeVisible();
    await expect(page.getByRole("main")).toBeVisible();
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await expectNoAxeViolations(page, "Rooms scheduler read only support mode");
  });

  test("renders module access explanation facade view and supports back navigation", async ({ page }) => {
    await page.route("**/api/partner/admin/support-sessions/module-access", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          modules: [
            {
              moduleKey: "worship",
              displayName: "Worship Duty",
              status: "active",
              available: true,
              explanation: "Accessible based on your authorized service placement.",
            },
            {
              moduleKey: "rooms",
              displayName: "Study Rooms",
              status: "active",
              available: true,
              explanation: "Accessible for reservations and calendar view.",
            },
          ],
        }),
      });
    });

    await page.goto("/?view=module-access");
    await expect(page.getByRole("heading", { name: "Module access explanation" })).toBeVisible();
    await expect(page.getByText("Worship Duty")).toBeVisible();
    await expect(page.getByText("Study Rooms")).toBeVisible();
    await expect(page.getByText("Accessible based on your authorized service placement.")).toBeVisible();

    await expectNoAxeViolations(page, "Module access explanation view");

    // Click back link
    await page.getByRole("link", { name: "Back" }).click();
    await expect(page).toHaveURL("/");
  });

  test("renders member activity facade view and supports back navigation", async ({ page }) => {
    await page.route("**/api/partner/admin/support-sessions/activity", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          activity: [
            {
              id: "act_100",
              actorDisplayName: "Pastor Support",
              reasonCategory: "account_access",
              reason: "Verifying schedule updates",
              startedAt: new Date(Date.now() - 7200000).toISOString(),
              expiresAt: new Date(Date.now() - 6300000).toISOString(),
              endedAt: new Date(Date.now() - 6300000).toISOString(),
              endedReason: "completed",
            },
          ],
        }),
      });
    });

    await page.goto("/me?view=activity");
    await expect(page.getByRole("heading", { name: "Support activity" })).toBeVisible();
    await expect(page.getByText("Pastor Support")).toBeVisible();
    await expect(page.getByText("Verifying schedule updates")).toBeVisible();

    await expectNoAxeViolations(page, "Member activity facade view");

    // Click back link
    await page.getByRole("link", { name: "Back" }).click();
    await expect(page).toHaveURL("/me");
  });

  test("preserves support views across page refresh and bookmarking", async ({ page }) => {
    await page.route("**/api/partner/admin/support-sessions/context", async (route) => {
      await route.fulfill({ status: 404, contentType: "application/json", body: "{}" });
    });

    await page.route("**/api/partner/admin/support-sessions/module-access", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          modules: [
            {
              moduleKey: "worship",
              displayName: "Worship Duty",
              status: "active",
              available: true,
              explanation: "Accessible based on your service placement.",
            },
          ],
        }),
      });
    });

    await page.goto("/?view=module-access");
    await expect(page.getByRole("heading", { name: "Module access explanation" })).toBeVisible();
    await expect(page.getByText("Worship Duty")).toBeVisible();

    // Reload page
    await page.reload();
    await expect(page.getByRole("heading", { name: "Module access explanation" })).toBeVisible();
    await expect(page.getByText("Worship Duty")).toBeVisible();
  });

  test("maintains responsive layout on narrow 320px viewport and reduced motion", async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 600 });
    await page.emulateMedia({ reducedMotion: "reduce" });

    await page.route("**/api/partner/admin/support-sessions/context", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          session: {
            id: "sup_123",
            actorUserId: "usr_admin_1",
            subjectUserId: "usr_44444444444444444444444444444444",
            reason: "Responsive test",
            reasonCategory: "account_access",
            scopeKey: "default",
            scope: ["member_home"],
            startedAt: new Date().toISOString(),
            expiresAt: new Date(Date.now() + 15 * 60 * 1000).toISOString(),
          },
          subject: {
            accountId: "usr_44444444444444444444444444444444",
            displayName: "Jordan Member",
          },
        }),
      });
    });

    await page.goto("/?supportMode=true");
    await expect(page.getByRole("region", { name: "Support mode active" })).toBeVisible();
    await expect(page.getByRole("main")).toBeVisible();

    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow).toBeLessThanOrEqual(1);

    await expectNoAxeViolations(page, "Support mode active on 320px narrow viewport");
  });
});
