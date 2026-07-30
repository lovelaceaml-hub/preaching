import { expect, test, type Page, type Route } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";

type Role = "member" | "unit_leader" | "group_leader";

function currentPlanningMonday() {
  const losAngelesDate = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Los_Angeles",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
  const date = new Date(`${losAngelesDate}T12:00:00Z`);
  const day = date.getUTCDay();
  date.setUTCDate(date.getUTCDate() + (day === 0 ? 1 : day >= 5 ? 8 - day : 1 - day));
  return date.toISOString().slice(0, 10);
}
const weekStart = currentPlanningMonday();
const memberRows = [
  {
    id: "usr_11111111111111111111111111111111",
    displayName: "Pilot Leader With A Deliberately Long Name",
    membershipId: "mem_11111111111111111111111111111111",
    role: "group_leader",
    language: "en",
    group: { id: "grp_11111111111111111111111111111111", name: "Pilot Group" },
    unit: { id: "unt_11111111111111111111111111111111", name: "Pilot Unit" },
  },
  {
    id: "usr_22222222222222222222222222222222",
    displayName: "Pilot Member",
    membershipId: "mem_22222222222222222222222222222222",
    role: "member",
    language: "en",
    group: { id: "grp_11111111111111111111111111111111", name: "Pilot Group" },
    unit: { id: "unt_11111111111111111111111111111111", name: "Pilot Unit" },
  },
];
const publicScheduleMembers = [
  {
    id: "usr_33333333333333333333333333333333",
    displayName: "Published Member One",
    group: { id: "grp_11111111111111111111111111111111", name: "Pilot Group" },
  },
  {
    id: "usr_44444444444444444444444444444444",
    displayName: "Published Member Two",
    group: { id: "grp_11111111111111111111111111111111", name: "Pilot Group" },
  },
];
const crossGroupMember = {
  id: "usr_55555555555555555555555555555555",
  displayName: "Cross Group Scheduled Member",
  membershipId: "mem_55555555555555555555555555555555",
  role: "member",
  language: "en",
  group: { id: "grp_22222222222222222222222222222222", name: "Second Group" },
  unit: { id: "unt_22222222222222222222222222222222", name: "Second Unit" },
};

const halfHours = Array.from({ length: 32 }, (_, index) => {
  const totalMinutes = 6 * 60 + index * 30;
  return `${String(Math.floor(totalMinutes / 60)).padStart(2, "0")}:${String(totalMinutes % 60).padStart(2, "0")}`;
});
const dates = Array.from({ length: 7 }, (_, offset) => {
  const date = new Date(`${weekStart}T12:00:00Z`);
  date.setUTCDate(date.getUTCDate() + offset);
  return date.toISOString().slice(0, 10);
});
const availability = memberRows.flatMap((member) => dates.flatMap((date) =>
  halfHours.map((slot) => ({
    memberId: member.id,
    date,
    slot,
    status: "available",
  })),
));
const templateSlots = halfHours.flatMap((slot) =>
  [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({ weekday, slot, status: "available" })),
);

async function json(route: Route, value: unknown, status = 200) {
  await route.fulfill({
    status,
    contentType: "application/json",
    body: JSON.stringify(value),
  });
}

