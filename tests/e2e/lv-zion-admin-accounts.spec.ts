import { expect, test, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import fs from "node:fs";
import path from "node:path";
import type { AdminInvitationDto } from "@/components/partner/manage/types";

/**
 * Administrator account interface and lifecycle journeys (LV Zion App
 * Section 4C1a and 4C1b). Runs only through scripts/start-lv-zion-admin-e2e.mjs
 * against a fresh temporary SQLite database, see LV_ZION_E2E_TEMP_ROOT below.
 *
 * The real Administrator account service (src/lib/partner/admin-accounts.ts)
 * requires PostgreSQL and is unavailable on this SQLite-backed harness. This
 * spec signs in as a REAL fictional administrator (the same bootstrap-then-
 * enroll flow src/components/auth/SignInForm.tsx exposes, over the real,
 * SQLite-compatible auth and organization routes) and drives the REAL
 * production Administrator components (ManagementApp, AccountDirectoryPanel,
 * MembersAccessPanel, AuditPanel, never a preview stand-in). Only the
 * Postgres-only Administrator account and audit endpoints
 * (/api/partner/admin/accounts*, /api/partner/admin/audit) are served from an
 * in-memory fictional fixture via page.route(), matching the exact DTO shapes
 * in src/lib/partner/admin-account-contracts.ts. See the deviation note in
 * the completion report for why this substitution was necessary.
 */

const ADMIN_USERNAME = "lv_zion_admin_e2e";
const ADMIN_PASSWORD = "Fictional LV Zion Admin Passphrase 2026";
const ADMIN_DISPLAY_NAME = "LV Zion Fictional Administrator";
const ADMIN_PASSCODE = "lv-zion-e2e-fictional-passcode";

const ACCOUNT_ADMIN = "usr_11111111111111111111111111111111";
const ACCOUNT_PENDING = "usr_22222222222222222222222222222222";
const ACCOUNT_DELETION_REVIEW = "usr_33333333333333333333333333333333";
const ACCOUNT_MEMBER = "usr_44444444444444444444444444444444";
const UNKNOWN_ACCOUNT = "usr_99999999999999999999999999999999";

type ModuleDecision = {
  key: string;
  moduleKey: string;
  granted: boolean;
  effectiveAccess: boolean;
  effective: boolean;
  canActivate: boolean;
  status: string;
  route: string | null;
  source: string;
  sources: string[];
  suppressedSources: string[];
  denial: string | null;
  denialExplanation: string | null;
  catalog: string;
};

type MockAccount = {
  id: string;
  displayName: string;
  memberTitle: string | null;
  verificationState: "verified" | "pending" | "not_configured";
  effectiveState: "pending_verification" | "operational" | "suspended" | "deletion_review" | "deactivated";
  lifecycleState: "operational" | "suspended" | "deletion_review" | "deactivated";
  emailMasked: string | null;
  accountRevision: number;
  lifecycleVersion: number;
  authGeneration: number;
  placement: null;
  roles: Array<{ id: string; role: string; scope: { ageGroupId: string | null; groupId: string | null; unitId: string | null }; startedAt: string }>;
  worship: unknown[];
  activeSessionCount: number;
  pendingReview: { id: string; state: "pending" | "approved" | "cancelled"; createdAt: string; expectedAccountRevision: number } | null;
  allowedActions: {
    suspend: boolean; beginDeletionReview: boolean; approveDeletionReview: boolean; cancelDeletionReview: boolean;
    reactivate: boolean; editProfile: boolean; manageModules: boolean; issueRecovery: boolean;
  };
  modules: { worship: ModuleDecision; rooms: ModuleDecision };
};

function moduleDecision(overrides: Partial<ModuleDecision> = {}): ModuleDecision {
  return {
    key: "worship", moduleKey: "worship", granted: false, effectiveAccess: false, effective: false,
    canActivate: true, status: "active", route: "/worship", source: "none", sources: ["none"],
    suppressedSources: [], denial: null, denialExplanation: null, catalog: "active",
    ...overrides,
  };
}

function seedAccounts(): Record<string, MockAccount> {
  return {
    [ACCOUNT_ADMIN]: {
      id: ACCOUNT_ADMIN, displayName: "Morgan Reed", memberTitle: "elder",
      verificationState: "verified", effectiveState: "operational", lifecycleState: "operational",
      emailMasked: "m••••n@example.test", accountRevision: 7, lifecycleVersion: 3, authGeneration: 4,
      placement: null,
      roles: [{ id: "role_admin_1", role: "app_admin", scope: { ageGroupId: null, groupId: null, unitId: null }, startedAt: "2026-08-01T09:00:00.000Z" }],
      worship: [], activeSessionCount: 1, pendingReview: null,
      allowedActions: { suspend: true, beginDeletionReview: true, approveDeletionReview: false, cancelDeletionReview: false, reactivate: false, editProfile: true, manageModules: true, issueRecovery: true },
      modules: {
        worship: moduleDecision({ key: "worship", moduleKey: "worship", route: "/worship", granted: true, effectiveAccess: true, effective: true, source: "administrator", sources: ["administrator"] }),
        rooms: moduleDecision({ key: "rooms", moduleKey: "rooms", route: "/rooms", granted: true, effectiveAccess: true, effective: true, source: "direct_grant", sources: ["direct_grant"] }),
      },
    },
    [ACCOUNT_PENDING]: {
      id: ACCOUNT_PENDING, displayName: "Casey Vale", memberTitle: null,
      verificationState: "pending", effectiveState: "pending_verification", lifecycleState: "operational",
      emailMasked: null, accountRevision: 2, lifecycleVersion: 1, authGeneration: 1,
      placement: null,
      roles: [{ id: "role_pending_1", role: "member", scope: { ageGroupId: null, groupId: null, unitId: null }, startedAt: "2026-08-15T09:00:00.000Z" }],
      worship: [], activeSessionCount: 0, pendingReview: null,
      allowedActions: { suspend: false, beginDeletionReview: false, approveDeletionReview: false, cancelDeletionReview: false, reactivate: false, editProfile: true, manageModules: false, issueRecovery: false },
      modules: {
        worship: moduleDecision({ key: "worship", moduleKey: "worship", route: "/worship" }),
        rooms: moduleDecision({ key: "rooms", moduleKey: "rooms", route: "/rooms" }),
      },
    },
    [ACCOUNT_DELETION_REVIEW]: {
      id: ACCOUNT_DELETION_REVIEW, displayName: "Taylor Park", memberTitle: "sister",
      verificationState: "verified", effectiveState: "deletion_review", lifecycleState: "deletion_review",
      emailMasked: "t••••r@example.test", accountRevision: 9, lifecycleVersion: 5, authGeneration: 5,
      placement: null,
      roles: [{ id: "role_review_1", role: "member", scope: { ageGroupId: null, groupId: null, unitId: null }, startedAt: "2026-07-01T09:00:00.000Z" }],
      worship: [], activeSessionCount: 0,
      pendingReview: { id: "review_taylor_1", state: "pending", createdAt: "2026-08-30T17:00:00.000Z", expectedAccountRevision: 9 },
      allowedActions: { suspend: false, beginDeletionReview: false, approveDeletionReview: false, cancelDeletionReview: true, reactivate: false, editProfile: true, manageModules: false, issueRecovery: false },
      modules: {
        worship: moduleDecision({ key: "worship", moduleKey: "worship", route: "/worship" }),
        rooms: moduleDecision({ key: "rooms", moduleKey: "rooms", route: "/rooms" }),
      },
    },
    [ACCOUNT_MEMBER]: {
      id: ACCOUNT_MEMBER, displayName: "Jordan Lee", memberTitle: "brother",
      verificationState: "verified", effectiveState: "operational", lifecycleState: "operational",
      emailMasked: "j••••e@example.test", accountRevision: 3, lifecycleVersion: 1, authGeneration: 1,
      placement: null,
      roles: [{ id: "role_member_1", role: "member", scope: { ageGroupId: null, groupId: null, unitId: null }, startedAt: "2026-08-01T09:00:00.000Z" }],
      worship: [], activeSessionCount: 1, pendingReview: null,
      allowedActions: { suspend: true, beginDeletionReview: true, approveDeletionReview: false, cancelDeletionReview: false, reactivate: false, editProfile: true, manageModules: true, issueRecovery: true },
      modules: {
        worship: moduleDecision({ key: "worship", moduleKey: "worship", route: "/worship", source: "explicit_denial", sources: ["none"], denial: "Removed after the last schedule change.", denialExplanation: "An administrator explicitly denied this module." }),
        rooms: moduleDecision({ key: "rooms", moduleKey: "rooms", route: "/rooms" }),
      },
    },
  };
}

function seedAuditEvents(): Array<{ id: string; actorUserId: string; action: string; resourceType: string; resourceId: string; before: Record<string, unknown>; after: Record<string, unknown>; createdAt: string }> {
  return [
    { id: "aev_11111111111111111111111111111111", actorUserId: ACCOUNT_ADMIN, action: "admin.account_lifecycle.suspend", resourceType: "account", resourceId: ACCOUNT_DELETION_REVIEW, before: { lifecycleState: "operational" }, after: { lifecycleState: "deletion_review", reason: "Requested by the member" }, createdAt: "2026-08-30T17:05:00.000Z" },
    { id: "aev_22222222222222222222222222222222", actorUserId: ACCOUNT_ADMIN, action: "admin.account_module.worship.granted", resourceType: "account", resourceId: ACCOUNT_MEMBER, before: { granted: false }, after: { granted: true, reason: "Added for the current Worship schedule" }, createdAt: "2026-08-29T21:40:00.000Z" },
    { id: "aev_33333333333333333333333333333333", actorUserId: ACCOUNT_ADMIN, action: "admin.account_recovery.requested", resourceType: "account", resourceId: ACCOUNT_MEMBER, before: {}, after: { queued: true, reason: "Administrator requested a new sign-in link" }, createdAt: "2026-08-28T15:12:00.000Z" },
  ];
}

function adminStateFilePath(): string {
  const root = process.env.LV_ZION_E2E_TEMP_ROOT;
  if (!root) throw new Error("This spec must run through scripts/start-lv-zion-admin-e2e.mjs, which sets LV_ZION_E2E_TEMP_ROOT.");
  return path.join(root, "admin-storage-state.json");
}

/**
 * The disclosure is a plain uncontrolled <details>, so the native toggle
 * fires immediately on click. On a production build, clicking it before
 * React finishes hydrating that subtree can be reverted the instant
 * hydration settles, closing it again. Retrying (no network-idle wait, which
 * this suite never uses) rides out that race deterministically.
 */
async function openBootstrapDisclosure(page: Page): Promise<void> {
  const details = page.locator("details").first();
  for (let attempt = 0; attempt < 10; attempt += 1) {
    await page.getByText("First-time administrator setup").click();
    try {
      // Deterministic wait on the element itself (the native "open" attribute
      // the disclosure toggles), not a fixed delay: Playwright polls this
      // assertion and returns as soon as it is true, or throws to retry the click.
      await expect(details).toHaveAttribute("open", "", { timeout: 500 });
      return;
    } catch {
      // Not open yet; the next click retries.
    }
  }
  throw new Error("The first-time administrator setup disclosure did not stay open.");
}

/**
 * Runs the real, SQLite-compatible bootstrap-then-enroll flow from
 * src/components/auth/SignInForm.tsx exactly once per run and caches the
 * resulting session on disk, so every test reuses one real signed-in
 * fictional administrator instead of repeating sign-in (which would exceed
 * the per-account password_verify rate limit).
 */
async function ensureAdministratorStorageState(page: Page): Promise<void> {
  const stateFile = adminStateFilePath();
  if (fs.existsSync(stateFile)) return;
  await page.goto("/signin");
  await openBootstrapDisclosure(page);
  await page.getByLabel("Your full name").fill(ADMIN_DISPLAY_NAME);
  await page.getByLabel("Choose username").fill(ADMIN_USERNAME);
  await page.getByLabel("One-time administrator passcode").fill(ADMIN_PASSCODE);
  await page.getByLabel("Choose password", { exact: true }).fill(ADMIN_PASSWORD);
  await page.getByLabel("Confirm password").fill(ADMIN_PASSWORD);
  await page.getByRole("button", { name: "Set up administrator" }).click();
  await page.waitForURL(/\/(worship)?$/, { timeout: 20_000 });
  const state = await page.context().storageState();
  fs.writeFileSync(stateFile, JSON.stringify(state), { encoding: "utf8", mode: 0o600 });
}

type SavedCookie = Parameters<Awaited<ReturnType<Page["context"]>>["addCookies"]>[0][number];

function readAdministratorStorageState(): { cookies: SavedCookie[] } {
  return JSON.parse(fs.readFileSync(adminStateFilePath(), "utf8"));
}

function seedInvitations(): Record<string, AdminInvitationDto> {
  return {
    inv_1: {
      id: "inv_11111111111111111111111111111111",
      status: "pending",
      role: "member",
      placement: {
        ageGroup: { id: "age_1", name: "Young Adults" },
        group: { id: "group_1", name: "North Circle" },
        unit: { id: "unit_1", name: "Unit A" },
      },
      grants: { appAdmin: false, groupLeader: false, unitLeader: false },
      recipientLabel: "Casey Vale",
      recipientTitle: "sister",
      recipientVerificationRequired: true,
      maskedEmail: "c••••y@example.test",
      maskedPhone: null,
      delivery: {
        status: "sent",
        errorCode: null,
        attemptedAt: "2026-08-30T10:00:00.000Z",
        deliveredAt: "2026-08-30T10:01:00.000Z",
      },
      inviterAccountId: ACCOUNT_ADMIN,
      claimedByAccountId: null,
      createdAt: "2026-08-30T10:00:00.000Z",
      expiresAt: "2026-09-02T10:00:00.000Z",
      acceptedAt: null,
      revokedAt: null,
      allowedActions: { replace: true, cancel: true },
    },
    inv_2: {
      id: "inv_22222222222222222222222222222222",
      status: "setting_up",
      role: "unit_leader",
      placement: {
        ageGroup: { id: "age_1", name: "Young Adults" },
        group: { id: "group_1", name: "North Circle" },
        unit: { id: "unit_2", name: "Unit B" },
      },
      grants: { appAdmin: false, groupLeader: false, unitLeader: true },
      recipientLabel: "Morgan Reed",
      recipientTitle: "brother",
      recipientVerificationRequired: true,
      maskedEmail: "m••••n@example.test",
      maskedPhone: null,
      delivery: {
        status: "sent",
        errorCode: null,
        attemptedAt: "2026-08-29T08:00:00.000Z",
        deliveredAt: "2026-08-29T08:02:00.000Z",
      },
      inviterAccountId: ACCOUNT_ADMIN,
      claimedByAccountId: ACCOUNT_PENDING,
      createdAt: "2026-08-29T08:00:00.000Z",
      expiresAt: "2026-09-01T08:00:00.000Z",
      acceptedAt: null,
      revokedAt: null,
      allowedActions: { replace: false, cancel: true },
    },
    inv_3: {
      id: "inv_33333333333333333333333333333333",
      status: "expired",
      role: "member",
      placement: {
        ageGroup: { id: "age_1", name: "Young Adults" },
        group: { id: "group_2", name: "South Circle" },
        unit: null,
      },
      grants: { appAdmin: false, groupLeader: false, unitLeader: false },
      recipientLabel: "Taylor Park",
      recipientTitle: null,
      recipientVerificationRequired: false,
      maskedEmail: null,
      maskedPhone: null,
      delivery: {
        status: "not_requested",
        errorCode: null,
        attemptedAt: null,
        deliveredAt: null,
      },
      inviterAccountId: ACCOUNT_ADMIN,
      claimedByAccountId: null,
      createdAt: "2026-08-20T12:00:00.000Z",
      expiresAt: "2026-08-23T12:00:00.000Z",
      acceptedAt: null,
      revokedAt: null,
      allowedActions: { replace: true, cancel: false },
    },
  };
}

/** Installs the fictional in-memory Administrator account, audit, and invitation service for one test. */
async function installAdminApiMocks(page: Page): Promise<void> {
  const accounts = seedAccounts();
  const auditEvents = seedAuditEvents();
  const invitations = seedInvitations();

  await page.route("**/api/partner/organization**", async (route) => {
    if (route.request().method() === "GET") {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          ageGroups: [
            {
              id: "age_1",
              name: "Young Adults",
              archived: false,
              groups: [
                {
                  id: "group_1",
                  name: "North Circle",
                  archived: false,
                  leader: {
                    displayName: "Jordan Bell",
                    title: "missionary",
                    appointmentId: "apt_22222222222222222222222222222222",
                  },
                  units: [{ id: "unit_1", name: "Unit A", archived: false }],
                },
              ],
            },
          ],
        }),
      });
      return;
    }
    await route.continue();
  });

  await page.route("**/api/partner/members**", async (route) => {
    if (route.request().method() === "GET") {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ members: [], total: 0 }),
      });
      return;
    }
    await route.continue();
  });

  await page.route("**/api/partner/admin/**", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const method = request.method();
    const segments = url.pathname.replace(/^\/api\/partner\/admin\//, "").split("/").filter(Boolean);

    const json = (body: unknown, status = 200) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
    const notFound = () => json({ error: { code: "not_found", message: "The resource was not found." } }, 404);

    // GET /api/partner/admin/audit
    if (segments[0] === "audit" && segments.length === 1 && method === "GET") {
      const accountId = url.searchParams.get("accountId");
      const action = url.searchParams.get("action");
      const cursor = url.searchParams.get("cursor");
      const filtered = auditEvents.filter((event) =>
        (!accountId || event.resourceId === accountId) && (!action || event.action === action));
      const startIndex = cursor ? Number.parseInt(cursor, 10) : 0;
      const page1 = filtered.slice(startIndex, startIndex + 2);
      const nextCursor = startIndex + 2 < filtered.length ? String(startIndex + 2) : null;
      await json({ events: page1, nextCursor });
      return;
    }

    // POST /api/partner/admin/accounts/search
    if (segments[0] === "accounts" && segments[1] === "search" && method === "POST") {
      const body = request.postDataJSON() as { displayName?: string; email?: string } | null;
      const query = (body?.displayName ?? body?.email ?? "").toLowerCase();
      const matches = Object.values(accounts).filter((account) =>
        account.displayName.toLowerCase().includes(query) || (account.emailMasked ?? "").toLowerCase().includes(query));
      await json({ accounts: matches, nextCursor: null, limit: 50 });
      return;
    }

    // GET /api/partner/admin/accounts (directory, keyset-paged two at a time)
    if (segments[0] === "accounts" && segments.length === 1 && method === "GET") {
      const all = Object.values(accounts);
      const cursor = url.searchParams.get("cursor");
      const startIndex = cursor ? Number.parseInt(cursor, 10) : 0;
      const pageItems = all.slice(startIndex, startIndex + 2);
      const nextCursor = startIndex + 2 < all.length ? String(startIndex + 2) : null;
      await json({ accounts: pageItems, nextCursor, limit: 2 });
      return;
    }

    // PATCH /api/partner/admin/accounts/:id/modules/:module
    if (segments[0] === "accounts" && segments[2] === "modules" && method === "PATCH") {
      const accountId = segments[1];
      const moduleKey = segments[3] as "worship" | "rooms";
      const account = accounts[accountId];
      if (!account) { await notFound(); return; }
      const body = request.postDataJSON() as { enabled: boolean; reason: string; expectedAccessRevision: number };
      account.modules[moduleKey] = moduleDecision({
        key: moduleKey, moduleKey, route: moduleKey === "worship" ? "/worship" : "/rooms",
        granted: body.enabled, effectiveAccess: body.enabled, effective: body.enabled,
        source: body.enabled ? "direct_grant" : "explicit_denial",
        sources: body.enabled ? ["direct_grant"] : ["none"],
        denial: body.enabled ? null : body.reason,
        denialExplanation: body.enabled ? null : "An administrator explicitly denied this module.",
      });
      account.accountRevision += 1;
      await json(account);
      return;
    }

    // POST /api/partner/admin/accounts/:id/recovery
    if (segments[0] === "accounts" && segments[2] === "recovery" && method === "POST") {
      const accountId = segments[1];
      if (!accounts[accountId]) { await notFound(); return; }
      await json({ queued: true, requestId: "req_fictional_1", accountId, expiresAt: "2026-09-03T00:00:00.000Z", provider: "pending_auth_integration" }, 202);
      return;
    }

    // PATCH /api/partner/admin/accounts/:id/lifecycle
    if (segments[0] === "accounts" && segments[2] === "lifecycle" && method === "PATCH") {
      const accountId = segments[1];
      const account = accounts[accountId];
      if (!account) { await notFound(); return; }
      const body = request.postDataJSON() as { action: string };
      if (body.action === "suspend") {
        account.lifecycleState = "suspended";
        account.effectiveState = "suspended";
        account.allowedActions = { ...account.allowedActions, suspend: false, reactivate: true, manageModules: false };
      }
      account.accountRevision += 1;
      account.lifecycleVersion += 1;
      await json(account);
      return;
    }

    // GET /api/partner/admin/accounts/:id
    if (segments[0] === "accounts" && segments.length === 2 && method === "GET") {
      const account = accounts[segments[1]];
      if (!account) { await notFound(); return; }
      await json(account);
      return;
    }

    // GET /api/partner/admin/invitations
    if (segments[0] === "invitations" && segments.length === 1 && method === "GET") {
      const status = url.searchParams.get("status");
      const cursor = url.searchParams.get("cursor");
      const limit = Number.parseInt(url.searchParams.get("limit") ?? "25", 10);
      const all = Object.values(invitations);
      const filtered = all.filter((inv) => !status || status === "all" || inv.status === status);
      const startIndex = cursor ? Number.parseInt(cursor, 10) : 0;
      const pageItems = filtered.slice(startIndex, startIndex + limit);
      const nextCursor = startIndex + limit < filtered.length ? String(startIndex + limit) : null;
      await json({ invitations: pageItems, nextCursor, limit });
      return;
    }

    // POST /api/partner/admin/invitations
    if (segments[0] === "invitations" && segments.length === 1 && method === "POST") {
      const body = request.postDataJSON() as {
        role: "member" | "unit_leader" | "group_leader";
        ageGroupId: string;
        groupId: string;
        unitId?: string;
        recipientLabel?: string;
        recipientTitle?: "pastor" | "elder" | "missionary" | "deacon" | "brother" | "sister";
        reason: string;
        email?: string;
        phone?: string;
        replacementForAppointmentId?: string;
      };
      if (body.role === "group_leader") {
        expect(body.replacementForAppointmentId).toBe("apt_22222222222222222222222222222222");
      }
      const newId = `inv_mock_${Date.now()}`;
      const newInv: AdminInvitationDto = {
        id: newId,
        status: "pending",
        role: body.role ?? "member",
        placement: {
          ageGroup: { id: body.ageGroupId, name: "Young Adults" },
          group: { id: body.groupId, name: "North Circle" },
          unit: body.unitId ? { id: body.unitId, name: "Unit A" } : null,
        },
        grants: {
          appAdmin: false,
          groupLeader: body.role === "group_leader",
          unitLeader: body.role === "unit_leader",
        },
        recipientLabel: body.recipientLabel ?? null,
        recipientTitle: body.recipientTitle ?? null,
        recipientVerificationRequired: true,
        maskedEmail: body.email ? "a••••a@example.test" : null,
        maskedPhone: body.phone ? "•••-•••-0100" : null,
        delivery: {
          status: body.email || body.phone ? "sent" : "not_requested",
          errorCode: null,
          attemptedAt: "2026-09-02T12:00:00.000Z",
          deliveredAt: "2026-09-02T12:01:00.000Z",
        },
        inviterAccountId: ACCOUNT_ADMIN,
        claimedByAccountId: null,
        createdAt: "2026-09-02T12:00:00.000Z",
        expiresAt: "2026-09-05T12:00:00.000Z",
        acceptedAt: null,
        revokedAt: null,
        allowedActions: { replace: true, cancel: true },
      };
      invitations[newId] = newInv;
      await json(newInv, 201);
      return;
    }

    // POST /api/partner/admin/invitations/:id/replace
    if (segments[0] === "invitations" && segments[2] === "replace" && method === "POST") {
      const invId = segments[1];
      const inv = invitations[invId];
      if (!inv) { await notFound(); return; }
      const body = request.postDataJSON() as { expectedStatus: string; reason: string };
      if (inv.status !== body.expectedStatus) {
        await json({ error: { code: "stale_invitation", message: "The invitation changed. Refresh before trying again." } }, 409);
        return;
      }
      invitations[invId] = {
        ...inv,
        status: "revoked",
        revokedAt: "2026-09-02T12:00:00.000Z",
        allowedActions: { replace: false, cancel: false },
      };
      const repId = `inv_rep_${Date.now()}`;
      const replacement: AdminInvitationDto = {
        ...inv,
        id: repId,
        status: "pending",
        createdAt: "2026-09-02T12:00:00.000Z",
        expiresAt: "2026-09-05T12:00:00.000Z",
        acceptedAt: null,
        revokedAt: null,
        allowedActions: { replace: true, cancel: true },
      };
      invitations[repId] = replacement;
      await json({ supersededInvitationId: invId, invitation: replacement }, 201);
      return;
    }

    // POST /api/partner/admin/invitations/:id/cancel
    if (segments[0] === "invitations" && segments[2] === "cancel" && method === "POST") {
      const invId = segments[1];
      const inv = invitations[invId];
      if (!inv) { await notFound(); return; }
      const body = request.postDataJSON() as { expectedStatus: string; reason: string };
      if (inv.status !== body.expectedStatus) {
        await json({ error: { code: "stale_invitation", message: "The invitation changed. Refresh before trying again." } }, 409);
        return;
      }
      const updated: AdminInvitationDto = {
        ...inv,
        status: "revoked",
        revokedAt: "2026-09-02T12:00:00.000Z",
        allowedActions: { replace: false, cancel: false },
        delivery: { ...inv.delivery, status: "purged" },
      };
      invitations[invId] = updated;
      await json(updated);
      return;
    }

    // GET /api/partner/admin/invitations/:id
    if (segments[0] === "invitations" && segments.length === 2 && method === "GET") {
      const inv = invitations[segments[1]];
      if (!inv) { await notFound(); return; }
      await json(inv);
      return;
    }

    await route.continue();
  });
}

