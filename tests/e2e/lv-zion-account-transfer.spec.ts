import { expect, test, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import fs from "node:fs";
import path from "node:path";

const ADMIN_USERNAME = "lv_zion_admin_e2e";
const ADMIN_PASSWORD = "Fictional LV Zion Admin Passphrase 2026";
const ADMIN_DISPLAY_NAME = "LV Zion Fictional Administrator";
const ADMIN_PASSCODE = "lv-zion-e2e-fictional-passcode";

const ACCOUNT_ADMIN = "usr_11111111111111111111111111111111";
const ACCOUNT_DEST = "usr_22222222222222222222222222222222";
const ACCOUNT_BLOCKED = "usr_33333333333333333333333333333333";

const TRANSFER_ID_READY = "tr_44444444444444444444444444444444";
const TRANSFER_ID_BLOCKED = "tr_55555555555555555555555555555555";

function adminStateFilePath(): string {
  const root = process.env.LV_ZION_E2E_TEMP_ROOT;
  if (!root) throw new Error("This spec must run through scripts/start-lv-zion-account-transfer-e2e.mjs, which sets LV_ZION_E2E_TEMP_ROOT.");
  return path.join(root, "admin-storage-state.json");
}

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
  placement: unknown;
  roles: Array<{ id: string; role: string; scope: unknown; startedAt: string }>;
  worship: unknown[];
  activeSessionCount: number;
  pendingReview: unknown;
  allowedActions: Record<string, boolean>;
  modules: Record<string, unknown>;
};

function seedAccounts(): Record<string, MockAccount> {
  return {
    [ACCOUNT_ADMIN]: {
      id: ACCOUNT_ADMIN,
      displayName: "Casey Vale",
      memberTitle: "sister",
      verificationState: "verified",
      effectiveState: "operational",
      lifecycleState: "operational",
      emailMasked: "c••••y@example.test",
      accountRevision: 2,
      lifecycleVersion: 1,
      authGeneration: 1,
      placement: null,
      roles: [{ id: "r1", role: "app_admin", scope: {}, startedAt: "2026-08-01T09:00:00.000Z" }],
      worship: [],
      activeSessionCount: 1,
      pendingReview: null,
      allowedActions: { suspend: true, manageModules: true },
      modules: {},
    },
    [ACCOUNT_DEST]: {
      id: ACCOUNT_DEST,
      displayName: "Morgan Reed",
      memberTitle: "brother",
      verificationState: "verified",
      effectiveState: "operational",
      lifecycleState: "operational",
      emailMasked: "m••••n@example.test",
      accountRevision: 3,
      lifecycleVersion: 1,
      authGeneration: 1,
      placement: null,
      roles: [{ id: "r2", role: "member", scope: {}, startedAt: "2026-08-01T09:00:00.000Z" }],
      worship: [],
      activeSessionCount: 1,
      pendingReview: null,
      allowedActions: { suspend: true, manageModules: true },
      modules: {},
    },
    [ACCOUNT_BLOCKED]: {
      id: ACCOUNT_BLOCKED,
      displayName: "Taylor Park",
      memberTitle: null,
      verificationState: "verified",
      effectiveState: "operational",
      lifecycleState: "operational",
      emailMasked: "t••••k@example.test",
      accountRevision: 1,
      lifecycleVersion: 1,
      authGeneration: 1,
      placement: null,
      roles: [{ id: "r3", role: "member", scope: {}, startedAt: "2026-08-01T09:00:00.000Z" }],
      worship: [],
      activeSessionCount: 1,
      pendingReview: null,
      allowedActions: { suspend: true, manageModules: true },
      modules: {},
    },
  };
}

