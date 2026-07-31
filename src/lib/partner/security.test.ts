import { describe, expect, it } from "vitest";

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
  PARTNER_SESSION_COOKIE_POLICY,
  sessionLifetimeFor,
} from "./auth-policy";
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