async function mockPartnerApi(
  page: Page,
  role: Role,
  options: {
    companionEnabled?: boolean;
    withHiddenConfirmationAssignment?: boolean;
    withCrossGroupAssignment?: boolean;
  } = {},
) {
  const companionEnabled = options.companionEnabled ?? true;
  const me = {
    user: {
      id: "usr_11111111111111111111111111111111",
      displayName: "Pilot Leader With A Deliberately Long Name",
      username: "pilot.leader",
    },
    memberships: [{
      id: "mem_11111111111111111111111111111111",
      role,
      ageGroupId: "age_11111111111111111111111111111111",
      groupId: "grp_11111111111111111111111111111111",
      unitId: role === "member" ? null : "unt_11111111111111111111111111111111",
    }],
    globalRoles: [],
    scopes: {
      isAppAdmin: false,
      managedGroupIds: role === "group_leader" ? ["grp_11111111111111111111111111111111"] : [],
      managedUnitIds: role === "unit_leader" ? ["unt_11111111111111111111111111111111"] : [],
      canScheduleAgeGroupIds: role === "member" ? [] : ["age_11111111111111111111111111111111"],
      canPublishAgeGroupIds: role === "group_leader" ? ["age_11111111111111111111111111111111"] : [],
      companionEnabled,
      companionAgeGroupId: companionEnabled
        ? "age_11111111111111111111111111111111"
        : null,
    },
  };

  await page.route("**/api/directory", (route) => json(route, {
    clusters: [{
      name: "West",
      locations: [
        { id: 1, name: "Pilot Place", address: "100 Test Street", active: true },
        { id: 2, name: "Second Place", address: "200 Test Street", active: true },
      ],
    }],
  }));
  await page.route("**/api/partner/**", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname;
    if (path === "/api/partner/me") return json(route, me);
    if (path === "/api/partner/organization") {
      return json(route, {
        ageGroups: [{
          id: "age_11111111111111111111111111111111",
          name: "Male Young Adults",
          groups: [
            { id: "grp_11111111111111111111111111111111", name: "Pilot Group" },
            ...(options.withCrossGroupAssignment
              ? [{ id: "grp_22222222222222222222222222222222", name: "Second Group" }]
              : []),
          ],
        }],
      });
    }
    if (path === "/api/partner/members") {
      const rows = [
        ...memberRows,
        ...(options.withHiddenConfirmationAssignment ? publicScheduleMembers : []),
        ...(options.withCrossGroupAssignment ? [crossGroupMember] : []),
      ];
      return json(route, {
        members: role === "member"
          ? rows.map(({ id, displayName, group }) => ({ id, displayName, group }))
          : rows,
      });
    }
    if (path === "/api/partner/calendar") {
      const assignments: Array<Record<string, unknown>> = [{
        id: "asn_11111111111111111111111111111111",
        version: 1,
        date: weekStart,
        startTime: "17:00",
        endTime: "18:00",
        status: "draft",
        location: { id: 1, name: "Pilot Place", address: "100 Test Street" },
        members: memberRows.map((member) => ({
          id: member.id,
          displayName: member.displayName,
          group: member.group,
          unit: role === "member" ? undefined : member.unit,
          confirmationStatus: "awaiting",
        })),
      }];
      if (options.withHiddenConfirmationAssignment) {
        assignments.push({
          id: "asn_22222222222222222222222222222222",
          version: 1,
          date: weekStart,
          startTime: "18:00",
          endTime: "19:00",
          status: "published",
          location: { id: 2, name: "Second Place", address: "200 Test Street" },
          members: publicScheduleMembers.map((member) => ({
            ...member,
            confirmationStatus: undefined,
            unit: undefined,
          })),
        });
      }
      if (options.withCrossGroupAssignment) {
        assignments.push({
          id: "asn_33333333333333333333333333333333",
          version: 1,
          date: weekStart,
          startTime: "19:00",
          endTime: "20:00",
          status: "draft",
          location: { id: 2, name: "Second Place", address: "200 Test Street" },
          members: [{
            id: crossGroupMember.id,
            displayName: crossGroupMember.displayName,
            group: crossGroupMember.group,
            unit: crossGroupMember.unit,
            confirmationStatus: "awaiting",
          }],
        });
      }
      return json(route, {
        availability: [
          ...availability,
          ...(options.withCrossGroupAssignment
            ? halfHours.map((slot) => ({
              memberId: crossGroupMember.id,
              date: weekStart,
              slot,
              status: "available",
            }))
            : []),
        ],
        assignments,
      });
    }
    if (path === "/api/partner/availability/confirm" && request.method() === "GET") {
      return json(route, { confirmed: false, slots: templateSlots });
    }
    if (path === "/api/partner/ministry/dashboard") {
      return json(route, { overdueFollowUps: [], upcomingStudies: [] });
    }
    if (path === "/api/partner/contacts" && request.method() === "GET") {
      return json(route, { contacts: [] });
    }
    if (path === "/api/partner/availability/confirm" && request.method() === "POST") {
      return json(route, { confirmed: true, weekStart });
    }
    if (path === "/api/partner/planning-weeks") {
      return json(route, {
        planningWeek: {
          id: "wek_11111111111111111111111111111111",
          revision: 1,
          weekStart,
        },
      });
    }
    if (path === "/api/partner/suggestions/generate") {
      return json(route, {
        run: { id: "run_11111111111111111111111111111111", version: 1, planningWeekRevision: 1 },
        suggestions: [{
          id: "sug_11111111111111111111111111111111",
          rank: 1,
          status: "proposed",
          lockVersion: 1,
          date: weekStart,
          startTime: "16:00",
          endTime: "17:00",
          locationId: "2",
          memberIds: memberRows.map((member) => member.id),
          kind: "pair",
          relationship: "own_group",
          explanation: {
            summary: "Same-group continuous match.",
            reasons: ["Matched within the same group."],
            warnings: ["travel_warning"],
          },
        }],
        gaps: [],
        conflicts: [],
      });
    }
    if (path.includes("/api/partner/suggestions/") && path.endsWith("/actions")) {
      return json(route, {
        status: "rejected",
        lockVersion: 2,
        planningWeekRevision: 1,
        appliedAssignmentId: null,
      });
    }
    if (path.endsWith("/publish")) {
      return json(route, { published: 1, revision: 1 });
    }
    if (path === "/api/partner/phone/preferences" && request.method() === "GET") {
      return json(route, {
        phoneConnected: false,
        remindersEnabled: false,
        preferences: {
          availability: true,
          publication: true,
          confirmation: true,
          assignmentChange: true,
        },
      });
    }
    if (path === "/api/partner/phone/verification/start") {
      return json(route, { id: "pva_11111111111111111111111111111111" });
    }
    if (path === "/api/partner/phone/verification/check") {
      return json(route, {
        phoneConnected: true,
        remindersEnabled: true,
        preferences: {
          availability: true,
          publication: true,
          confirmation: true,
          assignmentChange: true,
        },
      });
    }
    return json(route, {});
  });
}