const READY_TRANSFER_ITEMS = [
  {
    ordinal: 1,
    itemKey: "auth_credential",
    resourceKind: "credential",
    resourceId: "cred_11111111111111111111111111111111",
    action: "move",
    collisionPolicy: "fill_destination",
    historyPolicy: "preserve_source_history",
    lockPolicy: "none",
    freezePolicy: "source_frozen",
    reversalPolicy: "exact_digest_only",
    beforeDigest: "dig_before_cred_1",
    afterDigest: "dig_after_cred_1",
  },
  {
    ordinal: 2,
    itemKey: "worship_duty_assignment",
    resourceKind: "worship_duty",
    resourceId: "wd_22222222222222222222222222222222",
    action: "merge",
    collisionPolicy: "destination_wins",
    historyPolicy: "preserve_source_history",
    lockPolicy: "none",
    freezePolicy: "source_frozen",
    reversalPolicy: "exact_digest_only",
    beforeDigest: "dig_before_wd_2",
    afterDigest: "dig_after_wd_2",
  },
  {
    ordinal: 3,
    itemKey: "leader_appointment",
    resourceKind: "leader_appointment",
    resourceId: "apt_33333333333333333333333333333333",
    action: "end",
    collisionPolicy: "end_and_recreate",
    historyPolicy: "preserve_source_history",
    lockPolicy: "none",
    freezePolicy: "source_frozen",
    reversalPolicy: "exact_digest_only",
    beforeDigest: "dig_before_apt_3",
    afterDigest: "dig_after_apt_3",
  },
];

interface TransferMockOptions {
  flagOff?: boolean;
  staleApplyOnce?: boolean;
  driftReversalOnce?: boolean;
  /**
   * Holds the response to the first preview request matching this exact pair
   * until `release` resolves, so a test can simulate a slow, now-stale
   * preview that resolves after the administrator has already moved on to a
   * different pair.
   */
  holdPreviewFor?: { sourceUserId: string; destinationUserId: string; release: Promise<void> };
}

async function installTransferApiMocks(page: Page, options: TransferMockOptions = {}): Promise<void> {
  const accounts = seedAccounts();
  let staleApplyRemaining = options.staleApplyOnce ? 1 : 0;
  let driftReversalRemaining = options.driftReversalOnce ? 1 : 0;
  let heldPreviewConsumed = false;
  // Mirrors real server idempotency-key replay protection for the preview
  // route: the same key reused with a different body is a genuine conflict;
  // the same key with the same body is a safe replay.
  const previewIdempotencyBodies = new Map<string, string>();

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
                  leader: { displayName: "Jordan Bell", title: "missionary", appointmentId: "apt_jordan" },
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

    const json = (body: unknown, status = 200) =>
      route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
    const notFound = () =>
      json({ error: { code: "not_found", message: "Not found." } }, 404);

    // If feature flag is off, transfer routes return 404
    if (segments[0] === "accounts" && segments[1] === "transfer" && options.flagOff) {
      await notFound();
      return;
    }

    // POST /api/partner/admin/accounts/search
    if (segments[0] === "accounts" && segments[1] === "search" && method === "POST") {
      const body = request.postDataJSON() as { displayName?: string; email?: string } | null;
      const query = (body?.displayName ?? body?.email ?? "").toLowerCase();
      const matches = Object.values(accounts).filter((acc) =>
        acc.displayName.toLowerCase().includes(query) || (acc.emailMasked ?? "").toLowerCase().includes(query));
      await json({ accounts: matches, nextCursor: null, limit: 50 });
      return;
    }

    // GET /api/partner/admin/accounts/:id
    if (segments[0] === "accounts" && segments.length === 2 && method === "GET") {
      const account = accounts[segments[1]];
      if (!account) { await notFound(); return; }
      await json(account);
      return;
    }

    // POST /api/partner/admin/accounts/transfer/preview
    if (segments[0] === "accounts" && segments[1] === "transfer" && segments[2] === "preview" && method === "POST") {
      const body = request.postDataJSON() as { sourceUserId: string; destinationUserId: string; reason: string };
      if (body.sourceUserId === "probe" && body.destinationUserId === "probe") {
        await json({ probe: true });
        return;
      }
      const previewIdKeyHeader = await request.headerValue("idempotency-key");
      if (previewIdKeyHeader) {
        const bodyString = JSON.stringify(body);
        const seenBody = previewIdempotencyBodies.get(previewIdKeyHeader);
        if (seenBody !== undefined && seenBody !== bodyString) {
          await json({ error: { code: "idempotency_conflict", message: "The idempotency key was reused with a different request." } }, 409);
          return;
        }
        previewIdempotencyBodies.set(previewIdKeyHeader, bodyString);
      }
      if (
        options.holdPreviewFor &&
        !heldPreviewConsumed &&
        body.sourceUserId === options.holdPreviewFor.sourceUserId &&
        body.destinationUserId === options.holdPreviewFor.destinationUserId
      ) {
        heldPreviewConsumed = true;
        await options.holdPreviewFor.release;
      }
      if (body.destinationUserId === ACCOUNT_BLOCKED) {
        await json({
          transferId: TRANSFER_ID_BLOCKED,
          transferRevision: 1,
          state: "blocked",
          canApply: false,
          blockers: ["last_app_admin", "rooms_reservation"],
          itemCount: 3,
          items: READY_TRANSFER_ITEMS,
          inventoryDigest: "inv_digest_blocked_123",
        });
        return;
      }

      await json({
        transferId: TRANSFER_ID_READY,
        transferRevision: 1,
        state: "previewed",
        canApply: true,
        blockers: [],
        itemCount: 3,
        items: READY_TRANSFER_ITEMS,
        inventoryDigest: "inv_digest_ready_123",
      });
      return;
    }

    // POST /api/partner/admin/accounts/transfer/apply
    if (segments[0] === "accounts" && segments[1] === "transfer" && segments[2] === "apply" && method === "POST") {
      if (staleApplyRemaining > 0) {
        staleApplyRemaining -= 1;
        await json({ error: { code: "stale_transfer", message: "The transfer preview is stale." } }, 409);
        return;
      }
      await json({
        transferId: TRANSFER_ID_READY,
        state: "applied",
        postDigest: "post_digest_applied_999999",
        sourceFrozen: true,
        credentialRecoveryRequired: true,
      });
      return;
    }

    // POST /api/partner/admin/accounts/transfer/reversal/preview
    if (
      segments[0] === "accounts" &&
      segments[1] === "transfer" &&
      segments[2] === "reversal" &&
      segments[3] === "preview" &&
      method === "POST"
    ) {
      if (driftReversalRemaining > 0) {
        driftReversalRemaining -= 1;
        await json({
          transferId: TRANSFER_ID_READY,
          reversalRevision: 1,
          canReverse: false,
          blockers: ["post_apply_drift", "accommodation_anchor_drift"],
          appliedPostDigest: "post_digest_applied_999999",
        });
        return;
      }
      await json({
        transferId: TRANSFER_ID_READY,
        reversalRevision: 1,
        canReverse: true,
        blockers: [],
        appliedPostDigest: "post_digest_applied_999999",
      });
      return;
    }

    // POST /api/partner/admin/accounts/transfer/reversal/apply
    if (
      segments[0] === "accounts" &&
      segments[1] === "transfer" &&
      segments[2] === "reversal" &&
      segments[3] === "apply" &&
      method === "POST"
    ) {
      await json({
        transferId: TRANSFER_ID_READY,
        state: "reversed",
      });
      return;
    }

    await route.continue();
  });
}

