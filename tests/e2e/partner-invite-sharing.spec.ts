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
  options: { inviteStatus?: "pending" | "setting_up"; existingLeader?: boolean; viewerHasUnit?: boolean } = {},
) {
  await page.route("**/api/partner/**", async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (path === "/api/partner/me") {
      return json(route, {
        user: {
          id: "usr_11111111111111111111111111111111",
          displayName: "Pilot Administrator",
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
    return json(route, {});
  });
}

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
  await expect(createDialog).toContainText("No email address is needed");
  await expect(createDialog.getByLabel(/email/i)).toHaveCount(0);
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
    title: "Preaching Partner invitation",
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
  await page.getByRole("button", { name: "Add leader" }).click();

  const leaderDialog = page.getByRole("dialog", { name: "Add group leader" });
  await expect(leaderDialog).toContainText("There are no active members");
  await leaderDialog.getByRole("button", { name: "Invite new leader" }).click();

  const inviteDialog = page.getByRole("dialog", { name: "Invite group leader" });
  await expect(inviteDialog).toContainText("No email address is needed");
  await expect(inviteDialog.getByLabel(/email/i)).toHaveCount(0);
  await inviteDialog.getByLabel("Recipient name").fill("Jordan Leader");

  const requestPromise = page.waitForRequest((request) =>
    request.url().endsWith("/api/partner/invitations") && request.method() === "POST");
  await inviteDialog.getByRole("button", { name: "Create invite link" }).click();
  const request = await requestPromise;
  const body = request.postDataJSON();
  expect(body).toMatchObject({
    recipientLabel: "Jordan Leader",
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
  await page.getByRole("button", { name: "Manage leader" }).click();
  await page.getByRole("dialog", { name: "Manage group leader" })
    .getByRole("button", { name: "Invite new leader" })
    .click();

  const inviteDialog = page.getByRole("dialog", { name: "Invite group leader" });
  await expect(inviteDialog).toContainText(
    "Current Leader stays active until the invited replacement finishes secure setup",
  );
  await inviteDialog.getByLabel("Recipient name").fill("Replacement Leader");

  const requestPromise = page.waitForRequest((request) =>
    request.url().endsWith("/api/partner/invitations") && request.method() === "POST");
  await inviteDialog.getByRole("button", { name: "Create invite link" }).click();
  const request = await requestPromise;
  expect(request.postDataJSON()).toMatchObject({
    recipientLabel: "Replacement Leader",
    role: "group_leader",
    replacementForAppointmentId: "apt_22222222222222222222222222222222",
  });
});

test("warns before replacing a link when passkey setup is in progress", async ({ page }) => {
  await mockManagementApi(page, { inviteStatus: "setting_up" });
  await page.goto("/partner/manage");
  await page
    .getByRole("navigation", { name: "Organization sections" })
    .getByRole("button", { name: /^Invitations/ })
    .click();
  await page.getByRole("button", { name: "Replace link" }).click();

  const confirmation = page.getByRole("dialog", { name: "Replace invitation link?" });
  await expect(confirmation).toContainText("started passkey setup");
  await expect(confirmation).toContainText("must begin again");

  const request = page.waitForRequest((candidate) =>
    candidate.url().endsWith("/api/partner/invitations/inv_22222222222222222222222222222222/resend") &&
    candidate.method() === "POST");
  await confirmation.getByRole("button", { name: "Replace link" }).click();
  await request;

  const shareDialog = page.getByRole("dialog", { name: "Private invitation ready" });
  await expect(shareDialog).toContainText("/partner/join/replacement-private-token");
});
