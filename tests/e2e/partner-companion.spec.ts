import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page, type Route } from "@playwright/test";

const ids = {
  user: "usr_11111111111111111111111111111111",
  partner: "usr_22222222222222222222222222222222",
  age: "age_11111111111111111111111111111111",
  group: "grp_11111111111111111111111111111111",
  contact: "cnt_11111111111111111111111111111111",
  assignment: "asn_11111111111111111111111111111111",
  report: "rpt_11111111111111111111111111111111",
};

type MockContact = {
  id: string;
  ownerUserId: string;
  ageGroupId: string;
  name: string;
  phone: string;
  meetingDetails: string;
  notes: string;
  visibility: "collaborators" | "group";
  status: "follow_up" | "studying" | "active" | "dnc" | "closed";
  responseRating: number | null;
  followUpDueAt: string | null;
  lastActivityAt: string;
  version: number;
  isOwner: boolean;
  accessReason: "owner";
  collaborators: Array<{
    userId: string;
    displayName: string;
    source: "assignment" | "manual";
    role: "partner" | "bible_teacher";
    canRemoveSelf: boolean;
  }>;
  events: Array<Record<string, unknown>>;
  completedSubjects: Array<{ curriculum: "ea" | "som" | "pa"; subjectNumber: number }>;
  createdAt: string;
  updatedAt: string;
};

async function json(route: Route, value: unknown, status = 200) {
  await route.fulfill({
    status,
    contentType: "application/json",
    body: JSON.stringify(value),
  });
}

function initialContact(): MockContact {
  return {
    id: ids.contact,
    ownerUserId: ids.user,
    ageGroupId: ids.age,
    name: "Fictional Jordan",
    phone: "+17025550123",
    meetingDetails: "Fictional meeting detail",
    notes: "",
    visibility: "collaborators",
    status: "follow_up",
    responseRating: 3,
    followUpDueAt: "2026-08-05T01:00:00.000Z",
    lastActivityAt: "2026-07-29T01:00:00.000Z",
    version: 1,
    isOwner: true,
    accessReason: "owner",
    collaborators: [],
    events: [
      {
        id: "evt_11111111111111111111111111111111",
        contactId: ids.contact,
        reportId: null,
        actorUserId: ids.user,
        actorDisplayName: "Fictional Samuel",
        type: "contact_created",
        occurredAt: "2026-07-29T01:00:00.000Z",
        scheduledFor: null,
        responseRating: 3,
        notes: "",
        meetingDetails: "",
        completedSubjects: [],
        createdAt: "2026-07-29T01:00:00.000Z",
      },
    ],
    completedSubjects: [],
    createdAt: "2026-07-29T01:00:00.000Z",
    updatedAt: "2026-07-29T01:00:00.000Z",
  };
}

