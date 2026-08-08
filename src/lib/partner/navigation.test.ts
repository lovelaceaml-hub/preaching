import { describe, expect, it } from "vitest";
import {
  isPartnerPublicPath,
  safePartnerReturnTo,
  signInPathFor,
} from "./navigation";

describe("safe Partner return paths", () => {
  it("uses the shared LV Zion hub when no destination was requested", () => {
    expect(safePartnerReturnTo(null)).toBe("/");
    expect(safePartnerReturnTo(undefined)).toBe("/");
  });

  it("carries a protected Companion destination through sign-in", () => {
    const accessPath = signInPathFor("/partner/contacts?view=follow_up");
    expect(accessPath).toBe(
      "/signin?returnTo=%2Fpartner%2Fcontacts%3Fview%3Dfollow_up",
    );
    const requestedReturnTo = new URL(accessPath, "https://lvzion.vercel.app")
      .searchParams.get("returnTo");
    expect(safePartnerReturnTo(requestedReturnTo))
      .toBe("/partner/contacts?view=follow_up");
  });

  it("keeps authenticated Partner destinations", () => {
    expect(safePartnerReturnTo("/partner/contacts?view=follow_up"))
      .toBe("/partner/contacts?view=follow_up");
  });

  it("returns members to the shared LV Zion hub, Worship Duty, or Study Rooms", () => {
    expect(safePartnerReturnTo("/")).toBe("/");
    expect(safePartnerReturnTo("/worship")).toBe("/worship");
    expect(safePartnerReturnTo("/worship?from=2026-08-01"))
      .toBe("/worship?from=2026-08-01");
    // "Sign in to book" on the public Rooms board hands back to the board.
    expect(safePartnerReturnTo("/rooms")).toBe("/rooms");
    expect(safePartnerReturnTo("/rooms?date=2026-08-11"))
      .toBe("/rooms?date=2026-08-11");
  });

  it("never lands a fresh sign-in on bare /partner, which answers 404", () => {
    // Preaching Companion is closed (PREACHING_COMPANION_ENABLED unset), so
    // /partner is a dead end. Deeper account pages under it stay allowed.
    expect(safePartnerReturnTo("/partner")).toBe("/");
    expect(safePartnerReturnTo("/partner/me")).toBe("/partner/me");
  });

  it("rejects sign-in, recovery, join, external, and lookalike destinations", () => {
    for (const value of [
      "/partner/access",
      "/partner/access?returnTo=/partner/access",
      "/signin",
      "/signup",
      "/partner/recover/private",
      "/partner/join/private",
      "/partner/join-group/private",
      "/partner/join-request/private",
      "/partner/request-access",
      "/partner/request-access/confirm",
      "/partner-elsewhere",
      "https://example.org/partner",
    ]) {
      expect(safePartnerReturnTo(value)).toBe("/");
    }
  });
});

describe("public partner paths", () => {
  it("lets a signed-out visitor reach every page that arrives as a link", () => {
    // Regression: /partner/email/ was missing from AppShell's own copy of this
    // list, so an emailed sign-in link redirected the recipient to sign in.
    for (const path of [
      "/partner/access",
      "/partner/email",
      "/partner/recover/abc123",
      "/partner/join/abc123",
      "/partner/join-group/abc123",
      "/partner/join-request/abc123",
      // The Section 4 front door: the request form itself, and the page the
      // confirmation email lands on. Both are reached with no session at all.
      "/partner/request-access",
      "/partner/request-access/confirm",
    ]) {
      expect(isPartnerPublicPath(path), path).toBe(true);
    }
    for (const path of ["/partner", "/partner/me", "/partner/manage", "/partner/schedule"]) {
      expect(isPartnerPublicPath(path), path).toBe(false);
    }
  });

  it("never sends a member back to one of them after signing in", () => {
    expect(safePartnerReturnTo("/partner/email")).toBe("/");
  });
});
