import { describe, expect, it } from "vitest";
import {
  assertSupportPathAllowed,
  isSupportModeEnabled,
  isSupportPathAllowed,
  normalizeSupportPath,
  requireSupportReasonCategory,
  stripSupportCapabilities,
  SUPPORT_MODE_FLAG,
  SUPPORT_REASON_CATEGORIES,
  SUPPORT_SESSION_ALLOWLIST,
  SUPPORT_SESSION_POLICY,
  SUPPORT_SESSION_ROUTE_PREFIX,
  SUPPORT_SESSION_SCOPE_KEY,
  SUPPORT_STRIPPED_CAPABILITY_FIELDS,
  SUPPORT_TERMINATION_REASONS,
  supportAllowlistEntry,
  supportSubjectDecision,
  terminationReasonForSubject,
  type SupportSubjectAuthority,
} from "./support-session-policy";
import { SESSION_LIFETIMES, LV_ZION_SUPPORT_SESSION_COOKIE_POLICY } from "./auth-policy";

// Fictional fixtures only. No real member ids, names, or contact data appear
// in this file.

function authority(overrides: Partial<SupportSubjectAuthority> = {}): SupportSubjectAuthority {
  return {
    isAppAdmin: false,
    isCoordinator: false,
    lifecycleState: "operational",
    active: true,
    deleted: false,
    authLocked: false,
    transferInProgress: false,
    ...overrides,
  };
}

const ALLOWED = [
  ["POST", `${SUPPORT_SESSION_ROUTE_PREFIX}/start`],
  ["GET", `${SUPPORT_SESSION_ROUTE_PREFIX}/context`],
  ["POST", `${SUPPORT_SESSION_ROUTE_PREFIX}/exit`],
  ["GET", `${SUPPORT_SESSION_ROUTE_PREFIX}/home`],
  ["GET", `${SUPPORT_SESSION_ROUTE_PREFIX}/worship`],
  ["GET", `${SUPPORT_SESSION_ROUTE_PREFIX}/rooms`],
  ["GET", `${SUPPORT_SESSION_ROUTE_PREFIX}/module-access`],
  ["GET", `${SUPPORT_SESSION_ROUTE_PREFIX}/activity`],
  ["POST", "/api/partner/auth/logout"],
] as const;

describe("support mode flag", () => {
  it("is off unless the flag is exactly the string true", () => {
    expect(isSupportModeEnabled({})).toBe(false);
    expect(isSupportModeEnabled({ [SUPPORT_MODE_FLAG]: "" })).toBe(false);
    expect(isSupportModeEnabled({ [SUPPORT_MODE_FLAG]: "1" })).toBe(false);
    expect(isSupportModeEnabled({ [SUPPORT_MODE_FLAG]: "TRUE" })).toBe(false);
    expect(isSupportModeEnabled({ [SUPPORT_MODE_FLAG]: "yes" })).toBe(false);
    expect(isSupportModeEnabled({ [SUPPORT_MODE_FLAG]: "true" })).toBe(true);
  });
});

