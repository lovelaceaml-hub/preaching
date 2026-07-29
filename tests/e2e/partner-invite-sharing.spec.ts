import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page, type Route } from "@playwright/test";

async function json(route: Route, value: unknown, status = 200) {
  await route.fulfill({
    status,
    contentType: "application/json",
    body: JSON.stringify(value),
  });
}

async function mockManagementApi(
  page: Page,
  options: { inviteStatus?: "pending" | "setting_up"; existingLeader?: boolean; viewerHasUnit?: boolean; staleArchive?: boolean; missingInviteTitle?: boolean } = {},
) {
  let archiveCommitAttempted = false;
  await page.route("**/api/partner/**", async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (path === "/api/partner/me") {
      return json(route, {
        user: {
          id: "usr_11111111111111111111111111111111",
          displayName: "Pilot Administrator",
          username: "pilot.admin",
        },
        memberships: [{
          id: "mem_11111111111111111111111111111111",
          role: "group_leader",
          ageGroupId: "age_11111111111111111111111111111111",
          groupId: "grp_11111111111111111111111111111111",
          unitId: options.viewerHasUnit ? "unt_11111111111111111111111111111111" : null,
        }],
        globalRoles: ["app_admin"],
        scopes: {
          isAppAdmin: true,
          managedGroupIds: ["grp_11111111111111111111111111111111"],
          managedUnitIds: [],
          canScheduleAgeGroupIds: ["age_11111111111111111111111111111111"],
          canPublishAgeGroupIds: ["age_11111111111111111111111111111111"],
        },
      });
    }
    if (path === "/api/partner/organization") {
      return json(route, {
        ageGroups: [{
          id: "age_11111111111111111111111111111111",
          name: "Male Young Adults",
          archived: false,
          groups: [{
            id: "grp_11111111111111111111111111111111",
            name: "Group 1",
            archived: false,
            leader: options.existingLeader ? {
              id: "usr_22222222222222222222222222222222",
              displayName: "Current Leader",
              appointmentId: "apt_22222222222222222222222222222222",
            } : null,
            units: [{
              id: "unt_11111111111111111111111111111111",
              name: "Unit A",
              archived: false,
            }],
          }],
        }],
      });
    }
    if (path === "/api/partner/members") return json(route, { members: [] });
    if (path === "/api/partner/join-applications" && request.method() === "GET") {
      return json(route, { applications: [] });
    }
    if (path === "/api/partner/invitations" && request.method() === "GET") {
      return json(route, {
        invitations: options.inviteStatus ? [{
          id: "inv_22222222222222222222222222222222",
          role: "member",
          placement: {
            ageGroup: { id: "age_11111111111111111111111111111111", name: "Male Young Adults" },
            group: { id: "grp_11111111111111111111111111111111", name: "Group 1" },
            unit: null,
          },
          recipientLabel: "Setup Member",
          ...(options.missingInviteTitle ? {} : { recipientTitle: "brother" }),
          status: options.inviteStatus,
          createdAt: "2026-07-28T12:00:00.000Z",
          expiresAt: "2026-07-31T12:00:00.000Z",
        }] : [],
      });
    }
    if (path === "/api/partner/invitations" && request.method() === "POST") {
      return json(route, {
        invitation: {
          id: "inv_11111111111111111111111111111111",
          role: "member",
          ageGroupId: "age_11111111111111111111111111111111",
          groupId: "grp_11111111111111111111111111111111",
          unitId: null,
          expiresAt: "2026-07-31T12:00:00.000Z",
          recipientLabel: "Jordan Member",
        },
        acceptPath: "/partner/join/private-test-token",
      }, 201);
    }
    if (path === "/api/partner/invitations/inv_22222222222222222222222222222222/resend") {
      return json(route, {
        invitation: {
          id: "inv_33333333333333333333333333333333",
          role: "member",
          ageGroupId: "age_11111111111111111111111111111111",
          groupId: "grp_11111111111111111111111111111111",
          unitId: null,
          expiresAt: "2026-07-31T12:00:00.000Z",
          recipientLabel: "Setup Member",
        },
        acceptPath: "/partner/join/replacement-private-token",
      }, 201);
    }
    if (path === "/api/partner/organization/archive/preview") {
      return json(route, options.staleArchive && archiveCommitAttempted ? {
        canArchive: false,
        emptyDescendants: [],
        blockers: [{
          kind: "invitations",
          count: 1,
          message: "Revoke or complete pending invitations first.",
          action: "review_invitations",
        }],
      } : {
        canArchive: true,
        emptyDescendants: [{
          type: "unit",
          id: "unt_11111111111111111111111111111111",
          name: "Unit A",
        }],
        blockers: [],
      });
    }
    if (path === "/api/partner/organization/archive" && request.method() === "POST") {
      archiveCommitAttempted = true;
      return options.staleArchive
        ? json(route, { error: { code: "archive_blocked", message: "Review the people, leaders, or invitations shown before archiving." } }, 409)
        : json(route, { archived: true });
    }
    return json(route, {});
  });
}