test("real member availability page saves all seven days from 6 AM through 10 PM", async ({ page }, testInfo) => {
  await mockPartnerApi(page, "member");
  await page.goto("/partner/availability");
  await expect(page.getByRole("heading", { name: "When are you available?" })).toBeVisible();
  await expect(page.locator("fieldset")).toHaveCount(7);
  await expect(page.getByRole("button", { name: "Available", exact: true })).toHaveCount(7);
  await expect(page.getByRole("button", { name: "Available", exact: true }).first()).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByLabel("From").first()).toHaveValue("06:00");
  await expect(page.getByLabel("Until").first()).toHaveValue("22:00");
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  await page.screenshot({ path: testInfo.outputPath("availability-redesign.png"), fullPage: true });
  const request = page.waitForRequest((candidate) =>
    candidate.url().includes("/api/partner/availability/confirm") &&
    candidate.method() === "POST",
  );
  await page.getByRole("button", { name: "Save availability" }).first().click();
  const payload = (await request).postDataJSON();
  expect(payload.slots).toHaveLength(224);
  await expect(page.getByRole("status")).toContainText("This week is confirmed");
});

test("availability reflows at 320 CSS pixels and supports 200% text", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "desktop-chromium", "One 320px reflow run is sufficient.");
  await page.setViewportSize({ width: 320, height: 800 });
  await mockPartnerApi(page, "member");
  await page.goto("/partner/availability");
  await expect(page.getByRole("heading", { name: "When are you available?" })).toBeVisible();
  const dimensionsAt320 = await page.evaluate(() => ({
    viewport: window.innerWidth,
    document: document.documentElement.scrollWidth,
  }));
  expect(dimensionsAt320.document).toBeLessThanOrEqual(dimensionsAt320.viewport + 1);
  await expect(page.getByRole("navigation", { name: "Primary" }).getByRole("link", { name: "Me" })).toBeVisible();

  await page.setViewportSize({ width: 1280, height: 900 });
  await page.addStyleTag({ content: "html { font-size: 200% !important; }" });
  const dimensionsAt200Percent = await page.evaluate(() => ({
    viewport: window.innerWidth,
    document: document.documentElement.scrollWidth,
  }));
  expect(dimensionsAt200Percent.document).toBeLessThanOrEqual(dimensionsAt200Percent.viewport + 1);
});

