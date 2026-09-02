import { expect, test } from "@playwright/test";

const transferRoutes = [
  "/api/partner/admin/accounts/transfer/preview",
  "/api/partner/admin/accounts/transfer/apply",
  "/api/partner/admin/accounts/transfer/reversal/preview",
  "/api/partner/admin/accounts/transfer/reversal/apply",
] as const;

test.describe("LV Zion account transfer API boundary", () => {
  test("keeps every transfer endpoint hard 404 while the feature flag is off", async ({ request }) => {
    for (const route of transferRoutes) {
      const response = await request.post(route, {
        data: { sourceUserId: "not-an-account", destinationUserId: "not-an-account", reason: "x" },
        headers: { Origin: "https://cross-site.invalid" },
      });
      expect(response.status(), route).toBe(404);
      expect(await response.text(), route).not.toContain("admin_required");
    }
  });

  test("does not expose a transfer user interface", async ({ page }) => {
    await page.goto("/");
    await expect(page.locator("body")).not.toContainText(/account transfer/i);
  });
});
