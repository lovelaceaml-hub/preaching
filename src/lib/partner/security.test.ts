import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

import {
  signInIdentifierRateLimitSubject,
  signupRateLimitSubject,
} from "./email-identity";

import {
  ACCESS_REQUEST_ACKNOWLEDGEMENT,
  ACCESS_REQUEST_RESPONSE_POLICY,
} from "./access-requests";
import { setPartnerDbForTests } from "./db";
import { frontDoorClosedResponse, isFrontDoorOpen } from "./front-door";
import { recordAuthOutcome } from "./rate-limit";

import {
  canPublishAgeGroup,
  canRecordAvailability,
  canScheduleAgeGroup,
  derivePartnerCapabilities,
  pairingCandidateTier,
  type AuthorizationSnapshot,
} from "./capabilities";
import {
  decryptPhone,
  encryptPhone,
  normalizeNorthAmericanPhone,
  phoneLookupHash,
  phoneLookupHashesEqual,
} from "./contact";
import {
  AUTH_POLICY,
  AUTH_RATE_LIMITS,
  AUTH_RESPONSE_POLICY,
  LV_ZION_SUPPORT_SESSION_COOKIE_POLICY,
  PARTNER_SESSION_COOKIE_POLICY,
  SESSION_LIFETIMES,
  sessionLifetimeFor,
} from "./auth-policy";
import {
  isSupportModeEnabled,
  isSupportPathAllowed,
  SUPPORT_MODE_FLAG,
  SUPPORT_SESSION_ALLOWLIST,
  SUPPORT_SESSION_POLICY,
} from "./support-session-policy";
import {
  isStopCommand,
  recoverAmbiguousDelivery,
  shouldApplyDeliveryStatus,
} from "./texting";

const at = "2026-07-19T12:00:00.000Z";

function snapshot(
  overrides: Partial<AuthorizationSnapshot> = {},
): AuthorizationSnapshot {
  return {
    userId: "person-1",
    rosterPlacements: [{
      id: "placement-1",
      userId: "person-1",
      ageGroupId: "young-adults",
      groupId: "group-1",
      unitId: "unit-1",
      startedAt: "2026-01-01T00:00:00.000Z",
      endedAt: null,
    }],
    scopedRoles: [],
    globalRoles: [],
    ...overrides,
  };
}

describe("partner capabilities", () => {
  it("lets a unit leader prepare throughout the age group but never publish", () => {
    const capabilities = derivePartnerCapabilities(snapshot({
      scopedRoles: [{
        id: "unit-role",
        userId: "person-1",
        role: "unit_leader",
        ageGroupId: "young-adults",
        groupId: "group-1",
        unitId: "unit-1",
        startedAt: "2026-01-01T00:00:00.000Z",
        endedAt: null,
      }],
    }), at);

    expect(canScheduleAgeGroup(capabilities, "young-adults")).toBe(true);
    expect(canRecordAvailability(capabilities, "person-2", "young-adults")).toBe(true);
    expect(canPublishAgeGroup(capabilities, "young-adults")).toBe(false);
    expect(canScheduleAgeGroup(capabilities, "adults")).toBe(false);
  });

  it("does not give an app admin scheduling authority", () => {
    const capabilities = derivePartnerCapabilities(snapshot({
      globalRoles: [{
        id: "admin-role",
        userId: "person-1",
        role: "app_admin",
        supervisingOverseerAppointmentId: null,
        supervisionActive: true,
        startedAt: "2026-01-01T00:00:00.000Z",
        endedAt: null,
      }],
    }), at);

    expect(capabilities.canManageAllOrganization).toBe(true);
    expect(capabilities.canViewPhoneNumbers).toBe(false);
    expect(canRecordAvailability(capabilities, "person-2", "adults")).toBe(false);
    expect(canScheduleAgeGroup(capabilities, "young-adults")).toBe(false);
    expect(canPublishAgeGroup(capabilities, "young-adults")).toBe(false);
  });

  it("requires an active supervising overseer for assistant authority", () => {
    const assistantRole = {
      id: "assistant-role",
      userId: "person-1",
      role: "assistant_overseer" as const,
      supervisingOverseerAppointmentId: "overseer-role",
      startedAt: "2026-01-01T00:00:00.000Z",
      endedAt: null,
    };
    const inactive = derivePartnerCapabilities(snapshot({
      globalRoles: [{ ...assistantRole, supervisionActive: false }],
    }), at);
    const active = derivePartnerCapabilities(snapshot({
      globalRoles: [{ ...assistantRole, supervisionActive: true }],
    }), at);

    expect(canPublishAgeGroup(inactive, "adults")).toBe(false);
    expect(canPublishAgeGroup(active, "adults")).toBe(true);
  });

  it("fails closed when a scoped leader no longer has an active placement", () => {
    const capabilities = derivePartnerCapabilities(snapshot({
      rosterPlacements: [],
      scopedRoles: [{
        id: "group-role",
        userId: "person-1",
        role: "group_leader",
        ageGroupId: "young-adults",
        groupId: "group-1",
        unitId: null,
        startedAt: "2026-01-01T00:00:00.000Z",
        endedAt: null,
      }],
    }), at);

    expect(canScheduleAgeGroup(capabilities, "young-adults")).toBe(false);
    expect(canPublishAgeGroup(capabilities, "young-adults")).toBe(false);
  });

  it("never crosses age groups and requires the cross-group switch", () => {
    const first = { userId: "a", ageGroupId: "young-adults", groupId: "g1", unitId: "u1" };
    expect(pairingCandidateTier(first, { ...first, userId: "b" }, false)).toBe("same_group");
    expect(pairingCandidateTier(first, { ...first, userId: "e", unitId: "u2" }, false)).toBe("same_group");
    expect(pairingCandidateTier(first, { userId: "c", ageGroupId: "young-adults", groupId: "g2", unitId: "u2" }, false)).toBeNull();
    expect(pairingCandidateTier(first, { userId: "c", ageGroupId: "young-adults", groupId: "g2", unitId: "u2" }, true)).toBe("other_group");
    expect(pairingCandidateTier(first, { userId: "d", ageGroupId: "adults", groupId: "g1", unitId: "u1" }, true)).toBeNull();
  });
});