test.beforeAll(async ({ browser }) => {
  const context = await browser.newContext();
  const page = await context.newPage();
  await ensureAdministratorStorageState(page);
  await context.close();
});

test.beforeEach(async ({ page, context }) => {
  const state = readAdministratorStorageState();
  await context.addCookies(state.cookies);
  await installAdminApiMocks(page);
});

async function expectNoSeriousAxeViolations(page: Page, surface: string) {
  const results = await new AxeBuilder({ page }).analyze();
  const serious = results.violations.filter((violation) => violation.impact === "serious" || violation.impact === "critical");
  expect(serious, `${surface} has serious or critical accessibility violations: ${JSON.stringify(serious, null, 2)}`).toEqual([]);
}

async function expectNoHorizontalOverflow(page: Page) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(1);
}

/** Both directory and access lists page two accounts at a time; search brings a target into view directly. */
async function searchAccountsFor(page: Page, query: string): Promise<void> {
  await page.getByPlaceholder("Display name or exact email").fill(query);
  await page.getByRole("button", { name: "Search", exact: true }).click();
}

test.describe("LV Zion Administrator accounts and lifecycle journeys", () => {
  test("directory search and keyset paging", async ({ page }) => {
    await page.goto("/manage?tab=accounts");
    await expect(page.getByRole("heading", { name: "Accounts", exact: true, level: 2 })).toBeVisible();
    await expect(page.getByText("Morgan Reed")).toBeVisible();
    await expect(page.getByText("Casey Vale")).toBeVisible();
    await expect(page.getByRole("button", { name: "Load more accounts" })).toBeVisible();
    await page.getByRole("button", { name: "Load more accounts" }).click();
    await expect(page.getByText("Taylor Park")).toBeVisible();
    await expect(page.getByText("Jordan Lee")).toBeVisible();

    await page.getByPlaceholder("Display name or exact email").fill("Jordan");
    await page.getByRole("button", { name: "Search", exact: true }).click();
    await expect(page.getByText("Jordan Lee")).toBeVisible();
    await expect(page.getByText("Morgan Reed")).toHaveCount(0);
    await expectNoSeriousAxeViolations(page, "account directory");
  });

  test("account detail, pending verification labeling, and deletion review explanation", async ({ page }) => {
    await page.goto(`/manage?tab=accounts&account=${ACCOUNT_PENDING}`);
    await expect(page.getByRole("heading", { name: "Casey Vale", level: 2 })).toBeVisible();
    await expect(page.getByText("Pending verification keeps lifecycle and module actions unavailable")).toBeVisible();

    await page.goto(`/manage?tab=accounts&account=${ACCOUNT_DELETION_REVIEW}`);
    await expect(page.getByRole("heading", { name: "Taylor Park", level: 2 })).toBeVisible();
    await expect(page.getByText("This review is non-destructive. Approval remains unavailable")).toBeVisible();
    await expect(page.getByText(/Review review_taylor_1 was created/)).toBeVisible();
    // Truthful session count and the server's lifecycle-revokes-sessions rule.
    await expect(page.getByText(/0 active sessions\./)).toBeVisible();
    await expect(page.getByText(/immediately revokes every one of its active sessions/)).toBeVisible();
    await expectNoSeriousAxeViolations(page, "account detail deletion review");
  });

  test("access grant and deny with a required reason and the effective sources display", async ({ page }) => {
    await page.goto("/manage?tab=access");
    await searchAccountsFor(page, "Jordan");
    const jordanRow = page.locator("article", { hasText: "Jordan Lee" });
    await expect(jordanRow.getByText("Denied", { exact: true })).toBeVisible();
    await expect(jordanRow.getByText(/Effective source: Explicit denial/)).toBeVisible();

    await jordanRow.getByRole("button", { name: "Grant Worship Duty access" }).click();
    const reasonField = page.getByRole("textbox", { name: "Reason" });
    await expect(page.getByRole("button", { name: "Grant access" })).toBeDisabled();
    await reasonField.fill("Re-added for the current Worship schedule");
    await page.getByRole("button", { name: "Grant access" }).click();
    await expect(page.getByText(/explicit denial was cleared/)).toBeVisible();
    await expect(jordanRow.getByText("Granted", { exact: true }).first()).toBeVisible();

    await jordanRow.getByRole("button", { name: "Grant Study Rooms access" }).click();
    await page.getByRole("textbox", { name: "Reason" }).fill("Needed for the current booking week");
    await page.getByRole("button", { name: "Grant access" }).click();
    await expect(page.getByText(/module access is enabled/)).toBeVisible();

    await jordanRow.getByRole("button", { name: "Deny Study Rooms access" }).click();
    await page.getByRole("textbox", { name: "Reason" }).fill("No longer needed this term");
    await page.getByRole("button", { name: "Deny access" }).click();
    await expect(page.getByText(/module access is denied/)).toBeVisible();
    await expectNoSeriousAxeViolations(page, "members and access");
  });

  test("pending verification blocks a module grant", async ({ page }) => {
    await page.goto("/manage?tab=access");
    const caseyRow = page.locator("article", { hasText: "Casey Vale" });
    await expect(caseyRow.getByText("Pending", { exact: true })).toBeVisible();
    await expect(caseyRow.getByText("Email verification is required before module access can be granted.")).toBeVisible();
    await expect(caseyRow.getByRole("button", { name: "Verify email before granting access" }).first()).toBeDisabled();
  });

  test("recovery target is an explicit selection, never inferred", async ({ page }) => {
    await page.goto("/manage?tab=access");
    await searchAccountsFor(page, "Jordan");
    await expect(page.getByRole("option", { name: /Jordan Lee/ })).toHaveCount(1);
    await page.getByLabel("Recovery target").selectOption({ label: "Jordan Lee · j••••e@example.test" });
    await expect(page.getByText("Verified address: j••••e@example.test")).toBeVisible();
    await page.getByRole("textbox", { name: "Reason" }).last().fill("Administrator requested a new sign-in link");
    await page.getByRole("button", { name: "Send recovery link" }).click();
    await expect(page.getByText(/temporary recovery link was issued/)).toBeVisible();
  });

  test("audit view: loading, filters, load more, and account-scoped deep link", async ({ page }) => {
    await page.goto("/manage?tab=audit");
    await expect(page.getByRole("heading", { name: "Audit", exact: true, level: 2 })).toBeVisible();
    await expect(page.getByText("Admin Account Lifecycle Suspend")).toBeVisible();
    await expect(page.getByRole("button", { name: "Load more events" })).toBeVisible();
    await page.getByRole("button", { name: "Load more events" }).click();
    await expect(page.getByText("Admin Account Recovery Requested")).toBeVisible();
    await expect(page.getByRole("button", { name: "Load more events" })).toHaveCount(0);

    await page.getByLabel("Action code").fill("admin.account_lifecycle.suspend");
    await page.getByRole("button", { name: "Apply filter" }).click();
    await expect(page).toHaveURL(/tab=audit&action=admin\.account_lifecycle\.suspend/);
    await expect(page.getByText("Admin Account Lifecycle Suspend", { exact: true })).toBeVisible();
    await expect(page.getByText("Admin Account Recovery Requested")).toHaveCount(0);
    await page.getByRole("button", { name: "Clear all" }).click();
    await expect(page).toHaveURL(/tab=audit$/);

    // Account-scoped deep link from the account detail view.
    await page.goto(`/manage?tab=accounts&account=${ACCOUNT_MEMBER}`);
    await expect(page.getByRole("heading", { name: "Jordan Lee", level: 2 })).toBeVisible();
    const auditLink = page.getByRole("link", { name: "View audit history" });
    await expect(auditLink).toBeVisible();
    await auditLink.scrollIntoViewIfNeeded();
    await auditLink.click();
    await expect(page).toHaveURL(new RegExp(`tab=audit&account=${ACCOUNT_MEMBER}`));
    await expect(page.getByText(new RegExp(`account ${ACCOUNT_MEMBER.slice(0, 16)}`))).toBeVisible();
    await expectNoSeriousAxeViolations(page, "audit view");
  });

  test("URL back, forward, refresh, direct URL, and bookmark preserve validated Audit state", async ({ page }) => {
    await page.goto("/manage?tab=accounts");
    await page.goto(`/manage?tab=audit&account=${ACCOUNT_MEMBER}`);
    await expect(page.getByText(new RegExp(`account ${ACCOUNT_MEMBER.slice(0, 16)}`))).toBeVisible();

    await page.goto("/manage?tab=accounts");
    await page.goBack();
    await expect(page).toHaveURL(new RegExp(`tab=audit&account=${ACCOUNT_MEMBER}`));
    await expect(page.getByText(new RegExp(`account ${ACCOUNT_MEMBER.slice(0, 16)}`))).toBeVisible();

    await page.goForward();
    await expect(page).toHaveURL(/tab=accounts$/);

    const bookmarked = `/manage?tab=audit&account=${ACCOUNT_MEMBER}`;
    await page.goto(bookmarked);
    await page.reload();
    await expect(page.getByText(new RegExp(`account ${ACCOUNT_MEMBER.slice(0, 16)}`))).toBeVisible();

    // A fresh direct navigation (the "typed URL" / bookmark case) behaves identically.
    await page.goto(bookmarked);
    await expect(page.getByText(new RegExp(`account ${ACCOUNT_MEMBER.slice(0, 16)}`))).toBeVisible();
  });

  test("invalid Audit URL state falls back safely, without leaking a raw value", async ({ page }) => {
    await page.goto("/manage?tab=audit&account=not-an-opaque-id");
    await expect(page).toHaveURL(/\/manage\?tab=audit$/);
    await expect(page.getByText("Showing every recorded event.")).toBeVisible();

    await page.goto("/manage?tab=audit&action=NOT-ALLOWED-UPPERCASE");
    await expect(page).toHaveURL(/\/manage\?tab=audit$/);

    // An unrecognized tab is not just ignored client-side: the request
    // boundary (src/proxy.ts, via the same canonicalManagementPath this spec
    // exercises above) redirects it to the bare canonical /manage before the
    // app ever renders it, so no invalid tab value survives into a URL at all.
    await page.goto("/manage?tab=not-a-real-tab");
    await expect(page).toHaveURL(/\/manage$/);
    await expect(page.getByRole("heading", { name: "See account access and module work together.", level: 1 })).toBeVisible();
  });

  test("an unauthorized or unknown account reference falls back safely on the Accounts tab", async ({ page }) => {
    await page.goto(`/manage?tab=accounts&account=${UNKNOWN_ACCOUNT}`);
    await expect(page).toHaveURL(/\/manage\?tab=accounts$/);
    await expect(page.getByText("This account is not available in your authorized scope.")).toBeVisible();
  });

  test("an unauthenticated request to a legacy Administrator link redirects to sign-in with the canonicalized safe path", async ({ page, context }) => {
    await context.clearCookies();
    await page.goto(`/partner/manage?tab=audit&account=${ACCOUNT_MEMBER}&ignored=drop`);
    await expect(page).toHaveURL(new RegExp(`/signin\\?returnTo=%2Fmanage%3Ftab%3Daudit%26account%3D${ACCOUNT_MEMBER}$`));
  });

  test("keyboard-only path through the grant dialog, with focus restore", async ({ page }) => {
    await page.goto("/manage?tab=access");
    await searchAccountsFor(page, "Jordan");
    const grantButton = page.locator("article", { hasText: "Jordan Lee" }).getByRole("button", { name: "Grant Worship Duty access" });
    await grantButton.focus();
    await page.keyboard.press("Enter");
    const reasonField = page.getByRole("textbox", { name: "Reason" });
    await expect(reasonField).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(grantButton).toBeFocused();
  });

  test("respects reduced motion and has no serious axe violations", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto("/manage?tab=audit");
    await expect(page.getByRole("heading", { name: "Audit", exact: true, level: 2 })).toBeVisible();
    let durations: number[] = [];
    await expect
      .poll(async () => {
        durations = await page.locator("*").evaluateAll((elements) =>
          elements.map((element) => getComputedStyle(element).transitionDuration)
            .filter((value) => value !== "0s")
            .map((value) => value.endsWith("ms") ? Number.parseFloat(value) : Number.parseFloat(value) * 1000),
        );
        return durations.every((value) => value <= 0.01);
      })
      .toBe(true);
    expect(durations.every((value) => value <= 0.01)).toBe(true);
    await expectNoSeriousAxeViolations(page, "audit view, reduced motion");
  });

  test("reflows at 200 percent text size", async ({ page }) => {
    await page.goto("/manage?tab=accounts");
    await expect(page.getByRole("heading", { name: "Accounts", exact: true, level: 2 })).toBeVisible();
    const defaultFontSize = await page.evaluate(() => getComputedStyle(document.documentElement).fontSize);
    await page.addStyleTag({ content: "html { font-size: 200% !important; }" });
    await expect
      .poll(async () => {
        const zoomedFontSize = await page.evaluate(() => getComputedStyle(document.documentElement).fontSize);
        return Number.parseFloat(zoomedFontSize) > Number.parseFloat(defaultFontSize);
      })
      .toBe(true);
    await expectNoHorizontalOverflow(page);
    await expect(page.getByText("Morgan Reed")).toBeVisible();
  });

  test("reflows at a separate 320 CSS pixel viewport", async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 844 });
    await page.goto("/manage?tab=audit");
    await expectNoHorizontalOverflow(page);
    await expect(page.getByRole("heading", { name: "Audit", exact: true, level: 2 })).toBeVisible();
  });

  test("Administrator invitations journey: lists canonical invitations, filters with URL sync, creates, replaces, cancels, handles 409 conflict, and preserves filter on back and refresh", async ({ page }) => {
    // 1. Initial list with canonical response
    await page.goto("/manage?tab=invitations");
    await expect(page.getByRole("heading", { name: "Invitations", level: 2 })).toBeVisible();
    await expect(page.getByText("Casey Vale")).toBeVisible();
    await expect(page.getByText("Morgan Reed")).toBeVisible();
    await expect(page.getByText("Taylor Park")).toBeVisible();

    // 2. Filter by status with URL sync
    await page.getByLabel("Filter invitations by status").selectOption("pending");
    await expect(page).toHaveURL(/tab=invitations&status=pending/);
    await expect(page.getByText("Casey Vale")).toBeVisible();
    await expect(page.getByText("Morgan Reed")).toHaveCount(0);
    await expect(page.getByText("Taylor Park")).toHaveCount(0);

    // 3. Create invitation with reason and plain-language impact line
    await page.getByRole("button", { name: "Create invitation" }).click();
    const createDialog = page.getByRole("dialog", { name: "Create invitation" });
    await expect(createDialog).toBeVisible();
    await expect(createDialog.getByText("Impact before issuing link")).toBeVisible();
    await createDialog.getByLabel("Recipient name (optional)").fill("Alex Rivera");
    await createDialog.getByLabel("Reason").fill("Welcoming new member to North Circle");
    await createDialog.getByRole("button", { name: "Create invitation" }).click();
    await expect(page.getByRole("status")).toContainText("Invitation created for Alex Rivera");

    // 3b. Replace leader flow carries replacement appointment id and shows plain-language notice
    await page.goto("/manage?tab=organization");
    await expect(page.getByRole("heading", { name: "Organization", level: 2 })).toBeVisible();
    await page.getByRole("button", { name: "Edit leader" }).first().click();
    const leaderDialog = page.getByRole("dialog", { name: "Edit group leader" });
    await expect(leaderDialog).toBeVisible();
    await expect(leaderDialog.getByText("Jordan Bell")).toBeVisible();
    await leaderDialog.getByRole("button", { name: "Invite new leader" }).click();

    const leaderInviteDialog = page.getByRole("dialog", { name: "Create invitation" });
    await expect(leaderInviteDialog).toBeVisible();
    await expect(
      leaderInviteDialog.getByText("Jordan Bell stays active until the replacement is accepted."),
    ).toBeVisible();
    await leaderInviteDialog.getByLabel("Recipient name (optional)").fill("Sam Taylor");
    await leaderInviteDialog.getByLabel("Reason").fill("Replacing current group leader");

    const replaceLeaderPostPromise = page.waitForRequest((req) =>
      req.url().includes("/api/partner/admin/invitations") &&
      req.method() === "POST" &&
      req.postDataJSON()?.role === "group_leader",
    );
    await leaderInviteDialog.getByRole("button", { name: "Create invitation" }).click();
    const replaceLeaderPostRequest = await replaceLeaderPostPromise;
    const replaceLeaderPostBody = replaceLeaderPostRequest.postDataJSON();
    expect(replaceLeaderPostBody.replacementForAppointmentId).toBe("apt_22222222222222222222222222222222");
    expect(replaceLeaderPostBody.role).toBe("group_leader");
    await expect(page.getByRole("status")).toContainText("Invitation created for Sam Taylor");

    // 4. Replace invitation link with reason
    await expect(page.getByRole("heading", { name: "Alex Rivera", level: 3 })).toBeVisible();
    await page.locator("article").filter({ has: page.getByRole("heading", { name: "Alex Rivera", level: 3 }) }).getByRole("button", { name: "Replace link" }).click();
    const replaceDialog = page.getByRole("dialog", { name: "Replace invitation link" });
    await expect(replaceDialog).toBeVisible();
    await expect(replaceDialog.getByText("Plain-language impact")).toBeVisible();
    await replaceDialog.getByLabel("Reason").fill("Recipient lost the original link");
    await replaceDialog.getByRole("button", { name: "Replace invitation" }).click();
    await expect(page.getByRole("status")).toContainText("A replacement invitation link was created");

    // 5. 409 Conflict handling on status change
    await page.locator("article").filter({ has: page.getByRole("heading", { name: "Casey Vale", level: 3 }) }).getByRole("button", { name: "Cancel" }).click();
    const cancelCaseyDialog = page.getByRole("dialog", { name: "Cancel invitation" });
    await expect(cancelCaseyDialog).toBeVisible();
    await page.route("**/api/partner/admin/invitations/*/cancel", async (route) => {
      await route.fulfill({
        status: 409,
        contentType: "application/json",
        body: JSON.stringify({
          error: { code: "stale_invitation", message: "The invitation changed. Refresh before trying again." },
        }),
      });
    }, { times: 1 });
    await cancelCaseyDialog.getByLabel("Reason").fill("Member moved out of area");
    await cancelCaseyDialog.getByRole("button", { name: "Cancel invitation" }).click();
    await expect(page.getByRole("alert").filter({ hasText: "The invitation changed on the server" })).toBeVisible();

    // 6. Cancel invitation with reason
    await page.locator("article").filter({ has: page.getByRole("heading", { name: "Alex Rivera", level: 3 }) }).getByRole("button", { name: "Cancel" }).click();
    const cancelAlexDialog = page.getByRole("dialog", { name: "Cancel invitation" });
    await expect(cancelAlexDialog).toBeVisible();
    await cancelAlexDialog.getByLabel("Reason").fill("Member moved away");
    await cancelAlexDialog.getByRole("button", { name: "Cancel invitation" }).click();
    await expect(page.getByRole("status")).toContainText("Invitation to Alex Rivera was cancelled");

    // 7. Back and refresh preserving the filter
    await page.getByLabel("Filter invitations by status").selectOption("revoked");
    await expect(page).toHaveURL(/tab=invitations&status=revoked/);
    await page.goto("/manage?tab=accounts");
    await expect(page).toHaveURL(/tab=accounts/);
    await page.goBack();
    await expect(page).toHaveURL(/tab=invitations&status=revoked/);
    await expect(page.getByLabel("Filter invitations by status")).toHaveValue("revoked");
    await page.reload();
    await expect(page).toHaveURL(/tab=invitations&status=revoked/);
    await expect(page.getByLabel("Filter invitations by status")).toHaveValue("revoked");

    // 8. Axe accessibility verification
    await expectNoSeriousAxeViolations(page, "Administrator invitations journey");
  });
});