test("retries PIN setup without consuming the invitation twice", async ({ page }) => {
  let acceptCalls = 0;
  let pinCalls = 0;
  await page.route("**/api/partner/**", async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (path === "/api/partner/invitations/private-test-token" && request.method() === "GET") {
      return json(route, {
        invitation: {
          role: "member",
          recipientTitle: "brother",
          ageGroupName: "Male Young Adults",
          groupName: "Group 1",
          unitName: "Unit A",
        },
      });
    }
    if (path.endsWith("/accept")) {
      acceptCalls += 1;
      return json(route, { enrollmentRequired: true }, 201);
    }
    if (path === "/api/partner/auth/pin/setup") {
      pinCalls += 1;
      return pinCalls === 1
        ? json(route, { error: { code: "weak_pin", message: "Choose a PIN that is harder to guess." } }, 400)
        : json(route, { authenticated: true, hasPin: true }, 201);
    }
    return json(route, {});
  });

  await page.goto("/partner/join/private-test-token");
  await page.getByLabel("Your full name").fill("Jordan Member");
  await page.getByLabel("Choose username").fill("jordan.member");
  await page.getByLabel("Choose six-digit PIN").fill("123456");
  await page.getByLabel("Confirm PIN").fill("123456");
  await page.getByRole("button", { name: "Accept invitation and save PIN" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "harder to guess" })).toBeVisible();

  await page.getByLabel("Choose six-digit PIN").fill("640275");
  await page.getByLabel("Confirm PIN").fill("640275");
  await page.getByRole("button", { name: "Accept invitation and save PIN" }).click();
  await expect(page.getByRole("heading", { name: "Your account is ready" })).toBeVisible();
  expect(acceptCalls).toBe(1);
  expect(pinCalls).toBe(2);
});

