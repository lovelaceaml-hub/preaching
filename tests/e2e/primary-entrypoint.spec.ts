import { expect, test } from "@playwright/test";

test("the main address offers both LV Zion modules and sends a signed-out person to access", async ({
  page,
}) => {
  await page.goto("/");

  await expect(page).toHaveURL(/\/$/);
  await expect(
    page.getByRole("heading", {
      name: "Your service and ministry work, in one place.",
    }),
  ).toBeVisible();
  await expect(page.getByRole("heading", { name: "Worship Duty" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Preaching" })).toBeVisible();
  await expect(page.getByText("When can you preach?")).toHaveCount(0);

  // Signed out, the Worship card is a sign-in link rather than a way in.
  await page.getByRole("link", { name: "Sign in to open" }).click();
  await expect(page).toHaveURL(/\/partner\/access\?returnTo=\/worship$/);
  await expect(
    page.getByRole("heading", {
      name: "One sign-in for Worship Duty and Preaching.",
    }),
  ).toBeVisible();
});

test("the installed app launches the shared LV Zion home", async ({ request }) => {
  const response = await request.get("/manifest.webmanifest");
  expect(response.ok()).toBe(true);

  // The installed PWA must land on the two-module home, not inside one module,
  // so an installed Preaching user is not dropped into Worship and vice versa.
  const manifest = await response.json();
  expect(manifest).toMatchObject({
    id: "/",
    name: "LV Zion",
    start_url: "/",
  });
});

test("the legacy Prime Time workflow remains available at its explicit address", async ({
  page,
}) => {
  await page.goto("/prime-time");

  await expect(page).toHaveURL(/\/prime-time$/);
  await expect(page.getByText("When can you preach?")).toBeVisible();
  await expect(page.getByRole("link", { name: "Home" }).first()).toHaveAttribute(
    "href",
    "/prime-time",
  );
});
