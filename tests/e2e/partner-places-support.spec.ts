import { expect, test, type Route } from "@playwright/test";

async function json(route: Route, value: unknown, status = 200) {
  await route.fulfill({
    status,
    contentType: "application/json",
    body: JSON.stringify(value),
  });
}

test("organizes Places by favorites, browse, requests, and leader review", async ({ page }) => {
  await page.route("**/api/directory", (route) => json(route, {
    clusters: [
      {
        id: 1,
        name: "Downtown",
        region: "West",
        locations: [{
          id: 11,
          name: "Favorite Market",
          address: "100 Test Street",
          active: true,
          traffic: 2,
        }],
      },
      {
        id: 2,
        name: "Summerlin",
        region: "North",
        locations: [{
          id: 12,
          name: "Second Market",
          address: "200 Test Street",
          active: true,
          traffic: 3,
        }],
      },
    ],
  }));
  await page.route("**/api/partner/**", async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === "/api/partner/me") {
      return json(route, {
        user: {
          id: "usr_11111111111111111111111111111111",
          displayName: "Pilot Leader",
          username: "pilot.leader",
        },
        memberships: [{
          role: "group_leader",
          ageGroupId: "age_11111111111111111111111111111111",
          groupId: "grp_11111111111111111111111111111111",
        }],
        scopes: {
          isAppAdmin: false,
          managedGroupIds: ["grp_11111111111111111111111111111111"],
          managedUnitIds: [],
        },
      });
    }
    if (url.pathname === "/api/partner/locations/preferences") {
      return json(route, {
        favoriteLocationIds: [11],
        favoriteRegions: ["West"],
        requests: [],
      });
    }
    if (url.pathname === "/api/partner/locations/requests") {
      return json(route, {
        requests: [{
          id: "lrq_11111111111111111111111111111111",
          requesterName: "Jordan M.",
          requestedLocationId: null,
          requestedLocationLabel: "New Market",
          requestedAddress: "300 Test Street",
          reason: "Useful evening traffic.",
          status: "pending",
        }],
      });
    }
    return json(route, {});
  });

  await page.goto("/partner/places");
  const navigation = page.getByRole("navigation", { name: "Places sections" });
  await expect(navigation.getByRole("button")).toHaveText([
    "Favorites",
    "Browse",
    "My requests",
    "Review",
  ]);
  await expect(page.getByRole("heading", { name: "Favorite regions" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Favorite Market" })).toBeVisible();

  await navigation.getByRole("button", { name: "Browse" }).click();
  await page.getByLabel("Filter by region").selectOption("North");
  await expect(page.getByRole("button", { name: /Summerlin/ })).toHaveAttribute("aria-expanded", "false");
  await page.getByPlaceholder("Name, address, or cluster").fill("Second");
  await expect(page.getByRole("heading", { name: "Second Market" })).toBeVisible();

  await navigation.getByRole("button", { name: "My requests" }).click();
  await expect(page.getByRole("heading", { name: "Request a new place" })).toBeVisible();
  await navigation.getByRole("button", { name: "Review" }).click();
  await expect(page.getByRole("heading", { name: "Leader review queue" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "New Market" })).toBeVisible();
});

test("lets a signed-out person message support once with visible progress", async ({ page }) => {
  let supportCalls = 0;
  let idempotencyKey = "";
  await page.route("**/api/partner/me", (route) => json(route, {
    error: { code: "unauthenticated", message: "Sign in to continue." },
  }, 401));
  await page.route("**/api/partner/support", async (route) => {
    supportCalls += 1;
    idempotencyKey = route.request().headers()["idempotency-key"] ?? "";
    await new Promise((resolve) => setTimeout(resolve, 350));
    await json(route, { id: "sup_11111111111111111111111111111111", status: "new" }, 201);
  });

  await page.goto("/partner/access");
  await page.getByRole("button", { name: "Message support" }).click();
  const dialog = page.getByRole("dialog", { name: "Message support" });
  await dialog.getByLabel("Type").selectOption("error");
  await dialog.getByLabel("Message").fill("The schedule did not open.");
  const send = dialog.getByRole("button", { name: "Send message" });
  await send.click();
  await expect(dialog.getByRole("button", { name: "Sending message…" })).toBeDisabled();
  await expect(dialog).toContainText("Your message was sent.");
  expect(supportCalls).toBe(1);
  expect(idempotencyKey.length).toBeGreaterThan(10);
});