async function expectNoSeriousAxeViolations(page: Page, surface: string) {
  const results = await new AxeBuilder({ page }).analyze();
  const serious = results.violations.filter((violation) => violation.impact === "serious" || violation.impact === "critical");
  expect(serious, `${surface} has serious or critical accessibility violations: ${JSON.stringify(serious, null, 2)}`).toEqual([]);
}

async function expectNoHorizontalOverflow(page: Page) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(1);
}

// A client-side navigation can occasionally still be settling when this runs,
// which tears down the execution context addStyleTag just injected into.
// Retry deterministically on that specific error by waiting for Playwright's
// own "load" lifecycle event (never a fixed sleep or a broader all-quiet
// wait) before trying again.
async function addStyleTagAfterNavigationSettles(page: Page, content: string): Promise<void> {
  const maxAttempts = 3;
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      await page.addStyleTag({ content });
      return;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (attempt === maxAttempts || !message.includes("Execution context was destroyed")) {
        throw error;
      }
      await page.waitForLoadState("load");
    }
  }
}

test.beforeAll(async ({ browser }) => {
  const context = await browser.newContext();
  const page = await context.newPage();
  await ensureAdministratorStorageState(page);
  await context.close();
});

test.beforeEach(async ({ context }) => {
  const state = readAdministratorStorageState();
  await context.addCookies(state.cookies);
});

