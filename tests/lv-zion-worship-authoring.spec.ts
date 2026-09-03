import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page, type Route } from "@playwright/test";

/**
 * Section 8B: the Vercel Worship authoring UI and the schedule-authority
 * transition surface. Every authoring route is mocked with `page.route`;
 * nothing here touches a real database. The fictional Administrator
 * ("Worship Preview Administrator") and every fixture id are invented for
 * this journey only.
 */

async function fulfillJson(route: Route, value: unknown, status = 200) {
  await route.fulfill({
    status,
    contentType: "application/json",
    body: JSON.stringify(value),
  });
}

async function fulfillError(route: Route, code: string, message: string, status: number) {
  await fulfillJson(route, { error: { code, message } }, status);
}

async function openAdministration(page: Page) {
  const button = page.getByRole("button", { name: "Administration", exact: true });
  if (!(await button.isVisible())) {
    await page.getByRole("button", { name: "Menu" }).click();
  }
  await button.click();
}

async function expectNoCriticalAccessibilityIssues(page: Page) {
  const result = await new AxeBuilder({ page }).analyze();
  expect(
    result.violations.filter(
      (violation) => violation.impact === "critical" || violation.impact === "serious",
    ),
  ).toEqual([]);
}

function sectionByHeading(page: Page, name: string | RegExp) {
  return page.locator("section").filter({ has: page.getByRole("heading", { name }) });
}

const AUTHORING_URL = "/worship-preview?role=coordinator&screen=schedule&live=1&admin=1";

type AuthoritativeSource = "firebase" | "vercel";

interface AuthorityStateFixture {
  scope: string;
  authoritativeSource: AuthoritativeSource;
  authorityRevision: number;
  transitionedAtMs: number | null;
  evidenceSequence: number | null;
  evidenceFullSha256: string | null;
  vercelWriteCount: number;
  firstVercelWriteAtMs: number | null;
}

interface SyncStatusFixture {
  source: string;
  lastAdoptedSequence: number;
  lastAdoptedMode: string;
  lastSnapshotId: string;
  lastFullSha256: string;
  lastAdoptedAtMs: number;
  serviceCount: number;
  stagedPartCount: number;
  openUnresolvedCount: number;
  authoritativeSource: AuthoritativeSource;
  authorityRevision: number;
}

const AUTHORITY_FIREBASE: AuthorityStateFixture = {
  scope: "lv_zion_worship",
  authoritativeSource: "firebase",
  authorityRevision: 0,
  transitionedAtMs: null,
  evidenceSequence: null,
  evidenceFullSha256: null,
  vercelWriteCount: 0,
  firstVercelWriteAtMs: null,
};

const SYNC_STATUS: SyncStatusFixture = {
  source: "lv-zion-worship-duty",
  lastAdoptedSequence: 42,
  lastAdoptedMode: "full",
  lastSnapshotId: "snap_reviewed",
  lastFullSha256: "a".repeat(64),
  lastAdoptedAtMs: Date.parse("2026-09-01T00:00:00.000Z"),
  serviceCount: 12,
  stagedPartCount: 0,
  openUnresolvedCount: 0,
  authoritativeSource: "firebase",
  authorityRevision: 0,
};

function authorityStatusFixture(overrides: {
  authority?: Partial<AuthorityStateFixture>;
  sync?: Partial<SyncStatusFixture>;
  transitions?: unknown[];
} = {}) {
  return {
    authority: { ...AUTHORITY_FIREBASE, ...overrides.authority },
    sync: { ...SYNC_STATUS, ...overrides.sync },
    maxEvidenceAgeMs: 3_600_000,
    databaseNowMs: Date.parse("2026-09-01T00:30:00.000Z"),
    evidenceAgeMs: 30 * 60 * 1000,
    transitions: overrides.transitions ?? [],
  };
}

const EDITABLE_SERVICE = {
  id: "wsvc_editable1",
  serviceDate: "2026-09-08",
  serviceSlot: "tuesday",
  name: "Tuesday service",
  localStartTime: "19:00",
  durationMinutes: 75,
  timezone: "America/Los_Angeles",
  choirSong: null as string | null,
  state: "draft",
  source: "generated",
  version: 1,
  publishedAt: null as string | null,
  bridgeOwned: false,
};