describe("private phone handling", () => {
  const lookupKey = Buffer.alloc(32, 7);
  const encryptionKey = { version: 1, key: Buffer.alloc(32, 9) };

  it("normalizes, hashes, encrypts, and decrypts without storing plaintext", () => {
    const normalized = normalizeNorthAmericanPhone("(702) 555-0123");
    const hash = phoneLookupHash(normalized, lookupKey);
    const encrypted = encryptPhone(normalized, encryptionKey, "person:person-1");

    expect(normalized).toBe("+17025550123");
    expect(hash.toString("utf8")).not.toContain(normalized);
    expect(encrypted.ciphertext.toString("utf8")).not.toContain(normalized);
    expect(decryptPhone(encrypted, encryptionKey, "person:person-1")).toBe(normalized);
    expect(phoneLookupHashesEqual(hash, phoneLookupHash("702-555-0123", lookupKey))).toBe(true);
  });

  it("binds encrypted data to its person context", () => {
    const encrypted = encryptPhone("702-555-0123", encryptionKey, "person:person-1");
    expect(() => decryptPhone(encrypted, encryptionKey, "person:person-2")).toThrow();
  });

  it("rejects malformed phone numbers", () => {
    expect(() => normalizeNorthAmericanPhone("555-0123")).toThrow();
    expect(() => normalizeNorthAmericanPhone("+44 20 7946 0958")).toThrow();
  });
});

