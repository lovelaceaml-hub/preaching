import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page, type Route } from "@playwright/test";

import { worshipPreviewWorkspace } from "../../src/lib/worship/preview-fixture";

async function expectNoCriticalAccessibilityIssues(page: Page) {
  const result = await new AxeBuilder({ page }).analyze();
  expect(
    result.violations.filter((violation) =>
      violation.impact === "critical" || violation.impact === "serious"),
  ).toEqual([]);
}

async function fulfillJson(route: Route, value: unknown, status = 200) {
  await route.fulfill({
    status,
    contentType: "application/json",
    body: JSON.stringify(value),
  });
}

async function openWorkspaceTool(
  page: Page,
  name:
    | "Roster"
    | "Invites & requests"
    | "Song plans"
    | "Settings"
    | "Administration"
    | "Availability",
) {
  const button = page.getByRole("button", { name, exact: true });
  if (!(await button.isVisible())) {
    await page.getByRole("button", { name: "Menu" }).click();
  }
  await button.click();
}

test("walks the approved coordinator service-to-publish journey", async ({ page }) => {
  await page.goto("/worship-preview?role=coordinator&screen=schedule");

  await expect(
    page.getByRole("heading", {
      name: "Saturday afternoon unfolds in four duties.",
    }),
  ).toBeVisible();
  await expectNoCriticalAccessibilityIssues(page);

  await page.getByRole("button", { name: "Assign", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Confirm the Worship roster" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Roster is current" }).click();

  await expect(
    page.getByRole("heading", { name: "Choose the closing prayer" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Continue to review" }).click();
  await expect(
    page.getByRole("heading", { name: "Read the service once more" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Publish service" }).click();
  await expect(
    page.getByRole("heading", { name: "Worship schedule published" }),
  ).toBeVisible();

  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
});

test("opens the next service, My Duties, Seen, confirmation, and change request", async ({
  page,
}) => {
  await page.goto("/worship-preview?role=member&screen=schedule");
  await expect(page.getByRole("heading", { name: "Worship Duty" })).toBeVisible();
  await expect(page.getByText("Next church service")).toBeVisible();
  const laterDuty = page.getByRole("button", { name: /Your next duty is later/ });
  await expect(laterDuty).toBeVisible();
  await laterDuty.click();
  await expect(page.getByRole("heading", { name: "Presider" })).toBeVisible();
  await expect(page.getByText("Seen", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Confirm I can serve" })).toBeVisible();
  await page.getByRole("button", { name: "Request a change" }).click();
  await expect(page.getByLabel("Reason")).toBeVisible();
  await expect(page.getByLabel(/Private note/)).toBeVisible();
  await expectNoCriticalAccessibilityIssues(page);
});

test("keeps the real coordinator roster workspace usable at phone and desktop widths", async ({
  page,
}, testInfo) => {
  await page.route("**/api/worship/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/api/worship/accommodations") {
      return fulfillJson(route, { accommodations: [] });
    }
    if (path === "/api/worship/unavailability") {
      return fulfillJson(route, []);
    }
    return fulfillJson(route, {});
  });
  await page.goto("/worship-preview?role=coordinator&screen=schedule&live=1");
  const rosterButton = page.getByRole("button", { name: "Roster", exact: true });
  if (!(await rosterButton.isVisible())) {
    await page.getByRole("button", { name: "Menu" }).click();
  }
  await rosterButton.click();

  await expect(
    page.getByRole("heading", {
      name: "Roster stays beside every assignment.",
    }),
  ).toBeVisible();
  await expect(page.getByLabel("Display name")).toBeVisible();
  await expect(page.getByLabel("CSV rows")).toBeVisible();
  await expect(page.getByLabel("Scheduling summary")).toBeVisible();
  await expectNoCriticalAccessibilityIssues(page);

  if (testInfo.project.name.includes("phone")) {
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth,
      ),
    ).toBe(true);
  }
});

test("creates an unpublished Auto Assign draft from an explicit service checklist", async ({ page }) => {
  let assignmentBody: Record<string, unknown> | null = null;
  await page.route("**/api/worship/**", async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (path === "/api/worship/assignments/draft" && request.method() === "POST") {
      assignmentBody = request.postDataJSON() as Record<string, unknown>;
      return fulfillJson(route, { savedIds: ["wasg_preview_auto"] }, 201);
    }
    if (path.endsWith("/workspace") && request.method() === "GET") {
      return fulfillJson(route, worshipPreviewWorkspace);
    }
    return fulfillJson(route, {});
  });

  await page.goto("/worship-preview?role=coordinator&screen=schedule&live=1");
  await page.getByRole("button", { name: "Assign", exact: true }).click();
  await page.getByRole("button", { name: "Auto Assign" }).click();
  await expect(page.getByText("Balanced rotation", { exact: true })).toBeVisible();
  await expect(page.getByText(/Select each incomplete service/)).toBeVisible();
  const serviceChoices = page.getByRole("checkbox");
  await expect(serviceChoices.first()).toBeChecked();
  await serviceChoices.last().uncheck();
  await page.getByRole("button", { name: "Create automatic draft" }).click();

  await expect(
    page.getByRole("heading", { name: "Read the service once more" }),
  ).toBeVisible();
  expect(assignmentBody).toMatchObject({
    departmentId: worshipPreviewWorkspace.department.id,
    mode: "auto_balanced",
    serviceIds: ["wsvc_sat_am", "wsvc_sat_pm"],
  });
});

test("recovers the automatic service checklist after reload", async ({ page }) => {
  await page.route("**/api/worship/**", async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (path.endsWith("/workspace") && request.method() === "GET") {
      return fulfillJson(route, worshipPreviewWorkspace);
    }
    return fulfillJson(route, {});
  });
  await page.goto("/worship-preview?role=coordinator&screen=schedule&live=1");
  await page.getByRole("button", { name: "Assign", exact: true }).click();
  await page.getByRole("button", { name: "Auto Assign" }).click();
  const choices = page.getByRole("checkbox");
  await choices.last().uncheck();
  await expect.poll(() => page.evaluate(() =>
    [...Array(window.localStorage.length)].map((_, index) => window.localStorage.key(index))
      .some((key) => key?.startsWith("lv-zion-worship-assignment-draft:")),
  )).toBe(true);

  await page.reload();
  await page.getByRole("button", { name: "Assign", exact: true }).click();
  await expect(page.getByText("Unsaved assignment choices recovered")).toBeVisible();
  await expect(page.getByRole("checkbox").last()).not.toBeChecked();
  await page.getByRole("button", { name: "Resume" }).click();
});

test("offers a preselected invitation for each unlinked publish assignee", async ({ page }) => {
  await page.route("**/api/worship/**", async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (path.endsWith("/workspace") && request.method() === "GET") {
      return fulfillJson(route, worshipPreviewWorkspace);
    }
    if (path.endsWith("/publish-preview") && request.method() === "GET") {
      return fulfillJson(route, {
        departmentId: "wdep_preview",
        expectedRevision: "preview-revision-18",
        previewToken: "preview-token-with-enough-characters",
        assignmentCount: 4,
        serviceCount: 1,
        affectedServices: [{
          id: "wsvc_sat_pm",
          serviceDate: "2026-08-15",
          name: "Afternoon service",
          localStartTime: "14:30:00",
        }],
        gapCount: 1,
        unlinkedCount: 1,
        unlinkedAssignees: [{ rosterEntryId: "wros_jordan", displayName: "Jordan Ellis" }],
        warningsRequireAcknowledgement: true,
        changes: [],
      });
    }
    if (path === "/api/worship/invitations") return fulfillJson(route, { invitations: [] });
    if (path.endsWith("/change-requests")) return fulfillJson(route, []);
    if (path === "/api/worship/access-requests") return fulfillJson(route, { requests: [] });
    return fulfillJson(route, {});
  });

  await page.goto("/worship-preview?role=coordinator&screen=schedule&live=1");
  await page.getByRole("button", { name: "Preview review" }).click();
  await expect(page.getByText("Jordan Ellis has no linked account")).toBeVisible();
  await page.getByRole("button", { name: "Create invitation" }).click();
  await expect(page.getByRole("heading", { name: "Invite the roster, then close every request." })).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Create invitation" }).locator("..").getByRole("combobox"),
  ).toHaveValue("wros_jordan");
});