const BRIDGE_SERVICE = {
  id: "wsvc_bridge1",
  serviceDate: "2026-09-06",
  serviceSlot: "saturday_afternoon",
  name: "Sabbath service",
  localStartTime: "14:00",
  durationMinutes: 90,
  timezone: "America/Los_Angeles",
  choirSong: "Amazing Grace",
  state: "published",
  source: "generated",
  version: 3,
  publishedAt: "2026-09-01T20:00:00.000Z",
  bridgeOwned: true,
};

function listingFixture(services: unknown[], authority: AuthorityStateFixture = AUTHORITY_FIREBASE) {
  return {
    authority,
    services,
    bridgeServices: [
      {
        serviceId: "fbsvc_1",
        serviceDate: "2026-09-13",
        serviceTime: "10:00",
        serviceLabel: "Saturday",
        worshipLabel: "Sabbath service",
        choirSong: null,
        adoptedSequence: 42,
        adoptedAtMs: Date.parse("2026-09-01T00:00:00.000Z"),
      },
    ],
  };
}

/** Routes every request outside the caller's explicit branches to `{}`. */
async function routeWorship(page: Page, handle: (route: Route, path: string) => Promise<boolean>) {
  await page.route("**/api/worship/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (await handle(route, path)) return;
    await fulfillJson(route, {});
  });
}

test("shows the not-enabled notice and no forms when the authoring routes answer 404", async ({ page }) => {
  await routeWorship(page, async (route, path) => {
    if (path === "/api/worship/services/manage" || path === "/api/worship/services/manage/authority") {
      await fulfillError(route, "not_found", "Resource not found.", 404);
      return true;
    }
    return false;
  });

  await page.goto(AUTHORING_URL);
  await openAdministration(page);

  // The pre-existing sections in WorshipAdminPanel show this exact notice
  // text too (their own authoringEnabled prop is false on this preview
  // route), so the check is scoped to this section rather than the whole
  // page to avoid matching more than one element.
  const authoringSection = sectionByHeading(page, "Create, edit, publish, and hand off the schedule");
  await expect(
    authoringSection.getByText("Worship authoring is not enabled yet. Firebase remains the schedule authority."),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: "Create service" })).toHaveCount(0);
});

test("creates a service with the Idempotency-Key header and shows success only after the server responds", async ({
  page,
}) => {
  let createRequestHeaders: Record<string, string> | null = null;
  const releaseCreateRef: { current: (() => void) | null } = { current: null };

  await routeWorship(page, async (route, path) => {
    if (path === "/api/worship/services/manage" && route.request().method() === "GET") {
      await fulfillJson(route, listingFixture([]));
      return true;
    }
    if (path === "/api/worship/services/manage/authority" && route.request().method() === "GET") {
      await fulfillJson(route, authorityStatusFixture());
      return true;
    }
    if (path === "/api/worship/services/manage" && route.request().method() === "POST") {
      createRequestHeaders = route.request().headers();
      await new Promise<void>((resolve) => {
        releaseCreateRef.current = resolve;
      });
      await fulfillJson(
        route,
        {
          service: { ...EDITABLE_SERVICE, id: "wsvc_new1", name: "Trumpets service", version: 1 },
          authority: AUTHORITY_FIREBASE,
        },
        201,
      );
      return true;
    }
    return false;
  });

  await page.goto(AUTHORING_URL);
  await openAdministration(page);

  const createSection = sectionByHeading(page, "Vercel-authored services");
  await createSection.getByLabel("Service date").fill("2026-09-10");
  await createSection.getByLabel("Worship label").fill("Trumpets service");
  await createSection.getByLabel("Local start time").fill("18:00");
  await createSection.getByLabel("Duration in minutes").fill("90");
  await createSection.getByRole("button", { name: "Create service" }).click();

  await expect.poll(() => createRequestHeaders?.["idempotency-key"]).toBeTruthy();
  expect(createRequestHeaders?.["idempotency-key"]).toMatch(/^wship-worship_service_create-new-/);

  await expect(createSection.getByText(/Created/)).toHaveCount(0);
  releaseCreateRef.current?.();
  await expect(createSection.getByText('Created "Trumpets service" at revision 1.')).toBeVisible();

  await expectNoCriticalAccessibilityIssues(page);
});

