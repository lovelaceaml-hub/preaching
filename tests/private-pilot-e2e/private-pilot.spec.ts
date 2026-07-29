import { expect, test, type Page } from "@playwright/test";

async function expectAnthonyAdministrator(page: Page) {
  const response = await page.request.get("/api/partner/me");
  expect(response.ok()).toBe(true);
  const identity = await response.json();
  expect(identity).toMatchObject({
    user: { displayName: "Anthony" },
    globalRoles: [{ role: "app_admin" }],
    scopes: {
      companionEnabled: true,
      isAppAdmin: true,
      privatePilotAutoAdmin: true,
    },
  });
}

async function expectFictionalPilotData(page: Page) {
  const organizationResponse = await page.request.get("/api/partner/organization");
  expect(organizationResponse.ok()).toBe(true);
  const organization = await organizationResponse.json();
  const ageGroup = organization.ageGroups.find(
    (candidate: { name: string }) => candidate.name === "Male Young Adults",
  );
  expect(ageGroup.groups.map((group: { name: string }) => group.name)).toEqual(
    expect.arrayContaining(["Silver Harbor", "Copper Meadow", "Quiet Summit"]),
  );

  const memberResponse = await page.request.get(
    `/api/partner/members?ageGroupId=${encodeURIComponent(ageGroup.id)}`,
  );
  expect(memberResponse.ok()).toBe(true);
  const memberData = await memberResponse.json();
  expect(memberData.members).toHaveLength(13);

  const currentWeekStart = new Date();
  const losAngelesDate = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Los_Angeles",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(currentWeekStart);
  const monday = new Date(`${losAngelesDate}T12:00:00Z`);
  const weekday = monday.getUTCDay() || 7;
  monday.setUTCDate(monday.getUTCDate() - (weekday - 1));
  const sundayAfterNext = new Date(monday);
  sundayAfterNext.setUTCDate(sundayAfterNext.getUTCDate() + 13);
  const calendarResponse = await page.request.get(
    `/api/partner/calendar?ageGroupId=${encodeURIComponent(ageGroup.id)}` +
      `&from=${monday.toISOString().slice(0, 10)}` +
      `&to=${sundayAfterNext.toISOString().slice(0, 10)}`,
  );
  expect(calendarResponse.ok()).toBe(true);
  const calendar = await calendarResponse.json();
  expect(calendar.assignments).toHaveLength(10);
  expect(calendar.assignments.every(
    (assignment: { members: unknown[] }) => assignment.members.length === 2,
  )).toBe(true);
}

test("opens the private pilot as Anthony administrator without sign-in", async ({ page }) => {
  await page.goto("/partner/access");
  await expect(page).toHaveURL(/\/partner$/);
  await expect(page.getByRole("link", { name: "Sign in" })).toHaveCount(0);
  await expect(page.locator("[data-performance-primary-data-ready]")).toBeVisible();
  await expectAnthonyAdministrator(page);
  await expectFictionalPilotData(page);
  await expect(page.getByRole("link", { name: "Organization settings" })).toBeVisible();
  await page.goto("/partner/manage");
  await expect(page.getByText("Silver Harbor", { exact: true })).toBeVisible();
  await expect(page.getByText("Copper Meadow", { exact: true })).toBeVisible();
  await expect(page.getByText("Quiet Summit", { exact: true })).toBeVisible();
  await page.goto("/partner/contacts");
  await expect(page.getByRole("heading", { name: "Contacts", exact: true })).toBeVisible();
});

test("re-enters automatically and rejects a sign-in return loop", async ({ page, request }) => {
  await page.goto("/partner/access?returnTo=/partner/access");
  await expect(page).toHaveURL(/\/partner$/);
  await request.post("/api/partner/auth/logout");
  await page.goto("/partner/access");
  await expect(page).toHaveURL(/\/partner$/);
  await expectAnthonyAdministrator(page);
});