test("edits the exact duty slot selected by the coordinator", async ({ page }) => {
  let assignmentBody: Record<string, unknown> | null = null;
  await page.route("**/api/worship/**", async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (path === "/api/worship/assignments/draft" && request.method() === "POST") {
      assignmentBody = request.postDataJSON() as Record<string, unknown>;
      return fulfillJson(route, { assignmentIds: ["wasg_presider_edit"] });
    }
    if (path.endsWith("/workspace") && request.method() === "GET") {
      return fulfillJson(route, worshipPreviewWorkspace);
    }
    return fulfillJson(route, {});
  });

  await page.goto("/worship-preview?role=coordinator&screen=schedule&live=1");
  await page
    .getByRole("article")
    .filter({ hasText: "Presider" })
    .getByRole("button", { name: "Edit" })
    .click();
  await expect(
    page.getByRole("heading", { name: "Choose the Presider" }),
  ).toBeVisible();
  await page
    .getByRole("radio", { name: /Jordan Ellis/ })
    .check();
  await page.getByRole("button", { name: /Save draft/ }).click();

  expect(assignmentBody).toMatchObject({
    departmentId: "wdep_preview",
    mode: "manual",
    assignments: [
      {
        serviceId: "wsvc_sat_pm",
        dutyRoleId: "wrole_presider",
        rosterEntryId: "wros_jordan",
        position: 1,
      },
    ],
  });
});