test("edits a service with expectedRevision, shows revision_mismatch in plain language, and keeps the form", async ({
  page,
}) => {
  let editBody: Record<string, unknown> | null = null;

  await routeWorship(page, async (route, path) => {
    if (path === "/api/worship/services/manage" && route.request().method() === "GET") {
      await fulfillJson(route, listingFixture([EDITABLE_SERVICE]));
      return true;
    }
    if (path === "/api/worship/services/manage/authority") {
      await fulfillJson(route, authorityStatusFixture());
      return true;
    }
    if (path === `/api/worship/services/${EDITABLE_SERVICE.id}/manage` && route.request().method() === "GET") {
      await fulfillJson(route, {
        service: EDITABLE_SERVICE,
        authority: AUTHORITY_FIREBASE,
        history: [{ id: "wrev_1", serviceId: EDITABLE_SERVICE.id, version: 1, action: "create", fields: EDITABLE_SERVICE, actorUserId: "usr_admin", reason: null, rolledBackFromVersion: null, createdAtMs: Date.now() }],
        auditEvents: [{ id: "waud_1", action: "worship_service_created", actorUserId: "usr_admin", reason: null, createdAt: "2026-09-01T00:00:00.000Z" }],
      });
      return true;
    }
    if (path === `/api/worship/services/${EDITABLE_SERVICE.id}/manage` && route.request().method() === "PATCH") {
      editBody = route.request().postDataJSON() as Record<string, unknown>;
      await fulfillError(
        route,
        "revision_mismatch",
        "This service moved to revision 2 while you were editing revision 1. Reload and try again.",
        409,
      );
      return true;
    }
    return false;
  });

  await page.goto(AUTHORING_URL);
  await openAdministration(page);
  await page.getByRole("button", { name: `Manage ${EDITABLE_SERVICE.name}` }).click();

  const detailSection = sectionByHeading(page, /^Managing/);
  await expect(detailSection.getByRole("heading", { name: "Managing Tuesday service" })).toBeVisible();
  await detailSection.getByLabel("Worship label").fill("Tuesday service, revised");
  await detailSection.getByRole("button", { name: "Save changes" }).click();

  await expect(editBody).not.toBeNull();
  expect(editBody).toMatchObject({ expectedRevision: 1 });

  await expect(
    detailSection.getByText(
      "This service moved to revision 2 while you were editing revision 1. Reload and try again.",
    ),
  ).toBeVisible();
  await expect(detailSection.getByLabel("Worship label")).toHaveValue("Tuesday service, revised");
});

test("publishes a service and shows the revision from the server response", async ({ page }) => {
  await routeWorship(page, async (route, path) => {
    if (path === "/api/worship/services/manage" && route.request().method() === "GET") {
      await fulfillJson(route, listingFixture([EDITABLE_SERVICE]));
      return true;
    }
    if (path === "/api/worship/services/manage/authority") {
      await fulfillJson(route, authorityStatusFixture());
      return true;
    }
    if (path === `/api/worship/services/${EDITABLE_SERVICE.id}/manage` && route.request().method() === "GET") {
      await fulfillJson(route, {
        service: EDITABLE_SERVICE,
        authority: AUTHORITY_FIREBASE,
        history: [],
        auditEvents: [],
      });
      return true;
    }
    if (path === `/api/worship/services/${EDITABLE_SERVICE.id}/manage` && route.request().method() === "POST") {
      const body = route.request().postDataJSON() as Record<string, unknown>;
      expect(body.action).toBe("publish");
      await fulfillJson(route, {
        service: { ...EDITABLE_SERVICE, state: "published", version: 2, publishedAt: "2026-09-01T20:00:00.000Z" },
        authority: AUTHORITY_FIREBASE,
      });
      return true;
    }
    return false;
  });

  await page.goto(AUTHORING_URL);
  await openAdministration(page);
  await page.getByRole("button", { name: `Manage ${EDITABLE_SERVICE.name}` }).click();

  const detailSection = sectionByHeading(page, /^Managing/);
  await detailSection.getByRole("button", { name: "Publish" }).click();
  await expect(detailSection.getByText("Published as revision 2.")).toBeVisible();
});

