import { expect, test, type Page, type Route } from "@playwright/test";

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

const halfHours = ["16:00", "16:30", "17:00", "17:30", "18:00", "18:30", "19:00", "19:30"];
const dates = Array.from({ length: 4 }, (_, offset) => {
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
  [1, 2, 3, 4].map((weekday) => ({ weekday, slot, status: "available" })),
);

async function json(route: Route, value: unknown, status = 200) {
  await route.fulfill({
    status,
    contentType: "application/json",
    body: JSON.stringify(value),
  });
}

async function mockPartnerApi(page: Page, role: Role) {
  const me = {
    user: {
      id: "usr_11111111111111111111111111111111",
      displayName: "Pilot Leader With A Deliberately Long Name",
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
          groups: [{ id: "grp_11111111111111111111111111111111", name: "Pilot Group" }],
        }],
      });
    }
    if (path === "/api/partner/members") {
      return json(route, {
        members: role === "member"
          ? memberRows.map(({ id, displayName, group }) => ({ id, displayName, group }))
          : memberRows,
      });
    }
    if (path === "/api/partner/calendar") {
      return json(route, {
        availability,
        assignments: [{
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
        }],
      });
    }
    if (path === "/api/partner/availability/confirm" && request.method() === "GET") {
      return json(route, { confirmed: false, slots: templateSlots });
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
          endTime: "18:00",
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

test("real member availability page confirms all 32 half-hour choices", async ({ page }) => {
  await mockPartnerApi(page, "member");
  await page.goto("/partner/availability");
  await expect(page.getByRole("heading", { name: "When are you available?" })).toBeVisible();
  await expect(page.locator("select")).toHaveCount(32);
  const request = page.waitForRequest((candidate) =>
    candidate.url().includes("/api/partner/availability/confirm") &&
    candidate.method() === "POST",
  );
  await page.getByRole("button", { name: "Confirm this week" }).first().click();
  const payload = (await request).postDataJSON();
  expect(payload.slots).toHaveLength(32);
  await expect(page.getByRole("status")).toContainText("This week is confirmed");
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
  await expect(page.getByRole("heading", { name: "Plan next week" })).toBeVisible();
  await expect(page.getByRole("button", { name: /Review & publish/ })).toHaveCount(0);
  await page.getByRole("button", { name: "Suggest teams" }).click();
  await expect(page.getByText("travel warning")).toBeVisible();
  await page.getByRole("button", { name: "Edit as draft" }).click();
  const dialog = page.getByRole("dialog", { name: "Set time and place" });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole("button", { name: "4:00–6:00 PM" })).toHaveAttribute("aria-pressed", "true");
  await expect(dialog.getByRole("button", { name: /Second Place/ })).toHaveAttribute("aria-pressed", "true");
  await expect(dialog.getByRole("group", { name: "Common time" }).getByRole("button")).toHaveCount(28);
});

test("real group leader schedule exposes and submits publication", async ({ page }) => {
  await mockPartnerApi(page, "group_leader");
  await page.goto("/partner/schedule");
  const publishRequest = page.waitForRequest((candidate) =>
    candidate.url().endsWith("/api/partner/planning-weeks/wek_11111111111111111111111111111111/publish") &&
    candidate.method() === "POST",
  );
  await page.getByRole("button", { name: "Review & publish (1)" }).click();
  expect((await publishRequest).postDataJSON()).toEqual({ revision: 1 });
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