test("switches between departments without crossing coordinator data", async ({
  page,
}, testInfo) => {
  const requestedWorkspaces: string[] = [];
  await page.route("**/api/worship/**", async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (path.endsWith("/workspace") && request.method() === "GET") {
      requestedWorkspaces.push(path);
      return fulfillJson(route, {
        ...worshipPreviewWorkspace,
        department: {
          ...worshipPreviewWorkspace.department,
          id: "wdep_audio",
          name: "Audio and Video",
        },
      });
    }
    return fulfillJson(route, {});
  });

  await page.goto(
    "/worship-preview?role=coordinator&screen=schedule&live=1&multi=1",
  );
  const department = page.getByRole("combobox", {
    name: "Department",
    exact: true,
  });
  if (testInfo.project.name.includes("phone")) {
    await page.getByRole("button", { name: "Menu" }).click();
  }
  await expect(department).toBeVisible();
  await department.selectOption("wdep_audio");
  if (!testInfo.project.name.includes("phone")) {
    await expect(department).toHaveValue("wdep_audio");
  }
  await expect(
    page.getByText("Saturday, August 15 · Audio and Video"),
  ).toBeVisible();
  await expect
    .poll(() => requestedWorkspaces)
    .toContain("/api/worship/departments/wdep_audio/workspace");
});

test("saves department defaults and encrypted scheduling instructions", async ({
  page,
}) => {
  let settingsBody: Record<string, unknown> | null = null;
  let resourceBody: Record<string, unknown> | null = null;
  let compatibleBody: Record<string, unknown> | null = null;
  await page.route("**/api/worship/**", async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (path.endsWith("/settings") && request.method() === "GET") {
      return fulfillJson(route, {
        departmentId: worshipPreviewWorkspace.department.id,
        defaultAssignmentMode: "manual",
        autoAssignStrategy: "balanced",
        instructions: "Keep the roster current.",
      });
    }
    if (path.endsWith("/settings") && request.method() === "PUT") {
      settingsBody = request.postDataJSON() as Record<string, unknown>;
      return fulfillJson(route, settingsBody);
    }
    if (path.endsWith("/resource-links") && request.method() === "GET") {
      return fulfillJson(route, []);
    }
    if (path.endsWith("/resource-links") && request.method() === "POST") {
      resourceBody = request.postDataJSON() as Record<string, unknown>;
      return fulfillJson(route, {
        id: "wres_preview",
        departmentId: worshipPreviewWorkspace.department.id,
        resourceType: "google_doc",
        ...resourceBody,
      }, 201);
    }
    if (path.endsWith("/compatible-roles") && request.method() === "GET") {
      return fulfillJson(route, []);
    }
    if (path.endsWith("/compatible-roles") && request.method() === "PUT") {
      compatibleBody = request.postDataJSON() as Record<string, unknown>;
      return fulfillJson(route, {
        departmentId: worshipPreviewWorkspace.department.id,
        pairs: compatibleBody.pairs,
      });
    }
    if (path.endsWith("/workspace") && request.method() === "GET") {
      return fulfillJson(route, {
        ...worshipPreviewWorkspace,
        department: {
          ...worshipPreviewWorkspace.department,
          defaultAssignmentMode: "auto",
          autoAssignStrategy: "fixed",
        },
      });
    }
    return fulfillJson(route, {});
  });

  await page.goto("/worship-preview?role=coordinator&screen=schedule&live=1");
  await openWorkspaceTool(page, "Settings");
  await page.getByRole("radio", { name: /Auto Assign/ }).check();
  await page.getByLabel("Auto Assign strategy").selectOption("fixed");
  await page
    .getByLabel("Department scheduling instructions")
    .fill("Keep the roster current and honor all recorded accommodations.");
  await page.getByRole("button", { name: "Save settings" }).click();

  await expect(
    page.getByText("Department settings and encrypted instructions saved."),
  ).toBeVisible();
  await page.getByLabel("Link label").fill("Department procedures");
  await page
    .getByLabel("Google Docs, Sheets, or Drive URL")
    .fill("https://docs.google.com/document/d/example/edit");
  await page.getByRole("button", { name: "Add department link" }).click();
  await expect(
    page.getByText("Department Google link saved. The app stores the link only and never parses it."),
  ).toBeVisible();
  await page.getByRole("button", { name: "Add compatible pair" }).click();
  await page.getByRole("button", { name: "Save compatible pairs" }).click();
  await expect(
    page.getByText("Compatible same-service duty pairs saved."),
  ).toBeVisible();
  expect(settingsBody).toMatchObject({
    defaultAssignmentMode: "auto",
    autoAssignStrategy: "fixed",
    instructions:
      "Keep the roster current and honor all recorded accommodations.",
  });
  expect(resourceBody).toEqual({
    label: "Department procedures",
    url: "https://docs.google.com/document/d/example/edit",
  });
  expect(compatibleBody).toEqual({
    pairs: [
      {
        firstRoleId: "wrole_opening",
        secondRoleId: "wrole_presider",
      },
    ],
  });
});