test("cancels a service through the dialog with a reason and restores focus afterward", async ({ page }) => {
  // Stateful: the section refetches this service's detail right after the
  // cancel succeeds, so the GET handler must reflect the cancellation too,
  // or that refetch would silently revert the optimistic "cancelled" state
  // back to the original draft one.
  let currentService = EDITABLE_SERVICE;
  await routeWorship(page, async (route, path) => {
    if (path === "/api/worship/services/manage" && route.request().method() === "GET") {
      await fulfillJson(route, listingFixture([currentService]));
      return true;
    }
    if (path === "/api/worship/services/manage/authority") {
      await fulfillJson(route, authorityStatusFixture());
      return true;
    }
    if (path === `/api/worship/services/${EDITABLE_SERVICE.id}/manage` && route.request().method() === "GET") {
      await fulfillJson(route, {
        service: currentService,
        authority: AUTHORITY_FIREBASE,
        history: [],
        auditEvents: [],
      });
      return true;
    }
    if (path === `/api/worship/services/${EDITABLE_SERVICE.id}/cancel` && route.request().method() === "POST") {
      const body = route.request().postDataJSON() as Record<string, unknown>;
      expect(body.reason).toBe("No longer needed");
      currentService = { ...EDITABLE_SERVICE, state: "cancelled", version: 2 };
      await fulfillJson(route, { service: currentService, authority: AUTHORITY_FIREBASE });
      return true;
    }
    return false;
  });

  await page.goto(AUTHORING_URL);
  await openAdministration(page);
  await page.getByRole("button", { name: `Manage ${EDITABLE_SERVICE.name}` }).click();

  const detailSection = sectionByHeading(page, /^Managing/);
  const cancelButton = detailSection.getByRole("button", { name: "Cancel this service" });
  await cancelButton.click();

  const dialog = page.getByRole("alertdialog");
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Cancel the service" })).toBeFocused();
  await dialog.getByLabel("Reason for cancellation").fill("No longer needed");
  await dialog.getByRole("button", { name: "Cancel the service" }).click();

  await expect(dialog).toHaveCount(0);
  await expect(detailSection.getByText("Cancelled at revision 2.")).toBeVisible();
  await expect(cancelButton).toHaveCount(0);
  await expect(detailSection.getByText("This service is cancelled. Create a new service instead.")).toBeVisible();

  await expectNoCriticalAccessibilityIssues(page);
});