test("creates an invite without email and shares it through the device", async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "share", {
      configurable: true,
      value: async (value: ShareData) => {
        (window as typeof window & { __sharedInvite?: ShareData }).__sharedInvite = value;
      },
    });
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: {
        writeText: async (value: string) => {
          (window as typeof window & { __copiedInvite?: string }).__copiedInvite = value;
        },
      },
    });
  });
  await mockManagementApi(page);
  await page.goto("/partner/manage");
  await page.getByRole("button", { name: "Invite person" }).click();
  await page.getByRole("button", { name: "Create invitation" }).click();

  const createDialog = page.getByRole("dialog", { name: "Create invitation" });
  await expect(createDialog).toContainText("Contact details are optional");
  await expect(createDialog.getByLabel("Email (optional)")).toBeVisible();
  await expect(createDialog.getByLabel("Phone (optional)")).toBeVisible();
  await createDialog.getByLabel("Title").selectOption("brother");
  await createDialog.getByLabel("Recipient name").fill("Jordan Member");
  await createDialog.getByRole("button", { name: "Create invite link" }).click();

  const shareDialog = page.getByRole("dialog", { name: "Private invitation ready" });
  await expect(shareDialog).toContainText("text, Signal, WhatsApp");
  await expect(shareDialog).toContainText("/partner/join/private-test-token");
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);

  await shareDialog.getByRole("button", { name: "Share invitation" }).click();
  const shared = await page.evaluate(() =>
    (window as typeof window & { __sharedInvite?: ShareData }).__sharedInvite);
  expect(shared).toMatchObject({
    title: "Preaching Companion invitation",
    url: "http://localhost:3212/partner/join/private-test-token",
  });
  expect(shared?.text).toContain("Jordan Member");

  await shareDialog.getByRole("button", { name: "Copy link" }).click();
  await expect(shareDialog.getByRole("status")).toContainText("Invitation link copied");
  const copied = await page.evaluate(() =>
    (window as typeof window & { __copiedInvite?: string }).__copiedInvite);
  expect(copied).toBe("http://localhost:3212/partner/join/private-test-token");
});

test("invites a new group leader by private link without email", async ({ page }) => {
  await mockManagementApi(page, { viewerHasUnit: true });
  await page.goto("/partner/manage");
  await page
    .getByRole("navigation", { name: "Organization sections" })
    .getByRole("button", { name: "Structure" })
    .click();
  await page.getByRole("button", { name: "Edit leader" }).first().click();

  const leaderDialog = page.getByRole("dialog", { name: "Add group leader" });
  await expect(leaderDialog).toContainText("There are no eligible active members");
  await leaderDialog.getByRole("button", { name: "Invite new leader" }).click();

  const inviteDialog = page.getByRole("dialog", { name: "Invite group leader" });
  await expect(inviteDialog).toContainText("Contact details are optional");
  await expect(inviteDialog.getByLabel("Email (optional)")).toBeVisible();
  await expect(inviteDialog.getByLabel("Phone (optional)")).toBeVisible();
  await inviteDialog.getByLabel("Title").selectOption("brother");
  await inviteDialog.getByLabel("Recipient name").fill("Jordan Leader");

  const requestPromise = page.waitForRequest((request) =>
    request.url().endsWith("/api/partner/invitations") && request.method() === "POST");
  await inviteDialog.getByRole("button", { name: "Create invite link" }).click();
  const request = await requestPromise;
  const body = request.postDataJSON();
  expect(body).toMatchObject({
    recipientLabel: "Jordan Leader",
    recipientTitle: "brother",
    role: "group_leader",
    ageGroupId: "age_11111111111111111111111111111111",
    groupId: "grp_11111111111111111111111111111111",
  });
  expect(body).not.toHaveProperty("email");
  expect(body).not.toHaveProperty("intendedRecipient");
  expect(body).not.toHaveProperty("unitId");

  await expect(page.getByRole("dialog", { name: "Private invitation ready" })).toContainText(
    "/partner/join/private-test-token",
  );
});

test("keeps the current leader active while a no-email replacement invite is accepted", async ({ page }) => {
  await mockManagementApi(page, { existingLeader: true });
  await page.goto("/partner/manage");
  await page
    .getByRole("navigation", { name: "Organization sections" })
    .getByRole("button", { name: "Structure" })
    .click();
  await page.getByRole("button", { name: "Edit leader" }).first().click();
  await page.getByRole("dialog", { name: "Edit group leader" })
    .getByRole("button", { name: "Invite new leader" })
    .click();

  const inviteDialog = page.getByRole("dialog", { name: "Invite group leader" });
  await expect(inviteDialog).toContainText(
    "Current Leader stays active until the invited replacement completes PIN setup",
  );
  await inviteDialog.getByLabel("Title").selectOption("brother");
  await inviteDialog.getByLabel("Recipient name").fill("Replacement Leader");

  const requestPromise = page.waitForRequest((request) =>
    request.url().endsWith("/api/partner/invitations") && request.method() === "POST");
  await inviteDialog.getByRole("button", { name: "Create invite link" }).click();
  const request = await requestPromise;
  expect(request.postDataJSON()).toMatchObject({
    recipientLabel: "Replacement Leader",
    recipientTitle: "brother",
    role: "group_leader",
    replacementForAppointmentId: "apt_22222222222222222222222222222222",
  });
});