test("creates a roster-linked invite and approves a saved replacement", async ({
  page,
}) => {
  let inviteBody: Record<string, unknown> | null = null;
  let replacementBody: Record<string, unknown> | null = null;
  let approvedBody: Record<string, unknown> | null = null;
  let requestPending = true;
  await page.route("**/api/worship/**", async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (path === "/api/worship/invitations" && request.method() === "GET") {
      return fulfillJson(route, { invitations: [] });
    }
    if (path === "/api/worship/invitations" && request.method() === "POST") {
      inviteBody = request.postDataJSON() as Record<string, unknown>;
      return fulfillJson(route, {
        invitation: {
          id: "win_preview",
          path: "/worship/join#private-preview-token",
          expiresAt: "2026-08-05T12:00:00.000Z",
          role: "member",
        },
      }, 201);
    }
    if (path.endsWith("/change-requests") && request.method() === "GET") {
      return fulfillJson(
        route,
        requestPending
          ? [
              {
                id: "wcrq_preview",
                assignmentId: "wasg_member_presider",
                replacementAssignmentId: null,
                state: "pending",
                reason: "I will be out of town.",
                memberDisplayName: "Alexis Reed",
                serviceId: "wsvc_sat_pm",
                serviceDate: "2026-08-15",
                localStartTime: "14:30:00",
                dutyRoleId: "wrole_presider",
                roleName: "Presider",
                position: 1,
                requestedAt: "2026-08-01T12:00:00.000Z",
                reviewedAt: null,
              },
            ]
          : [],
      );
    }
    if (path === "/api/worship/assignments/draft" && request.method() === "POST") {
      replacementBody = request.postDataJSON() as Record<string, unknown>;
      return fulfillJson(route, { assignmentIds: ["wasg_replacement"] });
    }
    if (path.endsWith("/approve") && request.method() === "POST") {
      approvedBody = request.postDataJSON() as Record<string, unknown>;
      requestPending = false;
      return fulfillJson(route, {
        id: "wcrq_preview",
        state: "approved",
        replacementAssignmentId: "wasg_replacement",
        requiresRepublish: true,
      });
    }
    if (path.endsWith("/workspace") && request.method() === "GET") {
      return fulfillJson(route, worshipPreviewWorkspace);
    }
    return fulfillJson(route, {});
  });

  await page.goto("/worship-preview?role=coordinator&screen=schedule&live=1");
  await openWorkspaceTool(page, "Invites & requests");
  const createInviteButton = page.getByRole("button", { name: "Create invitation" });
  await createInviteButton.locator("..").getByRole("combobox").selectOption("wros_jordan");
  await createInviteButton.click();
  await expect(page.getByLabel("Private invitation link")).toHaveValue(
    /\/worship\/join#private-preview-token$/,
  );
  expect(inviteBody).toMatchObject({
    departmentId: worshipPreviewWorkspace.department.id,
    role: "member",
    rosterEntryId: "wros_jordan",
  });

  await page.getByLabel("Replacement").selectOption("wros_morgan");
  await page.getByRole("button", { name: "Prepare replacement" }).click();
  await expect(
    page.getByText(/Replacement saved and approved as a draft/),
  ).toBeVisible();
  expect(replacementBody).toMatchObject({
    departmentId: worshipPreviewWorkspace.department.id,
    mode: "manual",
    assignments: [
      {
        serviceId: "wsvc_sat_pm",
        dutyRoleId: "wrole_presider",
        rosterEntryId: "wros_morgan",
        position: 1,
        replacesAssignmentId: "wasg_member_presider",
      },
    ],
  });
  expect(approvedBody).toEqual({
    replacementAssignmentId: "wasg_replacement",
    expectedRosterEntryId: "wros_morgan",
  });
  await expectNoCriticalAccessibilityIssues(page);
});