describe("authentication policy", () => {
  it("uses a secure host-only session cookie", () => {
    expect(PARTNER_SESSION_COOKIE_POLICY).toMatchObject({
      name: "__Host-lv_zion_session",
      httpOnly: true,
      secure: true,
      sameSite: "lax",
      path: "/",
    });
  });

  it("shortens sessions as authority increases and keeps recovery links at 15 minutes", () => {
    const member = sessionLifetimeFor([], []);
    const coordinator = sessionLifetimeFor([], ["group_leader"]);
    const admin = sessionLifetimeFor(["app_admin"], []);
    expect(member.absoluteTtlMs).toBe(180 * 24 * 60 * 60_000);
    expect(coordinator.absoluteTtlMs).toBe(30 * 24 * 60 * 60_000);
    expect(admin.absoluteTtlMs).toBe(12 * 60 * 60_000);
    expect(admin.absoluteTtlMs).toBeLessThan(coordinator.absoluteTtlMs);
    expect(coordinator.absoluteTtlMs).toBeLessThan(member.absoluteTtlMs);
    expect(AUTH_POLICY.recoveryTokenTtlMs).toBe(15 * 60_000);
  });

  it("keeps support mode default off, short lived, and strictly scoped", () => {
    // Default off. Only the exact string "true" opens it, so a stray value, a
    // truthy string, or a missing variable all keep it shut.
    expect(isSupportModeEnabled({})).toBe(false);
    expect(isSupportModeEnabled({ [SUPPORT_MODE_FLAG]: "1" })).toBe(false);
    expect(isSupportModeEnabled({ [SUPPORT_MODE_FLAG]: "true" })).toBe(true);

    // A separate credential from the sign-in session, strict and host-only, so
    // it can never ride a cross-site navigation or stand in for sign-in.
    expect(LV_ZION_SUPPORT_SESSION_COOKIE_POLICY).toMatchObject({
      name: "__Host-lv_zion_support",
      httpOnly: true,
      secure: true,
      sameSite: "strict",
      path: "/",
    });
    expect(LV_ZION_SUPPORT_SESSION_COOKIE_POLICY.name)
      .not.toBe(PARTNER_SESSION_COOKIE_POLICY.name);
    expect(LV_ZION_SUPPORT_SESSION_COOKIE_POLICY.sameSite)
      .not.toBe(PARTNER_SESSION_COOKIE_POLICY.sameSite);

    // Fifteen minutes absolute, no idle extension, and far shorter than the
    // administrator session it depends on.
    expect(SUPPORT_SESSION_POLICY.absoluteTtlMs).toBe(15 * 60_000);
    expect(SUPPORT_SESSION_POLICY.idleExtensionMs).toBe(0);
    expect(SESSION_LIFETIMES.supportSession.absoluteTtlMs)
      .toBeLessThan(SESSION_LIFETIMES.appAdmin.absoluteTtlMs);
    expect(SUPPORT_SESSION_POLICY.maxActiveSessionsPerActor).toBe(1);
  });

  it("never lets support mode reach a credential, export, mutation, or destructive path", () => {
    // The allowlist is positive, so this is a spot check of the categories the
    // plan names, not the definition. support-session-policy.test.ts owns the
    // exhaustive list.
    for (const [method, route] of [
      ["POST", "/api/partner/auth/password"],
      ["POST", "/api/partner/auth/signin"],
      ["POST", "/api/partner/admin/accounts/[accountId]/recovery"],
      ["POST", "/api/partner/recovery"],
      ["GET", "/api/partner/calendar-export"],
      ["GET", "/api/partner/calendar-feed/[token]"],
      ["PATCH", "/api/partner/admin/accounts/[accountId]"],
      ["DELETE", "/api/partner/organization/delete"],
      ["GET", "/api/worship/assignments"],
      ["GET", "/api/rooms/reservations"],
      ["GET", "/api/partner/assignments"],
      ["GET", "/api/partner/admin/audit"],
    ] as const) {
      expect(isSupportPathAllowed(route, method), `${method} ${route}`).toBe(false);
    }
    // Every allowlisted page is a read except the three session controls and
    // the actor's own sign-out.
    const writeMethods = SUPPORT_SESSION_ALLOWLIST.filter((entry) => entry.method !== "GET");
    expect(writeMethods.map((entry) => entry.path).sort()).toEqual([
      "/api/partner/admin/support-sessions/exit",
      "/api/partner/admin/support-sessions/start",
      "/api/partner/auth/logout",
    ]);
  });

  it("says the same thing to everybody who asks for access, and never names an address", () => {
    // The front door is open to the internet. If this sentence ever varies with
    // whether the address belongs to a member, the page becomes a way to test
    // who is one.
    expect(ACCESS_REQUEST_RESPONSE_POLICY.acknowledgement).toBe(
      ACCESS_REQUEST_ACKNOWLEDGEMENT,
    );
    for (const sentence of [
      ACCESS_REQUEST_RESPONSE_POLICY.acknowledgement,
      ACCESS_REQUEST_RESPONSE_POLICY.confirmError,
    ]) {
      expect(sentence).not.toMatch(/@/);
      expect(sentence).not.toMatch(/\b(exists|already|not found|no account|unknown)\b/i);
    }
    expect(ACCESS_REQUEST_RESPONSE_POLICY.cacheControl).toBe(
      AUTH_RESPONSE_POLICY.cacheControl,
    );
  });

  it("keeps the public front door shut until public demo mode ends", () => {
    // proxy.ts redirects the PAGE. An API route is not covered by that matcher,
    // so it has to refuse for itself — otherwise curl walks straight past a
    // door the proxy believes it has shut, and real members start queueing for
    // accounts that cannot be finished until the go-live flip.
    const original = process.env.LV_ZION_PUBLIC_DEMO;
    try {
      process.env.LV_ZION_PUBLIC_DEMO = "true";
      expect(isFrontDoorOpen()).toBe(false);
      expect(frontDoorClosedResponse()?.status).toBe(404);
      delete process.env.LV_ZION_PUBLIC_DEMO;
      // Demo mode fails OPEN, so an absent variable means demo is on.
      expect(isFrontDoorOpen()).toBe(false);
      process.env.LV_ZION_PUBLIC_DEMO = "false";
      expect(isFrontDoorOpen()).toBe(true);
      expect(frontDoorClosedResponse()).toBeNull();
    } finally {
      if (original === undefined) delete process.env.LV_ZION_PUBLIC_DEMO;
      else process.env.LV_ZION_PUBLIC_DEMO = original;
    }
  });

  it("does not spend the request-access submission budget on opening a link", () => {
    // Confirming fires on page load, a mail scanner may fire it first, and a
    // reload fires it again. On church WiFi the five-an-hour submission ceiling
    // would have told the fifth person their link "did not work".
    const submitCeiling = AUTH_RATE_LIMITS.find(
      (rule) => rule.operation === "join_application" && rule.dimension === "ip",
    );
    const confirmCeiling = AUTH_RATE_LIMITS.find(
      (rule) => rule.operation === "email_link_consume" && rule.dimension === "ip",
    );
    expect(submitCeiling?.maxAttempts).toBe(5);
    expect(confirmCeiling).toBeDefined();
    expect(confirmCeiling!.maxAttempts).toBeGreaterThan(submitCeiling!.maxAttempts);
  });

  it("rate limits public reusable join applications by IP and link token", () => {
    expect(
      AUTH_RATE_LIMITS.filter((rule) => rule.operation === "join_application"),
    ).toEqual([
      {
        operation: "join_application",
        dimension: "ip",
        maxAttempts: 5,
        windowMs: 60 * 60_000,
      },
      {
        operation: "join_application",
        dimension: "subject",
        maxAttempts: 20,
        windowMs: 24 * 60 * 60_000,
      },
    ]);
  });
});

