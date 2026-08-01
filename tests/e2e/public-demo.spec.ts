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

test("the live schedules keep their established Vercel interfaces and Preaching is clearly unreleased", async ({ page, request }) => {
  await page.goto("/demo/worship");
  const appSwitcher = page.getByRole("navigation", { name: "LV Zion apps" });
  await expect(appSwitcher).toBeVisible();
  await expect(appSwitcher.locator("svg.lucide-house")).toHaveCount(1);
  await expect(appSwitcher.locator("svg.lucide-calendar-days")).toHaveCount(1);
  await expect(appSwitcher.locator("svg.lucide-map-pinned")).toHaveCount(1);
  await expect(appSwitcher.locator("svg.lucide-door-open")).toHaveCount(1);
  await expect(page.getByRole("link", { name: "LV Zion home", exact: true })).toHaveAttribute("href", "/");
  await expect(page.getByRole("link", { name: "Preaching" })).toHaveAttribute("href", "/demo/preaching");
  await expect(page.getByRole("link", { name: "Study Rooms" })).toHaveAttribute("href", "/demo/rooms");
  const switcherBox = await appSwitcher.boundingBox();
  const worshipCanvasBox = await page.locator('[data-public-schedule="true"]').boundingBox();
  expect(switcherBox).not.toBeNull();
  expect(worshipCanvasBox).not.toBeNull();
  // The switcher’s one-pixel bottom border belongs to the navigation, while the
  // fixed schedule begins immediately beneath its 48px content row.
  expect(worshipCanvasBox!.y).toBeGreaterThanOrEqual(switcherBox!.y + switcherBox!.height - 1);
  await expect(page.getByRole("heading", { name: "Service Timeline" })).toBeVisible();
  await expect(page.getByText("Live schedule", { exact: true })).toBeVisible();
  await expect(page.getByText("Live Firebase schedule · read-only", { exact: true })).toHaveCount(1);
  await expect(page.getByText("Fictional names and schedules", { exact: true })).toHaveCount(0);
  await expect(page.locator("iframe")).toHaveCount(0);
  await page.getByRole("link", { name: "Preaching" }).click();
  await expect(page).toHaveURL(/\/demo\/preaching$/);

  const preachingDemo = await request.get("/demo/preaching");
  expect(preachingDemo.ok()).toBe(true);
  expect(await preachingDemo.text()).toContain("Not released yet — public demo view");

  await page.goto("/demo/rooms");
  await expect(page.getByTestId("rooms-availability-heading")).toBeVisible();
  await expect(page.getByText("Live Firebase schedule · read-only", { exact: true })).toHaveCount(1);
  await expect(page.getByText("Reservations stay unavailable in this public view.", { exact: false })).toBeVisible();
  await expect(page.getByRole("button", { name: "My reservations" })).toHaveCount(0);
  await expect(page.locator("iframe")).toHaveCount(0);
});