test("lets a member save an unavailable scheduling window", async ({ page }) => {
  await page.route("**/api/worship/**", async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (path === "/api/worship/unavailability" && request.method() === "GET") {
      return fulfillJson(route, []);
    }
    if (path === "/api/worship/unavailability" && request.method() === "POST") {
      return fulfillJson(route, {
        id: "wuna_preview",
        rosterEntryId: "wros_alexis",
        startsAt: "2026-08-20T07:00:00.000Z",
        endsAt: "2026-08-24T06:59:00.000Z",
      }, 201);
    }
    if (
      path === "/api/worship/unavailability-overrides" &&
      request.method() === "POST"
    ) {
      return fulfillJson(route, {
        id: "wuoc_preview",
        confirmedAt: "2026-08-01T12:00:00.000Z",
      }, 201);
    }
    return fulfillJson(route, {});
  });

  await page.goto("/worship-preview?role=member&screen=schedule&live=1");
  await page.getByRole("button", { name: "More", exact: true }).click();
  await page.getByRole("button", { name: "Unavailable dates" }).click();
  await page.getByLabel("First unavailable date").fill("2026-08-20");
  await page.getByLabel("Last unavailable date").fill("2026-08-23");
  await page.getByLabel("Repeat weekly").check();
  await page.getByLabel("Repeat through").fill("2026-09-17");
  await page
    .getByLabel("Private scheduling note")
    .fill("Travel; please do not schedule duties.");
  await page.getByRole("button", { name: "Save unavailable time" }).click();
  await expect(
    page.getByText("Unavailable dates saved. Auto Assign will treat them as a hard block."),
  ).toBeVisible();
  await expect(page.getByText(/weekly through 2026-09-17/)).toBeVisible();
  await page.getByRole("button", { name: "Confirm exception" }).click();
  await expect(
    page.getByText(
      "Duty exception confirmed. Your coordinator can now retry this exact assignment.",
    ),
  ).toBeVisible();
  await expectNoCriticalAccessibilityIssues(page);
});

test("keeps alert, calendar, and offline preview settings browser-local", async ({ page }) => {
  await page.goto("/worship-preview?role=member&screen=schedule");
  await page.getByRole("button", { name: "More", exact: true }).click();
  await page.getByRole("button", { name: "Turn on alerts" }).click();
  await expect(page.getByLabel("Assignments published or changed")).toBeChecked();
  await expect(page.getByLabel("Timed duty reminders")).toBeChecked();
  await expect(page.getByLabel("Change-request updates")).toBeChecked();
  await expect(page.getByLabel("Reminder timing")).toHaveValue("1440,120");
  await page.getByRole("button", { name: "Create private link" }).click();
  await expect(page.getByLabel("Copy this link now")).toHaveValue(/preview-private-token/);
  await page.getByLabel("Keep my next duties available offline").check();
  const offline = await page.evaluate(() =>
    JSON.parse(window.localStorage.getItem("lvzion:worship-preview:offline-own-duties:v1") ?? "[]"),
  );
  expect(offline.length).toBeGreaterThan(0);
  expect(offline[0]).toEqual(expect.objectContaining({ roleName: expect.any(String) }));
  expect(offline[0]).not.toHaveProperty("memberDisplayName");
  await expectNoCriticalAccessibilityIssues(page);
});

test("previews and creates a protected duty-role Sheet column", async ({ page }) => {
  let roleBody: Record<string, unknown> | null = null;
  await page.route("**/api/worship/**", async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (path === "/api/worship/duty-roles/preview" && request.method() === "GET") {
      return fulfillJson(route, {
        departmentId: "wdep_preview",
        expectedHeaderRevision: "header-revision-18",
        nextColumnNumber: 13,
        currentHeaders: ["service_date", "service_name"],
      });
    }
    if (path === "/api/worship/duty-roles" && request.method() === "POST") {
      roleBody = request.postDataJSON() as Record<string, unknown>;
      return fulfillJson(route, {
        id: "wrole_audio",
        sheetColumnKey: "wrole_audio",
        ...roleBody,
      }, 201);
    }
    return fulfillJson(route, {});
  });

  await page.goto(
    "/worship-preview?role=coordinator&screen=schedule&live=1&admin=1",
  );
  await openWorkspaceTool(page, "Administration");
  await page.getByLabel("Role name").fill("Audio support");
  await page.getByLabel("Positions per service").fill("2");
  await page.getByRole("button", { name: "Preview Sheet column" }).click();
  await expect(page.getByText(/Column 13/)).toBeVisible();
  await page
    .getByRole("button", { name: "Confirm and create role column" })
    .click();
  await expect(
    page.getByText("Role column created and verified in the Sheet. Refresh to load it."),
  ).toBeVisible();
  expect(roleBody).toMatchObject({
    departmentId: "wdep_preview",
    name: "Audio support",
    positionsPerService: 2,
    isPresider: false,
    expectedHeaderRevision: "header-revision-18",
  });
  await expectNoCriticalAccessibilityIssues(page);
});

