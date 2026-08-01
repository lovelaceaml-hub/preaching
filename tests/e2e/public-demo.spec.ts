import { expect, test } from "@playwright/test";

test("temporary public release home opens live schedules and a mock Preaching demo without a sign-in", async ({ page, request }) => {
  await page.goto("/");

  await expect(page.getByText("Temporary public access", { exact: true })).toBeVisible();
  await expect(page.getByRole("link", { name: "Sign in" })).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Worship Duty" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Preaching" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Study Rooms" })).toBeVisible();

  await expect(page.getByRole("link", { name: /Open live schedule/ }).first()).toHaveAttribute("href", "/demo/worship");
  await expect(page.getByRole("link", { name: /Open demo/ })).toHaveAttribute("href", "/demo/preaching");
  await expect(page.getByRole("link", { name: /Open live schedule/ }).last()).toHaveAttribute("href", "/demo/rooms");

  for (const [path, destination] of [
    ["/partner/access", "/demo/preaching"],
    ["/worship", "/demo/worship"],
    ["/rooms", "/demo/rooms"],
  ]) {
    const response = await request.get(path, { maxRedirects: 0 });
    expect(response.status()).toBe(307);
    expect(response.headers().location).toBe(destination);
  }

  const legacyScreen = await request.get("/prime-time", { maxRedirects: 0 });
  expect(legacyScreen.status()).toBe(307);
  expect(legacyScreen.headers().location).toBe("/");

  for (const path of ["/api/rooms/tv", "/api/signups", "/api/directory"]) {
    const response = await request.get(path);
    expect(response.status()).toBe(404);
  }

  const privateApi = await request.get("/api/partner/me");
  expect(privateApi.status()).toBe(401);
});

test("the live schedules share the app switcher and Preaching is clearly unreleased", async ({ page, request }) => {
  await page.goto("/demo/worship");
  const appSwitcher = page.getByRole("navigation", { name: "LV Zion apps" });
  await expect(appSwitcher).toBeVisible();
  await expect(appSwitcher).toHaveText("🏠🙏🎤📚");
  await expect(page.getByRole("link", { name: "LV Zion home", exact: true })).toHaveAttribute("href", "/");
  await expect(page.getByRole("link", { name: "Preaching" })).toHaveAttribute("href", "/demo/preaching");
  await expect(page.getByRole("link", { name: "Study Rooms" })).toHaveAttribute("href", "/demo/rooms");
  await expect(page.getByRole("heading", { name: "Live Worship Duty schedule" })).toBeVisible();
  await expect(page.getByText("Live Firebase schedule", { exact: true })).toBeVisible();
  await expect(page.getByText("The Worship Duty schedule is temporarily unavailable.")).toHaveCount(0);
  await expect(page.locator("iframe")).toHaveCount(0);
  await page.getByRole("link", { name: "Preaching" }).click();
  await expect(page).toHaveURL(/\/demo\/preaching$/);

  const preachingDemo = await request.get("/demo/preaching");
  expect(preachingDemo.ok()).toBe(true);
  expect(await preachingDemo.text()).toContain("Not released yet — public demo view");

  await page.goto("/demo/rooms");
  await expect(page.getByRole("heading", { name: "Live Study Rooms schedule" })).toBeVisible();
  await expect(page.getByText("Live Firebase schedule", { exact: true })).toBeVisible();
  await expect(page.getByText("The Study Rooms schedule is temporarily unavailable.")).toHaveCount(0);
  await expect(page.locator("iframe")).toHaveCount(0);
});