test("real leader availability page records a member response with an audit reason", async ({ page }) => {
  await mockPartnerApi(page, "unit_leader");
  await page.goto("/partner/availability");
  await page.getByLabel("Record for").selectOption("usr_22222222222222222222222222222222");
  await page.getByLabel("How you received this response").fill("Confirmed with me in person");
  const request = page.waitForRequest((candidate) =>
    candidate.url().includes("/api/partner/availability/confirm") &&
    candidate.method() === "POST",
  );
  await page.getByRole("button", { name: "Record member availability" }).first().click();
  const payload = (await request).postDataJSON();
  expect(payload).toMatchObject({
    memberId: "usr_22222222222222222222222222222222",
    recordedMethod: "in_person",
    recordedReason: "Confirmed with me in person",
  });
});

test("real schedule page separates planning from publishing and prefills suggestion editing", async ({ page }) => {
  await mockPartnerApi(page, "unit_leader");
  await page.goto("/partner/schedule");
  await expect(page.getByRole("heading", { name: /Current week|Plan next week/ })).toBeVisible();
  await expect(page.getByRole("button", { name: /Review & publish/ })).toHaveCount(0);
  await page.getByRole("button", { name: "Suggest teams" }).click();
  await expect(page.getByText("travel warning")).toBeVisible();
  await page.getByRole("button", { name: "Edit as draft" }).click();
  const dialog = page.getByRole("dialog", { name: "Set time and place" });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole("combobox", { name: "Common time" })).toHaveValue("4:00 PM–5:00 PM");
  await expect(dialog.getByRole("button", { name: /Second Place/ })).toHaveAttribute("aria-pressed", "true");
  await expect(dialog.getByRole("combobox", { name: "Common time" }).getByRole("option")).toHaveCount(31);
});

test("real group leader schedule exposes and submits publication", async ({ page }, testInfo) => {
  await mockPartnerApi(page, "group_leader");
  await page.goto("/partner/schedule");
  const publishRequest = page.waitForRequest((candidate) =>
    candidate.url().endsWith("/api/partner/planning-weeks/wek_11111111111111111111111111111111/publish") &&
    candidate.method() === "POST",
  );
  await page.getByRole("button", { name: "Review & publish (1)" }).click();
  const review = page.getByRole("dialog", { name: /Publish week of/ });
  await expect(review).toContainText("Revision 1");
  await expect(review).toContainText("1 draft assignment");
  await expect(review.getByRole("heading", { name: /Publish week of/ })).toBeFocused();
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  await page.screenshot({ path: testInfo.outputPath("publish-review-redesign.png"), fullPage: true });
  await review.getByRole("button", { name: "Publish next week" }).click();
  expect((await publishRequest).postDataJSON()).toEqual({ revision: 1 });
});

test("publication failures close the review and expose an alert", async ({ page }) => {
  await mockPartnerApi(page, "group_leader");
  await page.route("**/api/partner/planning-weeks/*/publish", (route) =>
    json(route, { error: { message: "The planning revision changed. Review the week again." } }, 409));
  await page.goto("/partner/schedule");
  await page.getByRole("button", { name: "Review & publish (1)" }).click();
  const review = page.getByRole("dialog", { name: /Publish week of/ });
  await review.getByRole("button", { name: "Publish next week" }).click();
  await expect(review).toHaveCount(0);
  await expect(page.getByRole("alert").filter({ hasText: "The planning revision changed" })).toBeVisible();
});

test("leader rejection uses an accessible recorded-reason dialog", async ({ page }) => {
  await mockPartnerApi(page, "unit_leader");
  await page.goto("/partner/schedule");
  await page.getByRole("button", { name: "Suggest teams" }).click();
  await page.getByRole("button", { name: "Reject" }).click();
  const dialog = page.getByRole("dialog", { name: "Reject this suggestion?" });
  await expect(dialog).toBeVisible();
  await dialog.getByLabel("Reason").fill("Travel time is too long for this pair.");
  const request = page.waitForRequest((candidate) =>
    candidate.url().includes("/api/partner/suggestions/") &&
    candidate.url().endsWith("/actions") &&
    candidate.method() === "POST",
  );
  await dialog.getByRole("button", { name: "Reject suggestion" }).click();
  expect((await request).postDataJSON()).toMatchObject({
    action: "reject",
    reason: "Travel time is too long for this pair.",
  });
  await expect(dialog).toHaveCount(0);
});