test("rolls back a service to a prior revision and shows history and audit", async ({ page }) => {
  const priorFields = { ...EDITABLE_SERVICE, name: "Tuesday service, original" };

  await routeWorship(page, async (route, path) => {
    if (path === "/api/worship/services/manage" && route.request().method() === "GET") {
      await fulfillJson(route, listingFixture([{ ...EDITABLE_SERVICE, version: 2 }]));
      return true;
    }
    if (path === "/api/worship/services/manage/authority") {
      await fulfillJson(route, authorityStatusFixture());
      return true;
    }
    if (path === `/api/worship/services/${EDITABLE_SERVICE.id}/manage` && route.request().method() === "GET") {
      await fulfillJson(route, {
        service: { ...EDITABLE_SERVICE, version: 2 },
        authority: AUTHORITY_FIREBASE,
        history: [
          {
            id: "wrev_1",
            serviceId: EDITABLE_SERVICE.id,
            version: 1,
            action: "create",
            fields: priorFields,
            actorUserId: "usr_admin",
            reason: null,
            rolledBackFromVersion: null,
            createdAtMs: Date.now(),
          },
          {
            id: "wrev_2",
            serviceId: EDITABLE_SERVICE.id,
            version: 2,
            action: "edit",
            fields: EDITABLE_SERVICE,
            actorUserId: "usr_admin",
            reason: "Renamed",
            rolledBackFromVersion: null,
            createdAtMs: Date.now(),
          },
        ],
        auditEvents: [
          { id: "waud_1", action: "worship_service_created", actorUserId: "usr_admin", reason: null, createdAt: "2026-09-01T00:00:00.000Z" },
          { id: "waud_2", action: "worship_service_edited", actorUserId: "usr_admin", reason: "Renamed", createdAt: "2026-09-01T00:05:00.000Z" },
        ],
      });
      return true;
    }
    if (path === `/api/worship/services/${EDITABLE_SERVICE.id}/manage` && route.request().method() === "POST") {
      const body = route.request().postDataJSON() as Record<string, unknown>;
      expect(body).toMatchObject({ action: "rollback", expectedRevision: 2, targetRevision: 1 });
      await fulfillJson(route, {
        service: { ...priorFields, version: 3 },
        authority: AUTHORITY_FIREBASE,
      });
      return true;
    }
    return false;
  });

  await page.goto(AUTHORING_URL);
  await openAdministration(page);
  await page.getByRole("button", { name: `Manage ${EDITABLE_SERVICE.name}` }).click();

  const detailSection = sectionByHeading(page, /^Managing/);
  await expect(detailSection.getByText(/v1 · create/)).toBeVisible();
  await expect(detailSection.getByText(/v2 · edit.*Renamed/)).toBeVisible();
  await expect(detailSection.getByText(/worship_service_created/)).toBeVisible();
  await expect(detailSection.getByText(/worship_service_edited.*Renamed/)).toBeVisible();

  await detailSection.getByLabel("Roll back to").selectOption("1");
  await detailSection.getByRole("button", { name: "Roll back the service" }).click();

  const dialog = page.getByRole("alertdialog");
  await dialog.getByLabel("Reason for rollback").fill("Reverting a mistaken rename");
  await dialog.getByRole("button", { name: "Roll back the service" }).click();

  await expect(dialog).toHaveCount(0);
  await expect(detailSection.getByText(/Rolled back to a revision 1 snapshot; now revision 3\./)).toBeVisible();
});

test("marks a bridge-owned service read-only with the reason while Firebase is authoritative", async ({ page }) => {
  await routeWorship(page, async (route, path) => {
    if (path === "/api/worship/services/manage" && route.request().method() === "GET") {
      await fulfillJson(route, listingFixture([BRIDGE_SERVICE]));
      return true;
    }
    if (path === "/api/worship/services/manage/authority") {
      await fulfillJson(route, authorityStatusFixture());
      return true;
    }
    if (path === `/api/worship/services/${BRIDGE_SERVICE.id}/manage` && route.request().method() === "GET") {
      await fulfillJson(route, {
        service: BRIDGE_SERVICE,
        authority: AUTHORITY_FIREBASE,
        history: [],
        auditEvents: [],
      });
      return true;
    }
    return false;
  });

  await page.goto(AUTHORING_URL);
  await openAdministration(page);

  const listSection = sectionByHeading(page, "Vercel-authored services");
  await expect(
    listSection.getByText(
      "Firebase still owns this service. Complete the authority transition before editing it here.",
    ),
  ).toBeVisible();

  await page.getByRole("button", { name: `Manage ${BRIDGE_SERVICE.name}` }).click();
  const detailSection = sectionByHeading(page, /^Managing/);
  await expect(
    detailSection.getByText(
      "Firebase still owns this service. Complete the authority transition before editing it here.",
    ),
  ).toBeVisible();
  await expect(detailSection.getByRole("button", { name: "Save changes" })).toHaveCount(0);
  await expect(detailSection.getByRole("button", { name: "Publish" })).toHaveCount(0);
  await expect(detailSection.getByRole("button", { name: "Cancel this service" })).toHaveCount(0);
});