test("reviews the guarded roster merge, verified backup, and anonymous usage", async ({ page }) => {
  let mergeBody: Record<string, unknown> | null = null;
  await page.route("**/api/worship/**", async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (path.endsWith("/roster") && request.method() === "GET") {
      return fulfillJson(route, [
        { id: "wros_survivor", displayName: "Sample Member A", userId: "usr_sample", active: true },
        { id: "wros_duplicate", displayName: "Sample Member A duplicate", userId: null, active: true },
      ]);
    }
    if (path.endsWith("/roster-merge/preview")) {
      return fulfillJson(route, {
        departmentId: "wdep_preview",
        expectedRevision: "sha256:reviewed",
        previewToken: "preview-token-for-reviewed-merge",
        survivor: { id: "wros_survivor", displayName: "Sample Member A", accountLinked: true, assignmentCount: 4, pastAssignmentCount: 3 },
        duplicate: { id: "wros_duplicate", displayName: "Sample Member A duplicate", accountLinked: false, assignmentCount: 1, pastAssignmentCount: 0 },
        sheetCells: [{ serviceDate: "2026-08-15", serviceName: "Sabbath service", beforeValue: "Sample Member A duplicate", afterValue: "Sample Member A" }],
      });
    }
    if (path.endsWith("/roster-merge") && request.method() === "POST") {
      mergeBody = request.postDataJSON() as Record<string, unknown>;
      return fulfillJson(route, { survivorId: "wros_survivor", archivedDuplicateId: "wros_duplicate", observedRevision: "sha256:merged" });
    }
    if (path.endsWith("/administration/backup")) {
      return fulfillJson(route, {
        completedAt: "2026-08-10T20:00:00.000Z",
        integrityHash: "a".repeat(64),
        destinationStatus: "google_drive_verified",
        tableCount: 24,
        rowCount: 120,
      });
    }
    if (path.endsWith("/administration/usage")) {
      return fulfillJson(route, [{ usageDate: "2026-08-10", opens: 12, uniqueSignedInUsers: 5, confirmations: 3, calendarSetups: 2, changeRequests: 1 }]);
    }
    return fulfillJson(route, {});
  });

  await page.goto("/worship-preview?role=coordinator&screen=schedule&live=1&admin=1");
  await openWorkspaceTool(page, "Administration");
  await page.getByRole("button", { name: "Load department roster" }).click();
  await page.getByRole("button", { name: "Preview assignments, history, links, and Sheet cells" }).click();
  await expect(page.getByText("Sample Member A duplicate → Sample Member A")).toBeVisible();
  await page.getByLabel("Required merge reason").fill("Confirmed duplicate roster entry");
  await page.getByRole("button", { name: "Confirm Sheet-first roster merge" }).click();
  expect(mergeBody).toMatchObject({
    survivorId: "wros_survivor",
    duplicateId: "wros_duplicate",
    expectedRevision: "sha256:reviewed",
    previewToken: "preview-token-for-reviewed-merge",
    reason: "Confirmed duplicate roster entry",
  });

  await page.getByRole("button", { name: "Create verified backup now" }).click();
  await expect(page.getByText("Google Drive verified")).toBeVisible();
  await page.getByRole("button", { name: "Load aggregate usage" }).click();
  await expect(page.getByText(/12 opens · 5 unique signed-in users/)).toBeVisible();
  await expectNoCriticalAccessibilityIssues(page);
});