test("warns before replacing a link when PIN setup is in progress", async ({ page }) => {
  await mockManagementApi(page, { inviteStatus: "setting_up" });
  await page.goto("/partner/manage");
  await page
    .getByRole("navigation", { name: "Organization sections" })
    .getByRole("button", { name: /^Invitations/ })
    .click();
  await page.getByRole("button", { name: "Replace link" }).click();

  const confirmation = page.getByRole("dialog", { name: "Replace invitation link?" });
  await expect(confirmation).toContainText("started PIN setup");
  await expect(confirmation).toContainText("must begin again");

  const request = page.waitForRequest((candidate) =>
    candidate.url().endsWith("/api/partner/invitations/inv_22222222222222222222222222222222/resend") &&
    candidate.method() === "POST");
  await confirmation.getByRole("button", { name: "Replace link" }).click();
  await request;

  const shareDialog = page.getByRole("dialog", { name: "Private invitation ready" });
  await expect(shareDialog).toContainText("/partner/join/replacement-private-token");
});

test("repairs a pre-title invitation before replacing its link", async ({ page }) => {
  await mockManagementApi(page, { inviteStatus: "pending", missingInviteTitle: true });
  await page.goto("/partner/manage");
  await page
    .getByRole("navigation", { name: "Organization sections" })
    .getByRole("button", { name: /^Invitations/ })
    .click();
  await page.getByRole("button", { name: "Replace link" }).click();

  const repair = page.getByRole("dialog", { name: "Choose title before replacing" });
  await expect(repair).toContainText("created before titles were required");
  await repair.getByLabel("Member title").selectOption("elder");
  const requestPromise = page.waitForRequest((request) =>
    request.url().endsWith("/api/partner/invitations/inv_22222222222222222222222222222222/resend") &&
    request.method() === "POST");
  await repair.getByRole("button", { name: "Replace with titled link" }).click();
  expect((await requestPromise).postDataJSON()).toEqual({ recipientTitle: "elder" });
  await expect(page.getByRole("dialog", { name: "Private invitation ready" }))
    .toContainText("/partner/join/replacement-private-token");
});

test("keeps a stale archive 409 visible inside the archive dialog", async ({ page }) => {
  await mockManagementApi(page, { staleArchive: true });
  await page.goto("/partner/manage");
  await page
    .getByRole("navigation", { name: "Organization sections" })
    .getByRole("button", { name: "Structure" })
    .click();
  const groupCard = page.getByRole("article").filter({ hasText: "Group 1" });
  await groupCard.getByRole("button", { name: "Archive" }).first().click();

  const dialog = page.getByRole("dialog", { name: "Archive Group 1?" });
  await expect(dialog).toContainText("Ready to archive");
  await expect(dialog).toContainText("Unit A");
  await dialog.getByRole("button", { name: "Archive group" }).click();

  await expect(dialog.getByRole("alert")).toContainText("Review the people, leaders, or invitations");
  await expect(dialog).toContainText("Archive is blocked");
  await expect(dialog.getByRole("button", { name: "Review invitations" })).toBeVisible();
});