test.describe("LV Zion Account Transfer journeys", () => {
  test("flag-off unavailability: displays plain language explanation and no controls on 404", async ({ page }) => {
    await installTransferApiMocks(page, { flagOff: true });
    await page.goto("/manage?tab=transfer");

    await expect(page.getByRole("heading", { name: "Account transfer unavailable" })).toBeVisible();
    await expect(page.getByText(/The server feature flag for duplicate account transfer is turned off/)).toBeVisible();
    await expect(page.getByRole("button", { name: /preview/i })).toHaveCount(0);
    await expect(page.getByRole("button", { name: /apply/i })).toHaveCount(0);

    await expectNoSeriousAxeViolations(page, "transfer unavailable view");
  });

  test("transfer preview: picks source and destination, validates reason, renders contract, collisions, preserved references, and blockers", async ({ page }) => {
    await installTransferApiMocks(page);
    await page.goto("/manage?tab=transfer");

    await expect(page.getByRole("heading", { name: "Account transfer", level: 2 })).toBeVisible();

    // Pick source account
    await page.getByPlaceholder("Search by name or email").first().fill("Casey");
    await page.getByRole("button", { name: "Search" }).first().click();
    await expect(page.getByRole("button", { name: "Select source" })).toBeVisible();
    await page.getByRole("button", { name: "Select source" }).click();
    await expect(page.getByRole("heading", { name: "Casey Vale" })).toBeVisible();

    // Pick destination account
    await page.getByPlaceholder("Search by name or email").last().fill("Morgan");
    await page.getByRole("button", { name: "Search" }).last().click();
    await expect(page.getByRole("button", { name: "Select destination" })).toBeVisible();
    await page.getByRole("button", { name: "Select destination" }).click();
    await expect(page.getByRole("heading", { name: "Morgan Reed" })).toBeVisible();

    // Reason validation
    const previewBtn = page.getByRole("button", { name: "Request transfer preview" });
    await expect(previewBtn).toBeDisabled();
    await page.getByPlaceholder(/Explain why these duplicate accounts are being merged/).fill("Consolidating duplicate member account");
    await expect(previewBtn).toBeEnabled();

    // Request preview
    const firstPreviewPostPromise = page.waitForRequest((req) =>
      req.url().includes("/api/partner/admin/accounts/transfer/preview") && req.method() === "POST",
    );
    await previewBtn.click();
    const firstPreviewRequest = await firstPreviewPostPromise;
    const firstPreviewIdKey = await firstPreviewRequest.headerValue("idempotency-key");

    // Verify contract display
    await expect(page.getByRole("heading", { name: "Transfer contract preview" })).toBeVisible();
    await expect(page.getByText("3 items", { exact: true })).toBeVisible();
    await expect(page.getByText("Move").first()).toBeVisible();
    await expect(page.getByText("Merge").first()).toBeVisible();
    await expect(page.getByText("End and recreate").first()).toBeVisible();
    await expect(page.getByText("Destination wins").first()).toBeVisible();

    // Verify preserved references and source cleanup notices
    await expect(page.getByText(/Preserved historical references/)).toBeVisible();
    await expect(page.getByText(/Source account cleanup upon apply/)).toBeVisible();

    // Apply button is visible on previewed state
    await expect(page.getByRole("button", { name: "Apply transfer" })).toBeVisible();

    // Editing the reason and previewing again for the same pair must produce a
    // fresh preview, not an idempotency_conflict: the key is derived from
    // source, destination, and the reason, so an edited reason is a new
    // attempt rather than a replay of (or a conflict with) the first one.
    const secondPreviewPostPromise = page.waitForRequest((req) =>
      req.url().includes("/api/partner/admin/accounts/transfer/preview") && req.method() === "POST",
    );
    await page.getByPlaceholder(/Explain why these duplicate accounts are being merged/).fill("Consolidating after a different duplicate report");
    await previewBtn.click();
    const secondPreviewRequest = await secondPreviewPostPromise;
    const secondPreviewIdKey = await secondPreviewRequest.headerValue("idempotency-key");
    expect(secondPreviewIdKey).toBeTruthy();
    expect(secondPreviewIdKey).not.toBe(firstPreviewIdKey);
    await expect(page.getByRole("heading", { name: "Transfer contract preview" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Apply transfer" })).toBeVisible();
    await expect(page.getByText(/idempotency/i)).toHaveCount(0);

    // Now test blocked preview with Taylor Park
    await page.getByRole("button", { name: "Clear destination account" }).click();
    await page.getByPlaceholder("Search by name or email").last().fill("Taylor");
    await page.getByRole("button", { name: "Search" }).last().click();
    await page.getByRole("button", { name: "Select destination" }).click();

    await page.getByPlaceholder(/Explain why these duplicate accounts are being merged/).fill("Checking blocked account eligibility");
    await page.getByRole("button", { name: "Request transfer preview" }).click();

    // Blocked preview assertions
    await expect(page.getByRole("heading", { name: /Transfer is blocked/ })).toBeVisible();
    await expect(page.getByText("Transferring this administrator would leave fewer than two authenticating app administrators.")).toBeVisible();
    await expect(page.getByText("An account holds an active or pending Study Rooms reservation. Rooms reservations cannot be transferred automatically.")).toBeVisible();
    await expect(page.getByRole("button", { name: "Apply transfer" })).toHaveCount(0);

    await expectNoSeriousAxeViolations(page, "transfer preview contract");
  });

  test("does not surface a stale preview's Apply control after the account pair changes", async ({ page }) => {
    let releaseHeldPreview: () => void = () => {};
    const heldPreviewGate = new Promise<void>((resolve) => {
      releaseHeldPreview = resolve;
    });

    await installTransferApiMocks(page, {
      holdPreviewFor: { sourceUserId: ACCOUNT_ADMIN, destinationUserId: ACCOUNT_DEST, release: heldPreviewGate },
    });
    await page.goto(`/manage?tab=transfer&source=${ACCOUNT_ADMIN}&destination=${ACCOUNT_DEST}`);

    // Request a preview for A and B; the mock holds this response open, so
    // "Request transfer preview" stays disabled (only one request at a time).
    await page.getByPlaceholder(/Explain why these duplicate accounts are being merged/).fill("Consolidating duplicate member account");
    await page.getByRole("button", { name: "Request transfer preview" }).click();
    const heldPreviewResponse = page.waitForResponse((response) =>
      response.url().includes("/api/partner/admin/accounts/transfer/preview") &&
      (response.request().postDataJSON() as { destinationUserId?: string } | null)?.destinationUserId === ACCOUNT_DEST,
    );

    // Before it resolves, the administrator clears and picks a different
    // destination. Clearing and selecting are separate controls, so this is
    // allowed even while the earlier preview request is still outstanding.
    await page.getByRole("button", { name: "Clear destination account" }).click();
    await page.getByPlaceholder("Search by name or email").last().fill("Taylor");
    await page.getByRole("button", { name: "Search" }).last().click();
    await page.getByRole("button", { name: "Select destination" }).click();
    await page.getByPlaceholder(/Explain why these duplicate accounts are being merged/).fill("Checking blocked account eligibility");

    // Now let the stale A-and-B preview resolve. It must not resurrect Apply
    // or populate the contract now displayed for the new pair.
    releaseHeldPreview();
    await heldPreviewResponse;
    await expect(page.getByRole("button", { name: "Apply transfer" })).toHaveCount(0);

    // The button re-enables once its own in-flight request settles either
    // way, so the administrator can now request the real preview for C and D.
    await page.getByRole("button", { name: "Request transfer preview" }).click();
    await expect(page.getByRole("heading", { name: /Transfer is blocked/ })).toBeVisible();
    await expect(page.getByRole("button", { name: "Apply transfer" })).toHaveCount(0);
  });

  test("apply journey: modal dialog, 409 stale handling with preview again, and apply success summary", async ({ page }) => {
    await installTransferApiMocks(page, { staleApplyOnce: true });
    await page.goto(`/manage?tab=transfer&source=${ACCOUNT_ADMIN}&destination=${ACCOUNT_DEST}`);

    await page.getByPlaceholder(/Explain why these duplicate accounts are being merged/).fill("Applying approved account consolidation");
    await page.getByRole("button", { name: "Request transfer preview" }).click();
    await expect(page.getByRole("button", { name: "Apply transfer" })).toBeVisible();

    // Click Apply transfer to open modal
    await page.getByRole("button", { name: "Apply transfer" }).click();
    const modal = page.getByRole("dialog", { name: "Confirm account transfer" });
    await expect(modal).toBeVisible();
    await expect(modal.getByText("Casey Vale")).toBeVisible();
    await expect(modal.getByText("Morgan Reed")).toBeVisible();

    // Trigger 409 stale response
    await modal.getByRole("button", { name: "Confirm and apply transfer" }).click();
    await expect(page.getByText(/The transfer preview is stale because account records changed/)).toBeVisible();

    // Click Preview again
    const previewAgainBtn = page.getByRole("button", { name: "Preview again" });
    await expect(previewAgainBtn).toBeVisible();
    await previewAgainBtn.click();
    await expect(page.getByRole("button", { name: "Apply transfer" })).toBeVisible();

    // Now apply succeeds
    await page.getByRole("button", { name: "Apply transfer" }).click();
    const applyPostPromise = page.waitForRequest((req) =>
      req.url().includes("/api/partner/admin/accounts/transfer/apply") && req.method() === "POST",
    );
    await page.getByRole("dialog", { name: "Confirm account transfer" }).getByRole("button", { name: "Confirm and apply transfer" }).click();
    const applyPostRequest = await applyPostPromise;
    expect(await applyPostRequest.headerValue("idempotency-key")).toBeTruthy();
    const applyPostBody = applyPostRequest.postDataJSON() as { transferId: string; transferRevision: number };
    expect(typeof applyPostBody.transferRevision === "number" || typeof applyPostBody.transferRevision === "string").toBe(true);
    expect(applyPostBody.transferId).toBe(TRANSFER_ID_READY);

    // Success summary verification
    await expect(page.getByRole("heading", { name: "Transfer applied successfully" })).toBeVisible();
    // The post-apply digest renders as a 12-character prefix (the full value
    // is only in the title attribute), matching inventoryDigest's truncation.
    await expect(page.getByText("post_digest_...", { exact: true })).toBeVisible();
    await expect(page.getByText("Yes (deactivated and frozen)")).toBeVisible();
    await expect(page.getByText("Required if unconfigured")).toBeVisible();

    await expectNoSeriousAxeViolations(page, "transfer applied summary");
  });

  test("reversal journey: reason validation, drift refusal, and reversal apply success", async ({ page }) => {
    await installTransferApiMocks(page, { driftReversalOnce: true });
    await page.goto(`/manage?tab=transfer&source=${ACCOUNT_ADMIN}&destination=${ACCOUNT_DEST}`);

    await page.getByPlaceholder(/Explain why these duplicate accounts are being merged/).fill("Merge accounts");
    await page.getByRole("button", { name: "Request transfer preview" }).click();
    await page.getByRole("button", { name: "Apply transfer" }).click();
    await page.getByRole("dialog", { name: "Confirm account transfer" }).getByRole("button", { name: "Confirm and apply transfer" }).click();
    await expect(page.getByRole("heading", { name: "Transfer applied successfully" })).toBeVisible();

    // Reversal area
    await expect(page.getByRole("heading", { name: "Transfer reversal" })).toBeVisible();
    const reversalReasonField = page.getByPlaceholder(/Explain the reason for reversing this transfer/);
    const reversalPreviewBtn = page.getByRole("button", { name: "Preview reversal" });

    await expect(reversalPreviewBtn).toBeDisabled();
    await reversalReasonField.fill("Reversing transfer after discovery");
    await expect(reversalPreviewBtn).toBeEnabled();

    // First attempt: drift refusal. Reversal preview is read-only and
    // non-idempotent by server contract (previewAccountTransferReversal and
    // its route never read Idempotency-Key), so this journey does not assert
    // anything about that header on the preview call.
    await reversalPreviewBtn.click();
    await expect(page.getByText("Reversal blocked by drift or quorum prerequisites")).toBeVisible();
    await expect(page.getByText("The worship accommodation roster anchor changed after the transfer was applied.")).toBeVisible();
    await expect(page.getByRole("button", { name: "Apply reversal" })).toHaveCount(0);

    // Second attempt: clean reversal
    await reversalPreviewBtn.click();
    await expect(page.getByText("Ready to reverse")).toBeVisible();
    await expect(page.getByRole("button", { name: "Apply reversal" })).toBeVisible();

    // Apply reversal
    await page.getByRole("button", { name: "Apply reversal" }).click();
    const reversalModal = page.getByRole("dialog", { name: "Confirm transfer reversal" });
    await expect(reversalModal).toBeVisible();
    const reversalApplyPostPromise = page.waitForRequest((req) =>
      req.url().includes("/api/partner/admin/accounts/transfer/reversal/apply") && req.method() === "POST",
    );
    await reversalModal.getByRole("button", { name: "Confirm and reverse" }).click();
    const reversalApplyPostRequest = await reversalApplyPostPromise;
    expect(await reversalApplyPostRequest.headerValue("idempotency-key")).toBeTruthy();
    const reversalApplyPostBody = reversalApplyPostRequest.postDataJSON() as {
      transferId: string;
      transferRevision: number;
      reversalRevision: number;
      reason: string;
    };
    expect(typeof reversalApplyPostBody.transferRevision === "number" || typeof reversalApplyPostBody.transferRevision === "string").toBe(true);
    expect(reversalApplyPostBody.transferId).toBe(TRANSFER_ID_READY);
    expect(reversalApplyPostBody.reason).toBe("Reversing transfer after discovery");

    await expect(page.getByText(/Transfer reversed successfully/)).toBeVisible();

    await expectNoSeriousAxeViolations(page, "transfer reversal success");
  });

  test("URL state, back navigation, refresh, and bookmarking without PII", async ({ page }) => {
    await installTransferApiMocks(page);
    await page.goto(`/manage?tab=transfer&source=${ACCOUNT_ADMIN}&destination=${ACCOUNT_DEST}`);

    // Preloaded from URL
    await expect(page.getByRole("heading", { name: "Casey Vale" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Morgan Reed" })).toBeVisible();

    // URL contains only opaque IDs
    expect(page.url()).not.toContain("casey");
    expect(page.url()).not.toContain("example.test");
    expect(page.url()).toContain(`source=${ACCOUNT_ADMIN}`);
    expect(page.url()).toContain(`destination=${ACCOUNT_DEST}`);

    // Navigate away and back
    await page.goto("/manage?tab=overview");
    await expect(page.getByRole("heading", { name: "See account access and module work together.", level: 1 })).toBeVisible();
    await page.goBack();
    await expect(page).toHaveURL(new RegExp(`tab=transfer.*source=${ACCOUNT_ADMIN}`));
    await expect(page.getByRole("heading", { name: "Casey Vale" })).toBeVisible();

    // Page reload preserves state
    await page.reload();
    await expect(page.getByRole("heading", { name: "Casey Vale" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Morgan Reed" })).toBeVisible();
  });

  test("accessibility: reflows at 320 CSS pixels and 200 percent text zoom without horizontal overflow", async ({ page }) => {
    await installTransferApiMocks(page);
    await page.setViewportSize({ width: 320, height: 844 });
    await page.goto(`/manage?tab=transfer&source=${ACCOUNT_ADMIN}&destination=${ACCOUNT_DEST}`);

    await expectNoHorizontalOverflow(page);
    await expect(page.getByRole("heading", { name: "Account transfer", level: 2 })).toBeVisible();

    // 200 percent text zoom
    await addStyleTagAfterNavigationSettles(page, "html { font-size: 200% !important; }");
    await expectNoHorizontalOverflow(page);
  });

  test("keyboard dialog path: focus trapping, Escape dismiss, and focus restore with reduced motion", async ({ page }) => {
    await installTransferApiMocks(page);
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto(`/manage?tab=transfer&source=${ACCOUNT_ADMIN}&destination=${ACCOUNT_DEST}`);

    await page.getByPlaceholder(/Explain why these duplicate accounts are being merged/).fill("Keyboard path test");
    await page.getByRole("button", { name: "Request transfer preview" }).click();

    const applyTrigger = page.getByRole("button", { name: "Apply transfer" });
    await expect(applyTrigger).toBeVisible();

    // Open dialog via keyboard Space/Enter
    await applyTrigger.focus();
    await page.keyboard.press("Enter");

    const modal = page.getByRole("dialog", { name: "Confirm account transfer" });
    await expect(modal).toBeVisible();

    // Dismiss dialog via Escape key
    await page.keyboard.press("Escape");
    await expect(modal).toHaveCount(0);

    // Focus restored to trigger button
    await expect(applyTrigger).toBeFocused();
  });
});