test("reviews generated services and a canonical Sheet import", async ({ page }) => {
  let generatedBody: Record<string, unknown> | null = null;
  let writeBody: Record<string, unknown> | null = null;
  let importBody: Record<string, unknown> | null = null;
  await page.route("**/api/worship/**", async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (path === "/api/worship/services/generate" && request.method() === "POST") {
      generatedBody = request.postDataJSON() as Record<string, unknown>;
      return fulfillJson(route, {
        created: [
          {
            id: "wsvc_generated_tue",
            serviceDate: "2026-08-11",
            slot: "tuesday",
            name: "Tuesday service",
            localStartTime: "19:30",
            timeProfile: "seasonal",
            state: "draft",
          },
          {
            id: "wsvc_generated_sat",
            serviceDate: "2026-08-15",
            slot: "saturday_morning",
            name: "Saturday morning service",
            localStartTime: "10:00",
            timeProfile: "seasonal",
            state: "draft",
          },
        ],
        skipped: [],
      }, 201);
    }
    if (
      path === "/api/worship/services/sheet-preview" &&
      request.method() === "POST"
    ) {
      return fulfillJson(route, {
        expectedRevision: "sheet-revision-44",
        rows: [
          {
            serviceId: "wsvc_generated_tue",
            serviceDate: "2026-08-11",
            serviceSlot: "tuesday",
            serviceName: "Tuesday service",
            localStartTime: "19:30",
            version: 1,
            sheetRow: 21,
          },
          {
            serviceId: "wsvc_generated_sat",
            serviceDate: "2026-08-15",
            serviceSlot: "saturday_morning",
            serviceName: "Saturday morning service",
            localStartTime: "10:00",
            version: 1,
            sheetRow: 22,
          },
        ],
      });
    }
    if (
      path === "/api/worship/services/sheet-write" &&
      request.method() === "POST"
    ) {
      writeBody = request.postDataJSON() as Record<string, unknown>;
      return fulfillJson(route, {
        written: true,
        serviceIds: ["wsvc_generated_tue", "wsvc_generated_sat"],
        observedRevision: "sheet-revision-45",
      });
    }
    if (
      path === "/api/worship/services/import-preview" &&
      request.method() === "POST"
    ) {
      return fulfillJson(route, {
        expectedRevision: "sheet-revision-45",
        serviceCount: 8,
        assignmentCount: 12,
        departmentCount: 2,
        removedServiceCount: 0,
        errors: [],
        canApply: true,
      });
    }
    if (path === "/api/worship/services/import" && request.method() === "POST") {
      importBody = request.postDataJSON() as Record<string, unknown>;
      return fulfillJson(route, {
        imported: true,
        observedRevision: "sheet-revision-45",
        serviceCount: 8,
        assignmentCount: 12,
        removedServiceCount: 0,
      });
    }
    return fulfillJson(route, {});
  });

  await page.goto(
    "/worship-preview?role=coordinator&screen=schedule&live=1&admin=1",
  );
  await openWorkspaceTool(page, "Administration");
  await page.getByLabel("Start date").fill("2026-08-01");
  await page.getByLabel("End date (not included)").fill("2026-09-01");
  await page.getByLabel("Trumpets date").fill("2026-08-10");
  await page.getByLabel("Passover date").fill("2026-08-20");
  await page.getByRole("button", { name: "Generate service drafts" }).click();
  await page.getByRole("button", { name: "Preview 2 Sheet rows" }).click();
  await page
    .getByRole("button", { name: "Write and verify 2 Sheet rows" })
    .click();
  await expect(
    page.getByText("Generated service rows were written and verified in the master Sheet."),
  ).toBeVisible();

  await page.getByRole("button", { name: "Preview master Sheet import" }).click();
  await expect(page.getByText("8 services")).toBeVisible();
  await page
    .getByRole("button", { name: "Apply exact reviewed revision" })
    .click();
  await expect(
    page.getByText("Master Sheet import applied at the exact reviewed revision. Refresh to see it."),
  ).toBeVisible();

  expect(generatedBody).toMatchObject({
    startDate: "2026-08-01",
    endDateExclusive: "2026-09-01",
    seasonalWindows: [
      { trumpetsDate: "2026-08-10", passoverDate: "2026-08-20" },
    ],
  });
  expect(writeBody).toEqual({
    expectedRevision: "sheet-revision-44",
    serviceIds: ["wsvc_generated_tue", "wsvc_generated_sat"],
    reviewedVersions: [
      { serviceId: "wsvc_generated_tue", version: 1 },
      { serviceId: "wsvc_generated_sat", version: 1 },
    ],
  });
  expect(importBody).toEqual({ expectedRevision: "sheet-revision-45" });
  await expectNoCriticalAccessibilityIssues(page);
});

