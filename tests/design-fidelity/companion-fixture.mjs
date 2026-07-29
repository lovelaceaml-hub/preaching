const ids = {
  user: "usr_11111111111111111111111111111111",
  partner: "usr_22222222222222222222222222222222",
  age: "age_11111111111111111111111111111111",
  group: "grp_11111111111111111111111111111111",
  contact: "cnt_11111111111111111111111111111111",
  assignment: "asn_11111111111111111111111111111111",
  report: "rpt_11111111111111111111111111111111",
};

function response(value, status = 200) {
  return {
    status,
    contentType: "application/json",
    body: JSON.stringify(value),
  };
}

function contact() {
  return {
    id: ids.contact,
    ownerUserId: ids.user,
    ageGroupId: ids.age,
    name: "Fictional Jordan",
    phone: "+17025550123",
    meetingDetails: "Fictional meeting detail",
    notes: "Interested in the Staff of Moses study.",
    visibility: "collaborators",
    status: "follow_up",
    responseRating: 3,
    followUpDueAt: "2026-07-30T19:00:00.000Z",
    lastActivityAt: "2026-07-29T01:00:00.000Z",
    version: 1,
    isOwner: true,
    accessReason: "owner",
    collaborators: [{
      userId: ids.partner,
      displayName: "Mateo",
      source: "assignment",
      canRemoveSelf: false,
    }],
    events: [{
      id: "evt_11111111111111111111111111111111",
      contactId: ids.contact,
      reportId: ids.report,
      actorUserId: ids.user,
      actorDisplayName: "Fictional Samuel",
      type: "contact_created",
      occurredAt: "2026-07-29T01:00:00.000Z",
      scheduledFor: null,
      responseRating: 3,
      notes: "Interested in the Staff of Moses study.",
      meetingDetails: "Fictional Boca Park",
      completedSubjects: [],
      createdAt: "2026-07-29T01:00:00.000Z",
    }],
    completedSubjects: [],
    createdAt: "2026-07-29T01:00:00.000Z",
    updatedAt: "2026-07-29T01:00:00.000Z",
  };
}

function report(completed = false) {
  return {
    id: ids.report,
    assignmentId: ids.assignment,
    ageGroupId: ids.age,
    locationId: 1,
    assignmentDate: "2026-07-29",
    assignmentStartTime: "17:30",
    assignmentEndTime: "18:30",
    locationName: "Fictional Boca Park",
    status: completed ? "completed" : "open",
    outcome: completed ? "contact_activity" : null,
    contactCount: 1,
    activityCount: 0,
    version: completed ? 2 : 1,
    memberIds: [ids.user, ids.partner],
    contacts: [{ id: ids.contact, name: "Fictional Jordan" }],
    completedAt: completed ? "2026-07-29T03:00:00.000Z" : null,
    createdAt: "2026-07-29T01:00:00.000Z",
    updatedAt: "2026-07-29T01:00:00.000Z",
  };
}

export async function installCompanionFixture(page, {
  state = "primary",
  completedReport = false,
} = {}) {
  await page.addInitScript(() => {
    const FixedDate = class extends Date {
      constructor(...args) {
        super(...(args.length ? args : ["2026-07-29T17:00:00.000Z"]));
      }
      static now() {
        return new Date("2026-07-29T17:00:00.000Z").valueOf();
      }
    };
    window.Date = FixedDate;
  });

  await page.route("**/api/directory", (route) => route.fulfill(response({
    clusters: [{
      name: "West",
      locations: [{ id: 1, name: "Fictional Boca Park", address: "Fictional address", active: true }],
    }],
  })));

  await page.route("**/api/partner/**", async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (state === "loading") return new Promise(() => {});
    if (state === "error" && path === "/api/partner/contacts") {
      return route.fulfill(response({ error: "Fictional connection failure" }, 503));
    }
    if (path === "/api/partner/me") {
      return route.fulfill(response({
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
          canScheduleAgeGroupIds: [],
          canPublishAgeGroupIds: [],
          companionEnabled: true,
        },
      }));
    }
    if (path === "/api/partner/organization") {
      return route.fulfill(response({
        ageGroups: [{
          id: ids.age,
          name: "Male Young Adults",
          groups: [{ id: ids.group, name: "Pilot Group" }],
        }],
      }));
    }
    if (path === "/api/partner/members") {
      return route.fulfill(response({
        members: [
          { id: ids.user, displayName: "Samuel", group: { id: ids.group, name: "Pilot Group" } },
          { id: ids.partner, displayName: "Mateo", group: { id: ids.group, name: "Pilot Group" } },
        ],
      }));
    }
    if (path === "/api/partner/calendar") {
      const rows = [ids.user, ids.partner].flatMap((memberId) =>
        ["17:00", "17:30", "18:00"].map((slot) => ({
          memberId,
          date: "2026-07-29",
          slot,
          status: "available",
        })),
      );
      return route.fulfill(response({
        availability: rows,
        notifications: [],
        assignments: state === "empty" ? [] : [{
          id: ids.assignment,
          version: 1,
          date: "2026-07-29",
          startTime: "17:30",
          endTime: "18:30",
          status: "published",
          origin: "leader",
          leaderReviewStatus: "confirmed",
          location: { id: 1, name: "Fictional Boca Park", address: "Fictional address" },
          members: [
            {
              id: ids.user,
              displayName: "Samuel",
              group: { id: ids.group, name: "Pilot Group" },
              confirmationStatus: "confirmed",
              confirmationVersion: 1,
            },
            {
              id: ids.partner,
              displayName: "Mateo",
              group: { id: ids.group, name: "Pilot Group" },
              confirmationStatus: "confirmed",
              confirmationVersion: 1,
            },
          ],
        }],
      }));
    }
    if (path === "/api/partner/availability/confirm") {
      return route.fulfill(response({
        confirmed: true,
        requiresWeeklyConfirmation: false,
        slots: [],
      }));
    }
    if (path === "/api/partner/ministry/dashboard") {
      return route.fulfill(response({
        overdueFollowUps: state === "empty" ? [] : [contact()],
        upcomingStudies: [],
      }));
    }
    if (path === "/api/partner/contacts" && request.method() === "GET") {
      return route.fulfill(response({
        contacts: state === "empty" ? [] : [contact()],
      }));
    }
    if (path === `/api/partner/contacts/${ids.contact}` && request.method() === "GET") {
      return route.fulfill(response({ contact: contact() }));
    }
    if (path === `/api/partner/assignments/${ids.assignment}/report`) {
      const current = report(completedReport || state === "success");
      if (request.method() === "GET") {
        return route.fulfill(response({ report: current, assignment: current }));
      }
      return route.fulfill(response({ report: report(true) }));
    }
    return route.fulfill(response({}));
  });
}

export { ids };