test("renders the schedule authority status", async ({ page }) => {
  await routeWorship(page, async (route, path) => {
    if (path === "/api/worship/services/manage" && route.request().method() === "GET") {
      await fulfillJson(route, listingFixture([]));
      return true;
    }
    if (path === "/api/worship/services/manage/authority") {
      await fulfillJson(route, authorityStatusFixture());
      return true;
    }
    return false;
  });

  await page.goto(AUTHORING_URL);
  await openAdministration(page);

  const authoritySection = sectionByHeading(page, "Schedule authority");
  await expect(authoritySection.getByText("Firebase is authoritative")).toBeVisible();
  await expect(authoritySection.getByText("Authority revision 0")).toBeVisible();
  await expect(authoritySection.getByText("Last adopted sequence 42")).toBeVisible();
  await expect(authoritySection.getByText(`Last snapshot hash ${"a".repeat(12)}`)).toBeVisible();
  await expect(authoritySection.getByText("0 staged parts")).toBeVisible();
  await expect(authoritySection.getByText("0 unresolved names")).toBeVisible();
});

test("shows the transition dialog evidence and sends the reason with the expected values", async ({ page }) => {
  let transitionBody: Record<string, unknown> | null = null;

  await routeWorship(page, async (route, path) => {
    if (path === "/api/worship/services/manage" && route.request().method() === "GET") {
      await fulfillJson(route, listingFixture([]));
      return true;
    }
    if (path === "/api/worship/services/manage/authority" && route.request().method() === "GET") {
      await fulfillJson(route, authorityStatusFixture());
      return true;
    }
    if (path === "/api/worship/services/manage/authority" && route.request().method() === "POST") {
      transitionBody = route.request().postDataJSON() as Record<string, unknown>;
      await fulfillJson(route, {
        authority: { ...AUTHORITY_FIREBASE, authoritativeSource: "vercel", authorityRevision: 1 },
        transition: {
          id: "watr_1",
          action: "transition_to_vercel",
          fromSource: "firebase",
          toSource: "vercel",
          fromAuthorityRevision: 0,
          toAuthorityRevision: 1,
          succeeded: true,
          outcome: "transitioned",
          reason: "Final sync verified",
          actorUserId: "usr_admin",
          evidenceSequence: 42,
          evidenceFullSha256: "a".repeat(64),
          evidenceAdoptedAtMs: SYNC_STATUS.lastAdoptedAtMs,
          evidenceServiceCount: 12,
          stagedPartCount: 0,
          unresolvedCount: 0,
          vercelWriteCount: 0,
          decidedAtMs: Date.now(),
        },
      });
      return true;
    }
    return false;
  });

  await page.goto(AUTHORING_URL);
  await openAdministration(page);

  const authoritySection = sectionByHeading(page, "Schedule authority");
  await authoritySection.getByRole("button", { name: "Move authority to LV Zion" }).click();

  const dialog = page.getByRole("alertdialog");
  await expect(dialog.getByText("Expected authority revision: 0")).toBeVisible();
  await expect(dialog.getByText("Expected last adopted sequence: 42")).toBeVisible();
  await expect(dialog.getByText(`Expected snapshot hash: ${"a".repeat(12)}`)).toBeVisible();
  await dialog.getByLabel("Reason for authority transition").fill("Final sync verified");
  await dialog.getByRole("button", { name: "Move authority to LV Zion" }).click();

  await expect(dialog).toHaveCount(0);
  expect(transitionBody).toMatchObject({
    action: "transition_to_vercel",
    expectedAuthorityRevision: 0,
    expectedLastAdoptedSequence: 42,
    expectedFullSha256: "a".repeat(64),
    reason: "Final sync verified",
  });
  await expect(
    authoritySection.getByText("Authority moved from firebase to vercel at revision 1."),
  ).toBeVisible();

  await expectNoCriticalAccessibilityIssues(page);
});

