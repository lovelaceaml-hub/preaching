import { expect, test } from "@playwright/test";

test("the main address opens Partner and sends a signed-out person to access", async ({
  page,
}) => {
  await page.goto("/");

  await expect(page).toHaveURL(/\/partner\/access$/);
  await expect(
    page.getByRole("heading", {
      name: "Plan the week together. Know exactly what happens today.",
    }),
  ).toBeVisible();
  await expect(page.getByText("When can you preach?")).toHaveCount(0);
});

test("the installed app launches Partner", async ({ request }) => {
  const response = await request.get("/manifest.webmanifest");
  expect(response.ok()).toBe(true);

  const manifest = await response.json();
  expect(manifest).toMatchObject({
    id: "/",
    name: "LV Preaching Partner",
    start_url: "/partner",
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