test("creates multiple groups with units once and shows immediate progress", async ({ page }) => {
  await mockManagementApi(page);
  let createCalls = 0;
  let requestBody: Record<string, unknown> | null = null;
  await page.route("**/api/partner/organization/bulk", async (route) => {
    createCalls += 1;
    requestBody = route.request().postDataJSON() as Record<string, unknown>;
    await new Promise((resolve) => setTimeout(resolve, 400));
    await json(route, {
      type: "group",
      groups: [
        {
          id: "grp_33333333333333333333333333333333",
          name: "Group 2",
          units: [
            { id: "unt_33333333333333333333333333333333", name: "Unit A" },
            { id: "unt_44444444444444444444444444444444", name: "Unit B" },
          ],
        },
        {
          id: "grp_44444444444444444444444444444444",
          name: "Group 3",
          units: [
            { id: "unt_55555555555555555555555555555555", name: "Unit A" },
            { id: "unt_66666666666666666666666666666666", name: "Unit B" },
          ],
        },
      ],
    }, 201);
  });

  await page.goto("/partner/manage");
  await page
    .getByRole("navigation", { name: "Organization sections" })
    .getByRole("button", { name: "Structure" })
    .click();
  await page.getByRole("button", { name: "Add group" }).click();

  const dialog = page.getByRole("dialog", { name: "Add group" });
  await dialog.getByLabel("How many groups?").fill("2");
  await dialog.getByLabel("Units per group").fill("2");
  await expect(dialog.locator('input[value="Group 2"]')).toBeVisible();
  await expect(dialog.locator('input[value="Group 3"]')).toBeVisible();
  await expect(dialog.locator('input[value="Unit B"]')).toHaveCount(2);

  const create = dialog.getByRole("button", { name: "Add 2 groups" });
  await create.click();
  await expect(dialog.getByRole("button", { name: "Creating groups…" })).toBeDisabled();
  await expect(page.getByRole("status")).toContainText("2 groups added");
  expect(createCalls).toBe(1);
  expect(requestBody).toMatchObject({
    type: "group",
    ageGroupId: "age_11111111111111111111111111111111",
    groups: [
      { name: "Group 2", units: ["Unit A", "Unit B"] },
      { name: "Group 3", units: ["Unit A", "Unit B"] },
    ],
  });
});

test("creates a group and units inside an overlapping admin invitation", async ({ page }) => {
  await mockManagementApi(page);
  await page.route("**/api/partner/organization/bulk", (route) => json(route, {
    type: "group",
    groups: [{
      id: "grp_77777777777777777777777777777777",
      name: "Group 7",
      units: [
        { id: "unt_77777777777777777777777777777777", name: "Unit A" },
        { id: "unt_88888888888888888888888888888888", name: "Unit B" },
      ],
    }],
  }, 201));

  await page.goto("/partner/manage");
  await page.getByRole("button", { name: "Invite person" }).click();
  await page.getByRole("button", { name: "Create invitation" }).click();

  const dialog = page.getByRole("dialog", { name: "Create invitation" });
  await dialog.getByLabel("Title").selectOption("elder");
  await dialog.getByLabel("Recipient name").fill("Jordan Admin");
  await dialog.getByRole("button", { name: "Create new group" }).click();
  await dialog.getByLabel("New group name").fill("Group 7");
  await dialog.getByLabel("Units in this group").fill("2");
  await expect(dialog).toContainText("Unit A, Unit B");
  await dialog.getByRole("button", { name: "Create group" }).click();
  await dialog.getByRole("checkbox", { name: "Group leader" }).check();
  await dialog.getByRole("checkbox", { name: "Unit leader" }).check();
  await dialog.getByRole("checkbox", { name: "App administrator" }).check();

  const invitationRequest = page.waitForRequest((request) =>
    request.url().endsWith("/api/partner/invitations") && request.method() === "POST");
  await page.getByRole("dialog", { name: "Invite app administrator" })
    .getByRole("button", { name: "Create invite link" })
    .click();
  expect((await invitationRequest).postDataJSON()).toMatchObject({
    recipientLabel: "Jordan Admin",
    recipientTitle: "elder",
    role: "member",
    groupId: "grp_77777777777777777777777777777777",
    unitId: "unt_77777777777777777777777777777777",
    grantAppAdmin: true,
    grantGroupLeader: true,
    grantUnitLeader: true,
  });
});
