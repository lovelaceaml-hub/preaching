import { expect, test } from "@playwright/test";

test("enrolls and reuses an administrator passkey", async ({ page, context }, testInfo) => {
  test.skip(testInfo.project.name !== "desktop-chromium", "One shared pilot bootstrap is sufficient.");
  const cdp = await context.newCDPSession(page);
  await cdp.send("WebAuthn.enable");
  await cdp.send("WebAuthn.addVirtualAuthenticator", {
    options: {
      protocol: "ctap2",
      transport: "internal",
      hasResidentKey: true,
      hasUserVerification: true,
      isUserVerified: true,
      automaticPresenceSimulation: true,
    },
  });

  await page.goto("/partner/access");
  await page.getByRole("textbox", { name: "Your name" }).fill("Pilot Administrator");
  await page.getByLabel("Administrator passcode").fill("local-e2e-only-passcode");
  await page.getByRole("button", { name: "Set up administrator" }).click();
  await expect(page.getByRole("heading", { name: "Organization" })).toBeVisible();

  await page.goto("/partner/me");
  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page).toHaveURL(/\/partner\/access$/);
  await page.getByRole("button", { name: "Sign in with a passkey" }).click();
  await expect(page).toHaveURL(/\/partner$/);
  await expect(page.getByText("Pilot Administrator", { exact: true })).toBeVisible();
});