async function mockCompanionApi(page: Page) {
  let contacts: MockContact[] = [];
  let report = {
    id: ids.report,
    assignmentId: ids.assignment,
    ageGroupId: ids.age,
    locationId: 1,
    assignmentDate: "2026-07-29",
    assignmentStartTime: "17:30",
    assignmentEndTime: "18:30",
    locationName: "Fictional Boca Park",
    status: "open" as "open" | "completed",
    outcome: null as null | "no_new_contact" | "contact_activity" | "mixed",
    contactCount: 0,
    activityCount: 0,
    preachingCountTotal: 0,
    preachingCounts: [],
    version: 1,
    memberIds: [ids.user, ids.partner],
    contacts: [] as Array<{ id: string; name: string }>,
    completedAt: null as string | null,
    createdAt: "2026-07-29T01:00:00.000Z",
    updatedAt: "2026-07-29T01:00:00.000Z",
  };

  await page.route("**/api/partner/**", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname;
    if (path === "/api/partner/me") {
      return json(route, {
        user: {
          id: ids.user,
          displayName: "Fictional Samuel",
          compactDisplayName: "Samuel",
          username: "fictional.samuel",
        },
        memberships: [{
          id: "mem_11111111111111111111111111111111",
          role: "member",
          ageGroupId: ids.age,
          groupId: ids.group,
          unitId: null,
        }],
        globalRoles: [],
        scopes: {
          isAppAdmin: false,
          managedGroupIds: [],
          managedUnitIds: [],
          companionEnabled: true,
          companionAgeGroupId: ids.age,
        },
      });
    }
    if (path === "/api/partner/members") {
      return json(route, {
        members: [
          { id: ids.user, displayName: "Samuel", group: { id: ids.group, name: "Pilot Group" } },
          { id: ids.partner, displayName: "Mateo", group: { id: ids.group, name: "Pilot Group" } },
        ],
      });
    }
    if (path === "/api/partner/contacts" && request.method() === "GET") {
      return json(route, { contacts });
    }
    if (path === "/api/partner/contacts" && request.method() === "POST") {
      const body = request.postDataJSON() as Record<string, unknown>;
      const created = initialContact();
      created.name = String(body.name);
      created.phone = body.phone ? "+17025550123" : "";
      created.meetingDetails = String(body.meetingDetails ?? "");
      contacts = [created, ...contacts.filter((contact) => contact.id !== created.id)];
      if (body.reportId) {
        report = {
          ...report,
          contactCount: 1,
          version: report.version + 1,
          contacts: [{ id: created.id, name: created.name }],
        };
      }
      return json(route, { contact: created }, 201);
    }
    if (path === `/api/partner/contacts/${ids.contact}` && request.method() === "GET") {
      return json(route, { contact: contacts[0] ?? initialContact() });
    }
    if (path === `/api/partner/contacts/${ids.contact}` && request.method() === "PATCH") {
      const body = request.postDataJSON() as Record<string, unknown>;
      const current = contacts[0] ?? initialContact();
      const updated: MockContact = {
        ...current,
        name: String(body.name ?? current.name),
        visibility: (body.visibility ?? current.visibility) as MockContact["visibility"],
        status: (body.status ?? current.status) as MockContact["status"],
        version: current.version + 1,
      };
      contacts = [updated];
      return json(route, { contact: updated });
    }
    if (path.endsWith("/events") && request.method() === "POST") {
      const body = request.postDataJSON() as Record<string, unknown>;
      const current = contacts[0] ?? initialContact();
      const completedSubjects = Array.isArray(body.completedSubjects)
        ? body.completedSubjects as MockContact["completedSubjects"]
        : [];
      const updated: MockContact = {
        ...current,
        status: body.status === "dnc"
          ? "dnc"
          : body.type === "study"
            ? "studying"
            : current.status,
        followUpDueAt: body.status === "dnc" ? null : current.followUpDueAt,
        version: current.version + 1,
        completedSubjects: [...current.completedSubjects, ...completedSubjects],
        events: [
          {
            id: "evt_22222222222222222222222222222222",
            contactId: current.id,
            reportId: body.reportId ?? null,
            actorUserId: ids.user,
            actorDisplayName: "Fictional Samuel",
            type: body.type,
            occurredAt: "2026-07-29T02:00:00.000Z",
            scheduledFor: body.scheduledFor ?? null,
            responseRating: body.responseRating ?? null,
            notes: body.notes ?? "",
            meetingDetails: body.meetingDetails ?? "",
            completedSubjects,
            createdAt: "2026-07-29T02:00:00.000Z",
          },
          ...current.events,
        ],
      };
      contacts = [updated];
      if (body.reportId) {
        report = { ...report, activityCount: 1, version: report.version + 1 };
      }
      return json(route, {
        contact: updated,
        eventId: "evt_22222222222222222222222222222222",
      }, 201);
    }
    if (path === `/api/partner/contacts/${ids.contact}/collaborators` && request.method() === "POST") {
      const current = contacts[0] ?? initialContact();
      const updated: MockContact = {
        ...current,
        version: current.version + 1,
        collaborators: [{
          userId: ids.partner,
          displayName: "Mateo",
          source: "manual",
          role: "bible_teacher",
          canRemoveSelf: false,
        }],
      };
      contacts = [updated];
      return json(route, { contact: updated });
    }
    if (
      path === `/api/partner/assignments/${ids.assignment}/report` &&
      request.method() === "GET"
    ) {
      return json(route, { report, assignment: report });
    }
    if (
      path === `/api/partner/assignments/${ids.assignment}/report` &&
      request.method() === "POST"
    ) {
      return json(route, { report }, 201);
    }
    if (
      path === `/api/partner/assignments/${ids.assignment}/report` &&
      request.method() === "PATCH"
    ) {
      const body = request.postDataJSON() as { outcome: "no_new_contact" | "contact_activity" };
      report = {
        ...report,
        status: "completed",
        outcome: body.outcome,
        version: report.version + 1,
        completedAt: "2026-07-29T03:00:00.000Z",
      };
      return json(route, { report });
    }
    return json(route, {});
  });
}

test("completes the private contact and Bible-study journey by keyboard", async ({
  page,
}) => {
  await mockCompanionApi(page);
  await page.goto("/partner/contacts");

  await expect(page.getByRole("heading", { name: "Contacts", exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: "No overdue follow-ups" })).toBeVisible();
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);

  await page.getByRole("button", { name: "Add contact" }).focus();
  await page.keyboard.press("Enter");
  await page.getByLabel("Contact name").fill("Fictional Jordan");
  await page.getByLabel("Phone (optional)").fill("702-555-0123");
  await page.getByLabel("Meeting details (optional)").fill("Fictional meeting detail");
  await page.getByRole("button", { name: "Save contact" }).click();

  await expect(page.getByRole("heading", { name: "Fictional Jordan" })).toBeVisible();
  await page.getByRole("heading", { name: "Fictional Jordan" }).click();
  await expect(page.getByRole("heading", { name: "Study progress" })).toBeVisible();

  await page.getByLabel("Activity", { exact: true }).selectOption("study");
  await page.getByLabel("Curriculum").selectOption("ea");
  await page.getByLabel("Subject completed").selectOption("1");
  await page.getByRole("button", { name: "Add to history" }).click();

  await expect(page.getByText(/^EA 1:/)).toBeVisible();
  await page.getByLabel("Add access").selectOption(ids.partner);
  await page.getByLabel("Role").selectOption("bible_teacher");
  await page.getByRole("button", { name: "Add access" }).click();
  await expect(page.getByText("Mateo", { exact: true })).toBeVisible();
  await expect(page.getByText("Bible teacher", { exact: true })).toBeVisible();
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth))
    .toBe(true);
});

test("records a new contact and completes the shared assignment report", async ({
  page,
}) => {
  await mockCompanionApi(page);
  await page.goto(`/partner/assignments/${ids.assignment}/report`);

  await expect(page.getByRole("heading", { name: "Record results" })).toBeVisible();
  await expect(page.getByText("Fictional Boca Park", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Add contact" }).click();
  await page.getByLabel("Contact name").fill("Fictional Jordan");
  await page.getByRole("button", { name: "Save new contact" }).click();
  await expect(
    page.getByText(/saved with this assignment’s date, place, and preaching partners/i),
  ).toBeVisible();

  await page.getByRole("button", { name: "Complete shared report" }).click();
  await expect(page.getByRole("heading", { name: "Shared report complete" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Open contacts" })).toBeVisible();
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
});