describe("the exact positive support allowlist", () => {
  it("is exactly the nine path and method pairs the plan names", () => {
    expect(SUPPORT_SESSION_ALLOWLIST.map((entry) => `${entry.method} ${entry.path}`).sort())
      .toEqual(ALLOWED.map(([method, path]) => `${method} ${path}`).sort());
    expect(new Set(SUPPORT_SESSION_ALLOWLIST.map((entry) => `${entry.method} ${entry.path}`)).size)
      .toBe(SUPPORT_SESSION_ALLOWLIST.length);
  });

  it("allows each named pair and only that pair's own method", () => {
    for (const [method, path] of ALLOWED) {
      expect(isSupportPathAllowed(path, method), `${method} ${path}`).toBe(true);
      for (const other of ["GET", "POST", "PUT", "PATCH", "DELETE"]) {
        if (other === method) continue;
        expect(isSupportPathAllowed(path, other), `${other} ${path}`).toBe(false);
      }
    }
  });

  it("marks start and actor logout as the only pairs that need no live support credential", () => {
    const withoutCredential = SUPPORT_SESSION_ALLOWLIST
      .filter((entry) => !entry.requiresSupportSession)
      .map((entry) => `${entry.method} ${entry.path}`)
      .sort();
    expect(withoutCredential).toEqual([
      "POST /api/partner/admin/support-sessions/start",
      "POST /api/partner/auth/logout",
    ]);
  });

  it("denies every Worship, Rooms, module, Administrator, credential, export, and Preaching path", () => {
    const denied = [
      // Direct module APIs. The member views are reachable only through their
      // own dedicated support facades.
      ["GET", "/api/worship/assignments"],
      ["GET", "/api/worship/services"],
      ["POST", "/api/worship/invitations"],
      ["GET", "/api/rooms/reservations"],
      ["POST", "/api/rooms/reservations"],
      ["GET", "/api/partner/module-grants"],
      ["PATCH", "/api/partner/module-grants"],
      ["GET", "/api/partner/admin/modules"],
      ["GET", "/api/partner/admin/modules/worship"],
      // Administrator surfaces.
      ["GET", "/api/partner/admin/accounts"],
      ["GET", "/api/partner/admin/accounts/[accountId]"],
      ["PATCH", "/api/partner/admin/accounts/[accountId]"],
      ["POST", "/api/partner/admin/accounts/[accountId]/lifecycle"],
      ["GET", "/api/partner/admin/audit"],
      ["GET", "/api/partner/admin/invitations"],
      ["POST", "/api/partner/admin/invitations"],
      ["POST", "/api/partner/admin/accounts/transfer/apply"],
      ["GET", "/api/partner/global-roles"],
      // Credential, recovery, and secret paths.
      ["POST", "/api/partner/admin/accounts/[accountId]/recovery"],
      ["POST", "/api/partner/auth/password"],
      ["POST", "/api/partner/auth/signin"],
      ["POST", "/api/partner/auth/enroll"],
      ["POST", "/api/partner/auth/email/link"],
      ["POST", "/api/partner/recovery"],
      ["GET", "/api/partner/phone/verification"],
      ["POST", "/api/partner/phone/verification/start"],
      // Export and feed paths.
      ["GET", "/api/partner/calendar-export"],
      ["GET", "/api/partner/calendar-feed"],
      ["GET", "/api/partner/calendar-feed/[token]"],
      // Destructive paths.
      ["DELETE", "/api/partner/organization/delete"],
      ["DELETE", "/api/partner/members/[id]/delete"],
      ["POST", "/api/partner/memberships/[id]/deactivate"],
      // Preaching paths.
      ["GET", "/api/partner/assignments"],
      ["POST", "/api/partner/assignments"],
      ["GET", "/api/partner/preaching-profile"],
      ["GET", "/api/partner/ministry/dashboard"],
      ["GET", "/api/partner/contacts"],
      ["GET", "/api/partner/suggestions"],
      // The ordinary member surfaces are not support surfaces either.
      ["GET", "/api/partner/me"],
      ["GET", "/api/partner/notifications"],
      // The existing support TICKET workflow is a different, protected feature.
      ["GET", "/api/partner/support"],
      ["POST", "/api/partner/support"],
      ["GET", "/api/partner/support/[id]"],
    ] as const;
    for (const [method, path] of denied) {
      expect(isSupportPathAllowed(path, method), `${method} ${path}`).toBe(false);
      expect(() => assertSupportPathAllowed(path, method)).toThrow();
    }
  });

  it("cannot be widened by a trailing slash, a query string, or a near-miss path", () => {
    const path = `${SUPPORT_SESSION_ROUTE_PREFIX}/home`;
    expect(isSupportPathAllowed(`${path}/`, "GET")).toBe(true);
    expect(isSupportPathAllowed(`${path}?raw=1`, "GET")).toBe(true);
    expect(normalizeSupportPath(`${path}?raw=1#x`)).toBe(path);
    for (const nearMiss of [
      `${path}/extra`,
      `${SUPPORT_SESSION_ROUTE_PREFIX}`,
      `${SUPPORT_SESSION_ROUTE_PREFIX}/HOME`,
      `${SUPPORT_SESSION_ROUTE_PREFIX}/home/../accounts`,
      "/api/partner/admin/support-sessions-extra/home",
      "//api/partner/admin/support-sessions/home",
    ]) {
      expect(isSupportPathAllowed(nearMiss, "GET"), nearMiss).toBe(false);
    }
  });

  it("raises one denial that names neither the member nor the path", () => {
    let thrown: unknown;
    try {
      assertSupportPathAllowed("/api/partner/admin/accounts", "GET");
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toMatchObject({ code: "support_path_denied", status: 403 });
    expect((thrown as { message: string }).message).toBe("Support mode does not include this page.");
    expect((thrown as { message: string }).message).not.toContain("/api/partner/admin/accounts");
  });

  it("exposes a purpose for every allowlisted pair so the boundary reads as one fact", () => {
    for (const entry of SUPPORT_SESSION_ALLOWLIST) {
      expect(entry.purpose.length, `${entry.method} ${entry.path}`).toBeGreaterThan(10);
      expect(supportAllowlistEntry(entry.path, entry.method)).toBe(entry);
    }
  });
});

describe("support subject eligibility", () => {
  it("denies an Administrator target outright", () => {
    expect(supportSubjectDecision(authority({ isAppAdmin: true }))).toEqual({
      eligible: false,
      code: "support_target_administrator",
      message: "Support mode never targets an Administrator account.",
    });
    // Even an Administrator whose account is otherwise perfect stays denied.
    expect(supportSubjectDecision(authority({ isAppAdmin: true, isCoordinator: true })))
      .toMatchObject({ eligible: false, code: "support_target_administrator" });
  });

  it("accepts a coordinator subject only with coordinator capability stripped", () => {
    expect(supportSubjectDecision(authority({ isCoordinator: true })))
      .toEqual({ eligible: true, coordinatorStripped: true });
    expect(supportSubjectDecision(authority()))
      .toEqual({ eligible: true, coordinatorStripped: false });
  });

  it("denies a suspended, deactivated, deleted, locked, inactive, or frozen subject", () => {
    expect(supportSubjectDecision(authority({ lifecycleState: "suspended" })))
      .toMatchObject({ eligible: false, code: "support_target_suspended" });
    expect(supportSubjectDecision(authority({ lifecycleState: "deactivated" })))
      .toMatchObject({ eligible: false, code: "support_target_deactivated" });
    expect(supportSubjectDecision(authority({ lifecycleState: "deletion_review" })))
      .toMatchObject({ eligible: false, code: "support_target_unavailable" });
    expect(supportSubjectDecision(authority({ deleted: true })))
      .toMatchObject({ eligible: false, code: "support_target_unavailable" });
    expect(supportSubjectDecision(authority({ authLocked: true })))
      .toMatchObject({ eligible: false, code: "support_target_unavailable" });
    expect(supportSubjectDecision(authority({ active: false })))
      .toMatchObject({ eligible: false, code: "support_target_unavailable" });
    expect(supportSubjectDecision(authority({ transferInProgress: true })))
      .toMatchObject({ eligible: false, code: "support_target_frozen" });
  });

  it("maps every ineligible subject to a bounded termination reason", () => {
    expect(terminationReasonForSubject(authority())).toBeUndefined();
    expect(terminationReasonForSubject(authority({ lifecycleState: "suspended" }))).toBe("target_suspended");
    expect(terminationReasonForSubject(authority({ lifecycleState: "deactivated" }))).toBe("target_deactivated");
    expect(terminationReasonForSubject(authority({ transferInProgress: true }))).toBe("target_transfer_freeze");
    expect(terminationReasonForSubject(authority({ isAppAdmin: true }))).toBe("target_state_lost");
    expect(terminationReasonForSubject(authority({ deleted: true }))).toBe("target_state_lost");
    expect(terminationReasonForSubject(authority({ active: false }))).toBe("target_state_lost");
    for (const reason of [
      terminationReasonForSubject(authority({ lifecycleState: "suspended" })),
      terminationReasonForSubject(authority({ transferInProgress: true })),
    ]) {
      expect(SUPPORT_TERMINATION_REASONS).toContain(reason);
    }
  });
});

describe("the support projection", () => {
  it("strips every coordinator and administrator capability at any depth", () => {
    const projection = {
      subject: {
        displayName: "Fictional Member",
        isAppAdmin: true,
        canViewPhoneNumbers: true,
        canManageAllOrganization: true,
        activeGlobalRoles: [{ role: "overseer" }],
        nested: {
          canViewFullAudit: true,
          coordinatorAppointments: ["rooms"],
          keep: "kept",
        },
        list: [{ publish: { scope: "all" }, keep: "kept" }],
      },
    };
    expect(stripSupportCapabilities(projection)).toEqual({
      subject: {
        displayName: "Fictional Member",
        nested: { keep: "kept" },
        list: [{ keep: "kept" }],
      },
    });
  });

  it("names every stripped field once and leaves ordinary member data alone", () => {
    expect(new Set(SUPPORT_STRIPPED_CAPABILITY_FIELDS).size)
      .toBe(SUPPORT_STRIPPED_CAPABILITY_FIELDS.length);
    for (const field of ["canManageGlobalAppointments", "canIssueRecoveryGlobally", "isAppAdmin"]) {
      expect(SUPPORT_STRIPPED_CAPABILITY_FIELDS).toContain(field);
    }
    expect(stripSupportCapabilities({ displayName: "Fictional Member", scope: ["Member home"] }))
      .toEqual({ displayName: "Fictional Member", scope: ["Member home"] });
    expect(stripSupportCapabilities("plain")).toBe("plain");
    expect(stripSupportCapabilities(null)).toBeNull();
  });
});

describe("support reason input", () => {
  it("accepts only the bounded categories", () => {
    for (const category of SUPPORT_REASON_CATEGORIES) {
      expect(requireSupportReasonCategory(category)).toBe(category);
    }
    for (const bad of ["", "anything", "ACCOUNT_ACCESS", null, undefined, 3, {}]) {
      expect(() => requireSupportReasonCategory(bad)).toThrow();
    }
  });
});

describe("support lifetime and rate policy", () => {
  it("is a fifteen-minute absolute lifetime with no idle extension", () => {
    expect(SUPPORT_SESSION_POLICY.absoluteTtlMs).toBe(15 * 60_000);
    expect(SUPPORT_SESSION_POLICY.idleExtensionMs).toBe(0);
    expect(SESSION_LIFETIMES.supportSession.absoluteTtlMs).toBe(15 * 60_000);
    // Idle equals absolute on purpose: there is no separate idle timeout, so
    // use can never buy more time.
    expect(SESSION_LIFETIMES.supportSession.idleTtlMs)
      .toBe(SESSION_LIFETIMES.supportSession.absoluteTtlMs);
    // Support mode is far shorter than the administrator sign-in session it
    // rides on.
    expect(SESSION_LIFETIMES.supportSession.absoluteTtlMs)
      .toBeLessThan(SESSION_LIFETIMES.appAdmin.absoluteTtlMs);
  });

  it("allows five successful starts per rolling day with a thirty-minute cooldown", () => {
    expect(SUPPORT_SESSION_POLICY.maxSuccessfulStartsPerWindow).toBe(5);
    expect(SUPPORT_SESSION_POLICY.successWindowMs).toBe(24 * 60 * 60_000);
    expect(SUPPORT_SESSION_POLICY.cooldownMs).toBe(30 * 60_000);
    expect(SUPPORT_SESSION_POLICY.maxActiveSessionsPerActor).toBe(1);
    // The failed-start ceiling is a separate budget, so a refusal never spends
    // one of the five successful starts.
    expect(SUPPORT_SESSION_POLICY.maxFailedStartsPerWindow)
      .toBeGreaterThan(SUPPORT_SESSION_POLICY.maxSuccessfulStartsPerWindow);
    expect(SUPPORT_SESSION_POLICY.scopeKey).toBe(SUPPORT_SESSION_SCOPE_KEY);
  });

  it("uses a separate strict, host-only, HTTP-only credential cookie", () => {
    expect(LV_ZION_SUPPORT_SESSION_COOKIE_POLICY).toMatchObject({
      name: "__Host-lv_zion_support",
      httpOnly: true,
      secure: true,
      sameSite: "strict",
      path: "/",
    });
    // A distinct name from the sign-in session, so neither can stand in for
    // the other.
    expect(LV_ZION_SUPPORT_SESSION_COOKIE_POLICY.name).not.toBe("__Host-lv_zion_session");
  });
});