test("rejection failures close the reason dialog and expose an alert", async ({ page }) => {
  await mockPartnerApi(page, "unit_leader");
  await page.route("**/api/partner/suggestions/*/actions", (route) =>
    json(route, { error: { message: "The suggestion changed before this review." } }, 409));
  await page.goto("/partner/schedule");
  await page.getByRole("button", { name: "Suggest teams" }).click();
  await page.getByRole("button", { name: "Reject" }).click();
  const dialog = page.getByRole("dialog", { name: "Reject this suggestion?" });
  await dialog.getByLabel("Reason").fill("Travel time is too long for this pair.");
  await dialog.getByRole("button", { name: "Reject suggestion" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole("alert").filter({ hasText: "The suggestion changed before this review." })).toBeVisible();
});

test("ordinary members do not see invented confirmation states for other pairs", async ({ page }) => {
  await mockPartnerApi(page, "member", { withHiddenConfirmationAssignment: true });
  await page.goto("/partner/schedule");
  const publicPair = page.getByRole("article").filter({ hasText: "Published Member One" });
  await expect(publicPair).toBeVisible();
  await expect(publicPair.getByText("Awaiting response")).toHaveCount(0);
});

test("group filtering does not invent partner-needed exceptions for scheduled people", async ({ page }) => {
  await mockPartnerApi(page, "group_leader", { withCrossGroupAssignment: true });
  await page.goto("/partner/schedule");
  await page.getByLabel("Show group").selectOption("grp_11111111111111111111111111111111");
  await expect(page.getByText("Cross Group Scheduled Member")).toHaveCount(0);
  await expect(page.getByLabel("Needs attention")).not.toContainText("Cross Group Scheduled Member");
});

test("pair-save errors remain visible inside the open dialog", async ({ page }) => {
  await mockPartnerApi(page, "group_leader");
  await page.route("**/api/partner/assignments", (route) =>
    json(route, { error: { message: "This pair now conflicts with another draft." } }, 409));
  await page.goto("/partner/schedule");
  await page.getByRole("button", { name: "Pair people" }).click();
  const dialog = page.locator("dialog[open]");
  await dialog.getByRole("button", { name: "Continue" }).click();
  await dialog.getByRole("radio", { name: /Pilot Member/ }).click();
  await dialog.getByRole("button", { name: "Continue" }).click();
  await dialog.getByRole("button", { name: "Continue" }).click();
  await dialog.getByRole("button", { name: "Save draft" }).click();
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole("alert")).toContainText("This pair now conflicts with another draft.");
});

test("real profile page completes optional phone verification without displaying a number", async ({ page }) => {
  await mockPartnerApi(page, "member");
  await page.goto("/partner/me");
  await page.getByLabel("Mobile phone").fill("(702) 555-0123");
  await page.getByRole("button", { name: "Send verification code" }).click();
  await page.getByLabel("Verification code").fill("123456");
  await page.getByRole("button", { name: "Verify and enable" }).click();
  await expect(page.getByText("Verified phone connected")).toBeVisible();
  await expect(page.getByText("The number is intentionally hidden.")).toBeVisible();
  await expect(page.getByText("702")).toHaveCount(0);
});

test("non-pilot accounts fail closed without Companion navigation, profiles, or direct Contacts access", async ({ page }) => {
  await mockPartnerApi(page, "member", { companionEnabled: false });
  await page.goto("/partner/me");
  await expect(page.getByRole("heading", { name: "Your account" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "My preaching availability" })).toHaveCount(0);
  await expect(page.getByRole("navigation", { name: "Primary" }).getByRole("link", { name: "Contacts" })).toHaveCount(0);

  await page.goto("/partner/contacts");
  await expect(page).toHaveURL(/\/partner$/);
});
