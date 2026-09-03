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

async function expectFictionalPilotData(page: Page, expectSeededOverdueFollowUp: boolean) {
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
  expect(calendar.assignments).toHaveLength(11);
  expect(calendar.assignments.every(
    (assignment: { members: unknown[] }) => assignment.members.length === 2,
  )).toBe(true);

  const contactsResponse = await page.request.get("/api/partner/contacts?view=all");
  expect(contactsResponse.ok()).toBe(true);
  const contacts = await contactsResponse.json();
  expect(contacts.contacts.map((contact: { name: string }) => contact.name)).toEqual(
    expect.arrayContaining(["Jordan Sample", "Casey Sample"]),
  );

  const dashboardResponse = await page.request.get("/api/partner/ministry/dashboard");
  expect(dashboardResponse.ok()).toBe(true);
  const dashboard = await dashboardResponse.json();
  if (expectSeededOverdueFollowUp) {
    expect(dashboard.overdueFollowUps).toEqual(
      expect.arrayContaining([expect.objectContaining({ name: "Jordan Sample" })]),
    );
  }
  expect(dashboard.upcomingStudies).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ contactName: "Casey Sample" }),
    ]),
  );
}

test("opens the private pilot as Anthony administrator without sign-in", async (
  { page },
  testInfo,
) => {
  await page.goto("/partner/access");
  await expect(page).toHaveURL(/\/partner$/);
  await expect(page.getByRole("link", { name: "Sign in" })).toHaveCount(0);
  await expect(page.locator("[data-performance-primary-data-ready]")).toBeVisible();
  const primaryDataReadyMs = await page.evaluate(() => performance.now());
  expect(primaryDataReadyMs).toBeLessThan(1_500);
  await expect(page.locator('link[rel="manifest"]')).toHaveAttribute(
    "href",
    "/manifest.webmanifest",
  );
  await expect(page.locator('link[rel="apple-touch-icon"]')).toHaveAttribute(
    "href",
    "/apple-touch-icon.png",
  );
  const serviceWorker = await page.evaluate(async () => {
    const registration = await navigator.serviceWorker.ready;
    return registration.active?.scriptURL ?? "";
  });
  expect(serviceWorker).toMatch(/\/sw\.js$/);
  await expectAnthonyAdministrator(page);
  await expectFictionalPilotData(
    page,
    testInfo.project.name === "desktop-chromium",
  );
  await expect(page.getByRole("link", { name: "Organization settings" })).toBeVisible();
  await page.goto("/manage?tab=organization");
  await expect(page.getByText("Silver Harbor", { exact: true })).toBeVisible();
  await expect(page.getByText("Copper Meadow", { exact: true })).toBeVisible();
  await expect(page.getByText("Quiet Summit", { exact: true })).toBeVisible();
  await page.goto("/partner/contacts");
  await expect(page.getByRole("heading", { name: "Contacts", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "All contacts", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Jordan Sample" })).toBeVisible();
  await page.getByRole("button", { name: "Studies" }).click();
  await expect(page.getByRole("heading", { name: "Casey Sample" })).toBeVisible();
});

test("re-enters automatically and rejects a sign-in return loop", async ({ page, request }) => {
  await page.goto("/partner/access?returnTo=/partner/access");
  await expect(page).toHaveURL(/\/partner$/);
  await request.post("/api/partner/auth/logout");
  await page.goto("/partner/access");
  await expect(page).toHaveURL(/\/partner$/);
  await expectAnthonyAdministrator(page);
});

test("saves and reloads a private follow-up in the real local database", async ({
  page,
}, testInfo) => {
  test.skip(
    testInfo.project.name !== "desktop-chromium",
    "Create the shared persisted fixture once before the dependent phone project.",
  );
  await page.goto("/partner/contacts");
  await page.getByRole("heading", { name: "Jordan Sample" }).click();
  await expect(page.getByRole("heading", { name: "Jordan Sample", exact: true })).toBeVisible();

  const scheduled = new Date(Date.now() + 2 * 24 * 60 * 60 * 1000);
  const localValue = new Date(
    scheduled.getTime() - scheduled.getTimezoneOffset() * 60_000,
  ).toISOString().slice(0, 16);
  await page.getByLabel("Activity", { exact: true }).selectOption("follow_up_scheduled");
  await page.getByLabel("Date and time").fill(localValue);
  await page.getByLabel("Private activity note").fill(
    "Fictional private-pilot persistence check.",
  );
  await page.getByRole("button", { name: "Add to history" }).click();
  await expect(page.getByText("Next appointment scheduled.")).toBeVisible();

  await page.reload();
  await expect(
    page.getByText("Fictional private-pilot persistence check."),
  ).toBeVisible();
});

test("records a real assignment report and keeps its new contact after reload", async ({
  page,
}, testInfo) => {
  test.skip(
    testInfo.project.name !== "desktop-chromium",
    "Create the shared persisted fixture once before the dependent phone project.",
  );

  const organizationResponse = await page.request.get("/api/partner/organization");
  expect(organizationResponse.ok()).toBe(true);
  const organization = await organizationResponse.json();
  const ageGroup = organization.ageGroups.find(
    (candidate: { name: string }) => candidate.name === "Male Young Adults",
  );
  const today = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Los_Angeles",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
  const calendarResponse = await page.request.get(
    `/api/partner/calendar?ageGroupId=${encodeURIComponent(ageGroup.id)}` +
      `&from=${today}&to=${today}`,
  );
  expect(calendarResponse.ok()).toBe(true);
  const calendar = await calendarResponse.json();
  const assignment = calendar.assignments.find(
    (candidate: { startTime: string; members: Array<{ displayName: string }> }) =>
      candidate.startTime === "09:00" &&
      candidate.members.some((member) => member.displayName === "Anthony"),
  );
  expect(assignment).toBeTruthy();

  await page.goto(`/partner/assignments/${assignment.id}/report`);
  await expect(page.getByRole("heading", { name: "Record results" })).toBeVisible();
  await page.getByRole("button", { name: "Add one Male Adult, 20s" }).click();
  await page.getByRole("button", { name: "Add contact" }).click();
  await page.getByLabel("Contact name").fill("Riley Sample");
  await page.getByLabel("Meeting details").fill("Fictional private-pilot report check.");
  await page.getByLabel("Private note").fill("Safe sample data only.");
  await page.getByRole("button", { name: "Save new contact" }).click();
  await expect(
    page.getByText(/saved with this assignment’s date, place, and preaching partners/i),
  ).toBeVisible();
  await page.getByRole("button", { name: "Complete shared report" }).click();
  await expect(page.getByRole("heading", { name: "Shared report complete" })).toBeVisible();

  await page.reload();
  await expect(page.getByRole("heading", { name: "Shared report complete" })).toBeVisible();
  await page.goto("/partner/contacts");
  await page.getByRole("button", { name: "All contacts", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Riley Sample" })).toBeVisible();
});

test("serves 50 concurrent private identity reads within the local target", async ({
  request,
}, testInfo) => {
  test.skip(
    testInfo.project.name !== "desktop-chromium",
    "The shared local service needs one concurrency measurement, not a duplicate.",
  );
  const startedAt = Date.now();
  const responses = await Promise.all(
    Array.from({ length: 50 }, () => request.get("/api/partner/me")),
  );
  expect(responses.every((response) => response.ok())).toBe(true);
  expect(Date.now() - startedAt).toBeLessThan(1_500);
});

test("shows the desktop-created activity after reload on the phone journey", async ({
  page,
}, testInfo) => {
  test.skip(
    testInfo.project.name !== "phone-chromium",
    "The phone project runs after the desktop project creates the persisted activity.",
  );

  await page.goto("/partner/contacts");
  await page.getByRole("button", { name: "All contacts", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Riley Sample" })).toBeVisible();
  await page.getByRole("heading", { name: "Jordan Sample" }).click();
  await expect(
    page.getByText("Fictional private-pilot persistence check."),
  ).toBeVisible();
});