describe("text reminder integrity rules", () => {
  it("recognizes carrier opt-out commands without treating ordinary replies as STOP", () => {
    for (const command of ["STOP", " stop ", "STOPALL", "UNSUBSCRIBE", "CANCEL", "END", "QUIT"]) {
      expect(isStopCommand(command)).toBe(true);
    }
    expect(isStopCommand("HELP")).toBe(false);
    expect(isStopCommand("Please stop by later")).toBe(false);
  });

  it("never lets an out-of-order webhook regress a terminal delivery", () => {
    expect(shouldApplyDeliveryStatus("queued", "accepted")).toBe(true);
    expect(shouldApplyDeliveryStatus("accepted", "sent")).toBe(true);
    expect(shouldApplyDeliveryStatus("sent", "delivered")).toBe(true);
    expect(shouldApplyDeliveryStatus("delivered", "sent")).toBe(false);
    expect(shouldApplyDeliveryStatus("failed", "accepted")).toBe(false);
    expect(shouldApplyDeliveryStatus("accepted", "unknown")).toBe(false);
  });

  it("holds an unknown provider result for reconciliation instead of sending a duplicate", () => {
    expect(recoverAmbiguousDelivery(null)).toEqual({
      status: "failed",
      errorCode: "provider_result_unknown",
    });
    expect(recoverAmbiguousDelivery("SM123")).toEqual({
      status: "sent",
      errorCode: null,
    });
  });
});

