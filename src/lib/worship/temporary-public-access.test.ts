import { afterEach, describe, expect, it, vi } from "vitest";

import {
  hasTemporaryAdminPin,
  isValidTemporaryWorshipAdminCookie,
  issueTemporaryWorshipAdminCookie,
  resolveWorshipActorWithTemporaryAccess,
  temporaryWorshipAdminActorFromCookie,
} from "./temporary-public-access";

const saved = {
  enabled: process.env.WORSHIP_TEMPORARY_PUBLIC_ACCESS,
  pin: process.env.WORSHIP_TEMPORARY_ADMIN_PIN,
  pepper: process.env.PARTNER_PIN_PEPPER,
};

afterEach(() => {
  if (saved.enabled === undefined) delete process.env.WORSHIP_TEMPORARY_PUBLIC_ACCESS;
  else process.env.WORSHIP_TEMPORARY_PUBLIC_ACCESS = saved.enabled;
  if (saved.pin === undefined) delete process.env.WORSHIP_TEMPORARY_ADMIN_PIN;
  else process.env.WORSHIP_TEMPORARY_ADMIN_PIN = saved.pin;
  if (saved.pepper === undefined) delete process.env.PARTNER_PIN_PEPPER;
  else process.env.PARTNER_PIN_PEPPER = saved.pepper;
});

describe("temporary public Worship admin access", () => {
  it("fails closed until the temporary public mode is explicitly enabled", () => {
    process.env.WORSHIP_TEMPORARY_PUBLIC_ACCESS = "false";
    process.env.WORSHIP_TEMPORARY_ADMIN_PIN = "2468";
    process.env.PARTNER_PIN_PEPPER = "test-pepper";

    expect(() => issueTemporaryWorshipAdminCookie("2468")).toThrow(
      "Resource not found.",
    );
  });

  it("issues a short-lived signed cookie only for the configured PIN", () => {
    process.env.WORSHIP_TEMPORARY_PUBLIC_ACCESS = "true";
    process.env.WORSHIP_TEMPORARY_ADMIN_PIN = "2468";
    process.env.PARTNER_PIN_PEPPER = "test-pepper";

    const issued = issueTemporaryWorshipAdminCookie("2468");
    expect(issued.expiresAt.getTime()).toBeGreaterThan(Date.now());
    expect(isValidTemporaryWorshipAdminCookie(issued.value)).toBe(true);
    expect(isValidTemporaryWorshipAdminCookie(`${issued.value}tampered`)).toBe(false);
    expect(() => issueTemporaryWorshipAdminCookie("1357")).toThrow(
      "That admin PIN is not correct.",
    );
  });

  it("gives a temporary Worship admin session priority over an old member session", async () => {
    const temporaryAdmin = { kind: "temporary-admin" };
    const ordinaryMember = { kind: "ordinary-member" };
    const ordinaryLookup = vi.fn(async () => ordinaryMember);

    await expect(resolveWorshipActorWithTemporaryAccess(
      async () => temporaryAdmin,
      ordinaryLookup,
    )).resolves.toBe(temporaryAdmin);
    expect(ordinaryLookup).not.toHaveBeenCalled();
  });

  it("falls back to the ordinary member session after temporary access is locked", async () => {
    const ordinaryMember = { kind: "ordinary-member" };

    await expect(resolveWorshipActorWithTemporaryAccess(
      async () => null,
      async () => ordinaryMember,
    )).resolves.toBe(ordinaryMember);
  });
});

/**
 * Section 10 keeps the published schedule open to view but removes
 * `WORSHIP_TEMPORARY_ADMIN_PIN`. That removal has to REVOKE, not merely stop
 * issuing: the cookie is signed with `PARTNER_PIN_PEPPER`, so before this every
 * twelve-hour session already handed out kept full administrator authority
 * inside Worship — where it clears every passkey step-up — until it aged out on
 * its own.
 */
describe("removing the PIN revokes the sessions it already issued", () => {
  function liveCookie(): string {
    process.env.WORSHIP_TEMPORARY_PUBLIC_ACCESS = "true";
    process.env.WORSHIP_TEMPORARY_ADMIN_PIN = "2468";
    process.env.PARTNER_PIN_PEPPER = "test-pepper";
    return issueTemporaryWorshipAdminCookie("2468").value;
  }

  it("reports whether a PIN is configured at all", () => {
    process.env.WORSHIP_TEMPORARY_ADMIN_PIN = "2468";
    expect(hasTemporaryAdminPin()).toBe(true);
    process.env.WORSHIP_TEMPORARY_ADMIN_PIN = "  135790  ";
    expect(hasTemporaryAdminPin()).toBe(true);
    for (const value of ["", "   ", "12", "abcd", "1234567890123"]) {
      process.env.WORSHIP_TEMPORARY_ADMIN_PIN = value;
      expect(hasTemporaryAdminPin(), JSON.stringify(value)).toBe(false);
    }
    delete process.env.WORSHIP_TEMPORARY_ADMIN_PIN;
    expect(hasTemporaryAdminPin()).toBe(false);
  });

  it("refuses a still-unexpired cookie the moment the PIN is gone", async () => {
    const cookie = liveCookie();
    // The signature itself is untouched — only the PIN went away.
    expect(isValidTemporaryWorshipAdminCookie(cookie)).toBe(true);

    delete process.env.WORSHIP_TEMPORARY_ADMIN_PIN;
    await expect(temporaryWorshipAdminActorFromCookie(cookie)).resolves.toBeNull();
  });

  it("still refuses when the whole feature is switched off", async () => {
    const cookie = liveCookie();
    process.env.WORSHIP_TEMPORARY_PUBLIC_ACCESS = "false";
    await expect(temporaryWorshipAdminActorFromCookie(cookie)).resolves.toBeNull();
  });

  it("refuses a garbage cookie even while fully configured", async () => {
    liveCookie();
    await expect(temporaryWorshipAdminActorFromCookie("nonsense")).resolves.toBeNull();
    await expect(temporaryWorshipAdminActorFromCookie(undefined)).resolves.toBeNull();
  });
});