test("explains authority_frozen_reconcile_required in plain language", async ({ page }) => {
  await routeWorship(page, async (route, path) => {
    if (path === "/api/worship/services/manage" && route.request().method() === "GET") {
      await fulfillJson(route, listingFixture([], { ...AUTHORITY_FIREBASE, authoritativeSource: "vercel", authorityRevision: 1 }));
      return true;
    }
    if (path === "/api/worship/services/manage/authority" && route.request().method() === "GET") {
      await fulfillJson(
        route,
        authorityStatusFixture({
          authority: { authoritativeSource: "vercel", authorityRevision: 1, vercelWriteCount: 2 },
          sync: { authoritativeSource: "vercel", authorityRevision: 1 },
        }),
      );
      return true;
    }
    if (path === "/api/worship/services/manage/authority" && route.request().method() === "POST") {
      await fulfillError(
        route,
        "authority_frozen_reconcile_required",
        "A Vercel-authored change has already landed, so an automatic rollback is no longer safe. Reconcile the two sides instead.",
        409,
      );
      return true;
    }
    return false;
  });

  await page.goto(AUTHORING_URL);
  await openAdministration(page);

  const authoritySection = sectionByHeading(page, "Schedule authority");
  await expect(authoritySection.getByText("Vercel is authoritative")).toBeVisible();
  await authoritySection.getByRole("button", { name: "Return authority to Firebase" }).click();

  const dialog = page.getByRole("alertdialog");
  await dialog.getByLabel("Reason for authority rollback").fill("Reconciling a mismatch");
  await dialog.getByRole("button", { name: "Return authority to Firebase" }).click();

  await expect(
    dialog.getByText(
      "A Vercel-authored change has already landed, so an automatic rollback is no longer safe. Reconcile the two sides instead.",
    ),
  ).toBeVisible();
});

test("themes the portaled confirmation dialog and keeps its buttons at the 44px touch target", async ({ page }) => {
  // The dialog portals to document.body, outside the WorshipTimelineApp root
  // that carries the theme classes and CSS custom properties. A prior
  // regression left the dialog rendering as bare unstyled text with no
  // minimum control height; this test checks the actual computed styles
  // rather than trusting a class name to be present.
  await routeWorship(page, async (route, path) => {
    if (path === "/api/worship/services/manage" && route.request().method() === "GET") {
      await fulfillJson(route, listingFixture([]));
      return true;
    }
    if (path === "/api/worship/services/manage/authority") {
      await fulfillJson(route, authorityStatusFixture());
      return true;
    }
    return false;
  });

  await page.goto(AUTHORING_URL);
  await openAdministration(page);

  const authoritySection = sectionByHeading(page, "Schedule authority");
  await authoritySection.getByRole("button", { name: "Move authority to LV Zion" }).click();

  const dialog = page.getByRole("alertdialog");
  await expect(dialog).toBeVisible();

  const confirmButton = dialog.getByRole("button", { name: "Move authority to LV Zion" });
  const buttonStyle = await confirmButton.evaluate((element) => {
    const computed = window.getComputedStyle(element);
    return { minHeight: parseFloat(computed.minHeight), backgroundColor: computed.backgroundColor };
  });
  expect(buttonStyle.minHeight).toBeGreaterThanOrEqual(44);
  expect(buttonStyle.backgroundColor).not.toBe("rgba(0, 0, 0, 0)");
  expect(buttonStyle.backgroundColor).not.toBe("transparent");

  // The wrapper the dialog clones the live theme classes onto. Its class
  // list cannot be compared to a hashed CSS Module name from a plain
  // Playwright spec, so this checks what the classes are supposed to
  // produce instead: a real, non-transparent, theme-colored background
  // (proving the custom properties actually inherited) and a wrapper that
  // contributes no layout of its own.
  const themeWrapper = page.locator("[data-worship-dialog-theme-wrapper]");
  await expect(themeWrapper).toHaveCount(1);
  const wrapperInfo = await themeWrapper.evaluate((element) => ({
    className: element.className,
    display: window.getComputedStyle(element).display,
  }));
  expect(wrapperInfo.className.trim().length).toBeGreaterThan(0);
  expect(wrapperInfo.display).toBe("contents");

  await expectNoCriticalAccessibilityIssues(page);
});