test("saves, finalizes, and reopens the Presider song plan", async ({ page }) => {
  let savedPlanBody: Record<string, unknown> | null = null;
  let visibilityBody: Record<string, unknown> | null = null;
  let finalized = false;
  let reopened = false;
  await page.route("**/api/worship/**", async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (
      path === "/api/worship/song-plans/wsvc_sat_pm" &&
      request.method() === "GET"
    ) {
      return fulfillJson(route, null);
    }
    if (
      path === "/api/worship/song-plans/wsvc_sat_pm" &&
      request.method() === "PUT"
    ) {
      savedPlanBody = request.postDataJSON() as Record<string, unknown>;
      return fulfillJson(route, {
        id: "wsng_11111111111111111111111111111111",
        serviceId: "wsvc_sat_pm",
        presiderAssignmentId: "wasg_presider",
        state: "draft",
        suggestionMode: "manual",
        visibilityMode: "worship_team",
        version: 1,
        finalizedAt: null,
        visibility: [],
        items: [
          {
            id: "wsni_11111111111111111111111111111111",
            position: 1,
            songKey: "song-1-opening-song",
            songTitle: "Opening Song",
            selectionSource: "manual",
          },
          {
            id: "wsni_22222222222222222222222222222222",
            position: 2,
            songKey: "song-2-closing-song",
            songTitle: "Closing Song",
            selectionSource: "manual",
          },
        ],
      });
    }
    if (path.endsWith("/finalize") && request.method() === "POST") {
      finalized = true;
      return fulfillJson(route, {
        id: "wsng_11111111111111111111111111111111",
        serviceId: "wsvc_sat_pm",
        state: "finalized",
        version: 2,
      });
    }
    if (path.endsWith("/reopen") && request.method() === "POST") {
      reopened = true;
      return fulfillJson(route, {
        id: "wsng_11111111111111111111111111111111",
        serviceId: "wsvc_sat_pm",
        state: "draft",
        version: 3,
      });
    }
    if (path.endsWith("/visibility") && request.method() === "PUT") {
      visibilityBody = request.postDataJSON() as Record<string, unknown>;
      return fulfillJson(route, {
        id: "wsng_11111111111111111111111111111111",
        visibilityMode: "custom",
        grants: visibilityBody.grants,
        version: 4,
      });
    }
    return fulfillJson(route, {});
  });

  await page.goto(
    "/worship-preview?role=coordinator&screen=schedule&live=1&admin=1",
  );
  await openWorkspaceTool(page, "Song plans");
  await page.getByLabel("Service").selectOption("wsvc_sat_pm");
  await page.getByRole("button", { name: "Open song plan" }).click();
  await page.getByLabel("Songs, one per line").fill("Opening Song\nClosing Song");
  await page
    .getByLabel("Coordinator assistance reason")
    .fill("Assisting the assigned Presider with the requested selections.");
  await page.getByRole("button", { name: "Save draft" }).click();
  await expect(page.getByText("Song plan draft saved.")).toBeVisible();
  await page.getByRole("button", { name: "Finalize plan" }).click();
  await expect(page.getByText("Song plan finalized.")).toBeVisible();
  await page.getByRole("button", { name: "Reopen plan" }).click();
  await expect(page.getByText("Song plan reopened for editing.")).toBeVisible();
  await page.getByRole("radio", { name: /Selected access/ }).check();
  await page
    .getByRole("checkbox", { name: "Worship department" })
    .check();
  await page.getByRole("button", { name: "Save visibility" }).click();
  await expect(page.getByText("Song-plan visibility saved.")).toBeVisible();

  expect(savedPlanBody).toMatchObject({
    presiderAssignmentId: "wasg_presider",
    suggestionMode: "manual",
    correctionReason:
      "Assisting the assigned Presider with the requested selections.",
  });
  expect(finalized).toBe(true);
  expect(reopened).toBe(true);
  expect(visibilityBody).toEqual({
    visibilityMode: "custom",
    grants: [{ subjectType: "department", subjectId: "wdep_preview" }],
  });
});

test("lets the assigned member Presider use real rule-based song suggestions", async ({
  page,
}) => {
  let savedPlanBody: Record<string, unknown> | null = null;
  await page.route("**/api/worship/**", async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (
      path === "/api/worship/song-plans/wsvc_sat_pm" &&
      request.method() === "GET"
    ) {
      return fulfillJson(route, null);
    }
    if (
      path.endsWith("/song-plans/wsvc_sat_pm/suggestions") &&
      request.method() === "POST"
    ) {
      return fulfillJson(route, {
        requestedMode: "rules",
        modeUsed: "rules",
        available: true,
        message: "Suggestions favor songs used least often in retained history.",
        suggestions: [
          {
            songKey: "001",
            songTitle: "001 · Holy and Honorable Day",
            category: "Festival",
            reason: "Not used in retained song history",
          },
          {
            songKey: "002",
            songTitle: "002 · Blessings on the Sabbath",
            category: "Festival",
            reason: "Not used in retained song history",
          },
        ],
      });
    }
    if (
      path === "/api/worship/song-plans/wsvc_sat_pm" &&
      request.method() === "PUT"
    ) {
      savedPlanBody = request.postDataJSON() as Record<string, unknown>;
      return fulfillJson(route, {
        id: "wsng_member",
        serviceId: "wsvc_sat_pm",
        presiderAssignmentId: "wasg_member_presider",
        state: "draft",
        suggestionMode: "rules",
        visibilityMode: "worship_team",
        version: 1,
        finalizedAt: null,
        visibility: [],
        items: [],
      });
    }
    return fulfillJson(route, {});
  });

  await page.goto("/worship-preview?role=member&screen=schedule&live=1");
  await page.getByRole("button", { name: "Songs", exact: true }).click();
  await page.getByRole("button", { name: "Open song plan" }).click();
  await expect(
    page.getByLabel("Coordinator assistance reason"),
  ).toHaveCount(0);
  await page.getByLabel("Selection source").selectOption("rules");
  await page
    .getByRole("button", { name: "Suggest least-used songs" })
    .click();
  await expect(page.getByLabel("Songs, one per line")).toHaveValue(
    "001 · Holy and Honorable Day\n002 · Blessings on the Sabbath",
  );
  await page.getByRole("button", { name: "Save draft" }).click();

  expect(savedPlanBody).toMatchObject({
    presiderAssignmentId: "wasg_member_presider",
    suggestionMode: "rules",
    items: [
      expect.objectContaining({ songKey: "001", selectionSource: "rules" }),
      expect.objectContaining({ songKey: "002", selectionSource: "rules" }),
    ],
  });
  expect(savedPlanBody).not.toHaveProperty("correctionReason");
  await expectNoCriticalAccessibilityIssues(page);
});
