import { expect, test } from "@playwright/test";

test("uses a PIN first and can add an optional administrator passkey", async ({ page, context }, testInfo) => {
  test.skip(testInfo.project.name !== "desktop-chromium", "One shared pilot bootstrap is sufficient.");
  test.setTimeout(60_000);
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
  await page.getByText("First-time administrator setup").click();
  await page.getByLabel("Your full name").fill("Pilot Administrator");
  await page.getByLabel("Choose username").fill("pilot.admin");
  await page.getByLabel("One-time administrator passcode").fill("local-e2e-only-passcode");
  await page.getByLabel("Choose PIN").fill("640275");
  await page.getByLabel("Confirm PIN").fill("640275");
  await page.getByRole("button", { name: "Set up administrator" }).click();
  await expect(page.getByRole("heading", { name: "Organization" })).toBeVisible();

  await page.goto("/partner/me");
  await page.getByRole("button", { name: "Add Face ID or fingerprint" }).click();
  await expect(
    page.getByText("Face ID/fingerprint was added. Your PIN still works."),
  ).toBeVisible({ timeout: 15_000 });
  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page).toHaveURL(/\/partner\/access$/);
  await page.getByRole("textbox", { name: "Username", exact: true }).fill("pilot.admin");
  await page.getByLabel("Personal PIN").fill("640275");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page).toHaveURL(/\/partner$/, { timeout: 20_000 });
  await expect(page.getByText("Pilot Administrator", { exact: true })).toBeVisible();

  await page.goto("/partner/me");
  await page.getByRole("button", { name: "Sign out" }).click();
  await page.getByRole("button", { name: "Use Face ID or fingerprint" }).click();
  await expect(page).toHaveURL(/\/partner$/, { timeout: 20_000 });
  await expect(page.getByText("Pilot Administrator", { exact: true })).toBeVisible();
});