describe("recordAuthOutcome never replaces the real answer", () => {
  it("swallows a failed attempt write instead of turning a 503 into a 500", async () => {
    // Observed on production, 2026-08-06: the operation for a new route was not
    // yet in partner_auth_attempts' CHECK list, so the telemetry INSERT raised
    // 23514 from inside the route's catch block — and the caller got an opaque
    // internal_error instead of the deliberate "email sign-in is unavailable".
    const request = new NextRequest("https://lvzion.example/api/partner/auth/email/link", {
      method: "POST",
      headers: { "x-forwarded-for": "203.0.113.9", "user-agent": "test" },
    });
    setPartnerDbForTests({
      dialect: "postgres",
      async all() { return []; },
      async get() { return undefined; },
      async run() {
        throw Object.assign(new Error("check constraint"), { code: "23514" });
      },
      async transaction(work: (tx: unknown) => unknown) { return work(this as never); },
    } as never);
    try {
      await expect(
        recordAuthOutcome(request, "email_link_request", "email_auth_unavailable", {
          succeeded: false,
        }),
      ).resolves.toBeUndefined();
    } finally {
      setPartnerDbForTests(null);
    }
  });
});

/**
 * The rate-limit subjects the open surfaces bucket on. Both exist because a
 * plaintext identifier must never travel through the limiter — pin_verify used
 * to pass a plaintext username, and that is the anti-pattern being fixed.
 */
describe("rate-limit subjects for the open auth surfaces", () => {
  beforeEach(() => {
    vi.stubEnv("PARTNER_EMAIL_LOOKUP_KEY", Buffer.alloc(32, 3).toString("base64"));
  });
  afterEach(() => vi.unstubAllEnvs());

  it("hashes a username rather than passing it through in the clear", () => {
    const subject = signInIdentifierRateLimitSubject("Elder.Ada_2");
    expect(subject).toMatch(/^[a-f0-9]{64}$/);
    expect(subject).not.toContain("ada");
    // Case-folded, so one account is one bucket however it was typed.
    expect(signInIdentifierRateLimitSubject("ELDER.ADA_2")).toBe(subject);
  });

  it("keeps username and address buckets in separate HMAC domains", () => {
    expect(signInIdentifierRateLimitSubject("someone"))
      .not.toBe(signInIdentifierRateLimitSubject("someone@example.com"));
  });

  it("buckets sign-up on the mailbox, so sub-addressing cannot mail-bomb", () => {
    // victim+1@…, victim+2@… are 30 addresses and 30 lookup hashes but ONE
    // inbox. Bucketing on the address as typed would let each variant buy its
    // own allowance and turn open sign-up into a mail-bomb sent from the
    // church's own verified sender.
    const plain = signupRateLimitSubject("victim@example.com");
    expect(signupRateLimitSubject("victim+1@example.com")).toBe(plain);
    expect(signupRateLimitSubject("victim+anything.at.all@example.com")).toBe(plain);
    // Gmail ignores dots in the local part, so those collapse too.
    const gmail = signupRateLimitSubject("victim@gmail.com");
    expect(signupRateLimitSubject("v.i.c.t.i.m@gmail.com")).toBe(gmail);
    expect(signupRateLimitSubject("victim+7@googlemail.com"))
      .toBe(signupRateLimitSubject("victim@googlemail.com"));
    // A different mailbox is still a different bucket.
    expect(signupRateLimitSubject("someone.else@example.com")).not.toBe(plain);
    // Unparseable input buckets nowhere, so it falls back to the IP ceiling
    // rather than sharing one global bucket any typo could exhaust.
    expect(signupRateLimitSubject("not-an-address")).toBe("");
  });

  it("gives the congregation room to sign in from one church address", () => {
    // Every sign-in funnels through password_verify, which counts ATTEMPTS not
    // failures, and the whole congregation shares one NAT address on a Sabbath.
    // Brute force is held off by the per-account ceiling, not this one.
    const perIp = AUTH_RATE_LIMITS.find(
      (rule) => rule.operation === "password_verify" && rule.dimension === "ip",
    );
    const perAccount = AUTH_RATE_LIMITS.find(
      (rule) => rule.operation === "password_verify" && rule.dimension === "subject",
    );
    expect(perIp?.maxAttempts).toBeGreaterThanOrEqual(200);
    expect(perAccount?.maxAttempts).toBeLessThanOrEqual(5);
    // A reset link is now the ONLY self-service way back into an account.
    const resetPerIp = AUTH_RATE_LIMITS.find(
      (rule) => rule.operation === "email_link_request" && rule.dimension === "ip",
    );
    expect(resetPerIp?.maxAttempts).toBeGreaterThanOrEqual(50);
  });
});