test("stays usable at phone (390x844) and desktop (1440x900) widths", async ({ page }) => {
  await routeWorship(page, async (route, path) => {
    if (path === "/api/worship/services/manage" && route.request().method() === "GET") {
      await fulfillJson(route, listingFixture([EDITABLE_SERVICE]));
      return true;
    }
    if (path === "/api/worship/services/manage/authority") {
      await fulfillJson(route, authorityStatusFixture());
      return true;
    }
    return false;
  });

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(AUTHORING_URL);
  await openAdministration(page);
  await expect(page.getByRole("button", { name: "Create service" })).toBeVisible();
  await expect(page.getByRole("button", { name: `Manage ${EDITABLE_SERVICE.name}` })).toBeVisible();
  const phoneScrollWidth = await page.evaluate(() => document.documentElement.scrollWidth);
  const phoneClientWidth = await page.evaluate(() => document.documentElement.clientWidth);
  expect(phoneScrollWidth).toBeLessThanOrEqual(phoneClientWidth + 1);

  await page.setViewportSize({ width: 1440, height: 900 });
  await expect(page.getByRole("button", { name: "Create service" })).toBeVisible();
  const desktopScrollWidth = await page.evaluate(() => document.documentElement.scrollWidth);
  const desktopClientWidth = await page.evaluate(() => document.documentElement.clientWidth);
  expect(desktopScrollWidth).toBeLessThanOrEqual(desktopClientWidth + 1);
});

test("supports a keyboard-only path from opening the panel to a confirmed action", async ({ page }) => {
  await routeWorship(page, async (route, path) => {
    if (path === "/api/worship/services/manage" && route.request().method() === "GET") {
      await fulfillJson(route, listingFixture([EDITABLE_SERVICE]));
      return true;
    }
    if (path === "/api/worship/services/manage/authority") {
      await fulfillJson(route, authorityStatusFixture());
      return true;
    }
    if (path === `/api/worship/services/${EDITABLE_SERVICE.id}/manage` && route.request().method() === "GET") {
      await fulfillJson(route, {
        service: EDITABLE_SERVICE,
        authority: AUTHORITY_FIREBASE,
        history: [],
        auditEvents: [],
      });
      return true;
    }
    if (path === `/api/worship/services/${EDITABLE_SERVICE.id}/cancel` && route.request().method() === "POST") {
      await fulfillJson(route, {
        service: { ...EDITABLE_SERVICE, state: "cancelled", version: 2 },
        authority: AUTHORITY_FIREBASE,
      });
      return true;
    }
    return false;
  });

  await page.goto(AUTHORING_URL);
  await openAdministration(page);

  await page.getByRole("button", { name: `Manage ${EDITABLE_SERVICE.name}` }).focus();
  await page.keyboard.press("Enter");

  const detailSection = sectionByHeading(page, /^Managing/);
  await detailSection.getByRole("button", { name: "Cancel this service" }).focus();
  await page.keyboard.press("Enter");

  const dialog = page.getByRole("alertdialog");
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Cancel the service" })).toBeFocused();

  // Escape dismisses and restores focus to the button that opened it.
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(detailSection.getByRole("button", { name: "Cancel this service" })).toBeFocused();

  // Re-open with the keyboard, tab to the reason field, type, tab past the
  // "Keep the service" button, and confirm.
  await page.keyboard.press("Enter");
  await expect(dialog).toBeVisible();
  await expect(dialog.getByLabel("Reason for cancellation")).not.toBeFocused();
  await page.keyboard.press("Tab");
  await expect(dialog.getByLabel("Reason for cancellation")).toBeFocused();
  await page.keyboard.type("No longer needed");
  await page.keyboard.press("Tab");
  await page.keyboard.press("Tab");
  await expect(dialog.getByRole("button", { name: "Cancel the service" })).toBeFocused();
  await page.keyboard.press("Enter");

  await expect(dialog).toHaveCount(0);
  await expect(detailSection.getByText("Cancelled at revision 2.")).toBeVisible();
});
