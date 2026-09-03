import { describe, expect, it } from "vitest";
import {
  ADMINISTRATOR_TABS,
  canonicalAccountPath,
  canonicalHomePath,
  canonicalManagementPath,
  canonicalSessionReturnPath,
  isPartnerPublicPath,
  isPathOrChild,
  memberActivityHref,
  moduleAccessHref,
  safePartnerReturnTo,
  signInPathFor,
  transferTabHref,
  validatedInvitationStatus,
  validatedMemberView,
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

  it("returns canonical account and Administrator paths with allowlisted state", () => {
    expect(canonicalAccountPath({ setupUsername: "1", ignored: "drop" })).toBe("/me?setupUsername=1");
    expect(canonicalAccountPath({ setupUsername: "true" })).toBe("/me");
    expect(canonicalManagementPath({ tab: "access", ignored: "drop" })).toBe("/manage?tab=access");
    expect(canonicalManagementPath({ tab: "study-rooms" })).toBe("/manage?tab=study-rooms");
    expect(ADMINISTRATOR_TABS).toContain("study-rooms");
    expect(canonicalManagementPath({ tab: "people" })).toBe("/manage?tab=accounts");
    expect(canonicalManagementPath({ tab: "structure" })).toBe("/manage?tab=organization");
    expect(canonicalManagementPath({ tab: "https://example.org" })).toBe("/manage");
  });


  it("preserves only a validated opaque account on Accounts or Access", () => {
    const accountId = "usr_11111111111111111111111111111111";
    expect(canonicalManagementPath({ tab: "accounts", account: accountId, ignored: "drop" }))
      .toBe(`/manage?tab=accounts&account=${accountId}`);
    expect(canonicalManagementPath({ tab: "access", account: accountId }))
      .toBe(`/manage?tab=access&account=${accountId}`);
    expect(canonicalManagementPath({ tab: "people", account: accountId }))
      .toBe(`/manage?tab=accounts&account=${accountId}`);
    expect(canonicalManagementPath({ tab: "overview", account: accountId }))
      .toBe("/manage?tab=overview");
    expect(canonicalManagementPath({ tab: "accounts", account: "casey@example.test" }))
      .toBe("/manage?tab=accounts");
  });

  it("preserves a validated account and action filter on Audit, but nowhere else", () => {
    const accountId = "usr_11111111111111111111111111111111";
    expect(canonicalManagementPath({ tab: "audit" })).toBe("/manage?tab=audit");
    expect(canonicalManagementPath({ tab: "audit", account: accountId }))
      .toBe(`/manage?tab=audit&account=${accountId}`);
    expect(canonicalManagementPath({ tab: "audit", action: "admin.account_lifecycle.suspend" }))
      .toBe("/manage?tab=audit&action=admin.account_lifecycle.suspend");
    expect(canonicalManagementPath({ tab: "audit", account: accountId, action: "admin.account_lifecycle.suspend" }))
      .toBe(`/manage?tab=audit&account=${accountId}&action=admin.account_lifecycle.suspend`);
    // An action filter is Audit-only; it never leaks onto another tab.
    expect(canonicalManagementPath({ tab: "accounts", action: "admin.account_lifecycle.suspend" }))
      .toBe("/manage?tab=accounts");
    // Malformed account IDs and action codes are dropped, not passed through.
    expect(canonicalManagementPath({ tab: "audit", account: "casey@example.test" }))
      .toBe("/manage?tab=audit");
    expect(canonicalManagementPath({ tab: "audit", action: "DROP TABLE;" }))
      .toBe("/manage?tab=audit");
    expect(canonicalManagementPath({ tab: "audit", action: "a".repeat(121) }))
      .toBe("/manage?tab=audit");
  });

  it("preserves a validated status filter on Invitations, but nowhere else", () => {
    expect(canonicalManagementPath({ tab: "invitations" })).toBe("/manage?tab=invitations");
    expect(canonicalManagementPath({ tab: "invitations", status: "pending" }))
      .toBe("/manage?tab=invitations&status=pending");
    expect(canonicalManagementPath({ tab: "invitations", status: "setting_up" }))
      .toBe("/manage?tab=invitations&status=setting_up");
    expect(canonicalManagementPath({ tab: "invitations", status: "accepted" }))
      .toBe("/manage?tab=invitations&status=accepted");
    expect(canonicalManagementPath({ tab: "invitations", status: "expired" }))
      .toBe("/manage?tab=invitations&status=expired");
    expect(canonicalManagementPath({ tab: "invitations", status: "revoked" }))
      .toBe("/manage?tab=invitations&status=revoked");
    // Status filter is Invitations-only: it never leaks onto another tab.
    expect(canonicalManagementPath({ tab: "accounts", status: "pending" }))
      .toBe("/manage?tab=accounts");
    expect(canonicalManagementPath({ tab: "overview", status: "pending" }))
      .toBe("/manage?tab=overview");
    // Malformed status filters and PII are dropped, not passed through.
    expect(canonicalManagementPath({ tab: "invitations", status: "casey@example.test" }))
      .toBe("/manage?tab=invitations");
    expect(canonicalManagementPath({ tab: "invitations", status: "all" }))
      .toBe("/manage?tab=invitations");
    expect(canonicalManagementPath({ tab: "invitations", status: "INVALID_STATUS" }))
      .toBe("/manage?tab=invitations");
  });

  it("preserves validated opaque source, destination, and transfer IDs on the transfer tab without PII", () => {
    const sourceId = "usr_11111111111111111111111111111111";
    const destId = "usr_22222222222222222222222222222222";
    const transferId = "tr_33333333333333333333333333333333";

    expect(canonicalManagementPath({ tab: "transfer" })).toBe("/manage?tab=transfer");
    expect(canonicalManagementPath({ tab: "transfer", source: sourceId }))
      .toBe(`/manage?tab=transfer&source=${sourceId}`);
    expect(canonicalManagementPath({ tab: "transfer", source: sourceId, destination: destId }))
      .toBe(`/manage?tab=transfer&source=${sourceId}&destination=${destId}`);
    expect(canonicalManagementPath({ tab: "transfer", source: sourceId, destination: destId, transfer: transferId }))
      .toBe(`/manage?tab=transfer&source=${sourceId}&destination=${destId}&transfer=${transferId}`);

    // PII and invalid IDs are stripped cleanly
    expect(canonicalManagementPath({ tab: "transfer", source: "casey@example.test", destination: destId }))
      .toBe(`/manage?tab=transfer&destination=${destId}`);
    expect(canonicalManagementPath({ tab: "transfer", transfer: "DROP TABLE;" }))
      .toBe("/manage?tab=transfer");

    // Transfer params do not leak to other tabs
    expect(canonicalManagementPath({ tab: "accounts", source: sourceId, destination: destId, transfer: transferId }))
      .toBe("/manage?tab=accounts");

    // transferTabHref builds canonical URLs
    expect(transferTabHref("/manage")).toBe("/manage?tab=transfer");
    expect(transferTabHref("/manage", { source: sourceId, destination: destId, transfer: transferId }))
      .toBe(`/manage?tab=transfer&source=${sourceId}&destination=${destId}&transfer=${transferId}`);
    expect(transferTabHref("/manage", { source: "invalid@email.test" }))
      .toBe("/manage?tab=transfer");
  });

  it("validates invitation status independently without leaking PII", () => {
    expect(validatedInvitationStatus("pending")).toBe("pending");
    expect(validatedInvitationStatus("setting_up")).toBe("setting_up");
    expect(validatedInvitationStatus("accepted")).toBe("accepted");
    expect(validatedInvitationStatus("expired")).toBe("expired");
    expect(validatedInvitationStatus("revoked")).toBe("revoked");
    expect(validatedInvitationStatus("all")).toBeNull();
    expect(validatedInvitationStatus("casey@example.test")).toBeNull();
    expect(validatedInvitationStatus(null)).toBeNull();
  });

  it("canonicalizes legacy account aliases before sign-in", () => {
    expect(safePartnerReturnTo("/partner/me?setupUsername=1")).toBe("/me?setupUsername=1");
    expect(safePartnerReturnTo("/partner/manage?tab=access")).toBe("/manage?tab=access");
    const accountId = "usr_11111111111111111111111111111111";
    expect(safePartnerReturnTo(`/manage?tab=accounts&account=${accountId}`))
      .toBe(`/manage?tab=accounts&account=${accountId}`);
    expect(safePartnerReturnTo(`/partner/manage?tab=accounts&account=${accountId}`))
      .toBe(`/manage?tab=accounts&account=${accountId}`);
    expect(canonicalSessionReturnPath("/partner/manage", `?tab=access&account=${accountId}`))
      .toBe(`/manage?tab=access&account=${accountId}`);
    expect(signInPathFor(canonicalSessionReturnPath("/partner/manage", `?tab=accounts&account=${accountId}`)))
      .toBe(`/signin?returnTo=%2Fmanage%3Ftab%3Daccounts%26account%3D${accountId}`);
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
    expect(safePartnerReturnTo("/me")).toBe("/me");
    expect(safePartnerReturnTo("/manage")).toBe("/manage");
  });

  it("strips unknown query and fragment state from direct canonical destinations", () => {
    expect(safePartnerReturnTo("/manage?tab=access&ignored=drop#fragment")).toBe("/manage?tab=access");
    expect(safePartnerReturnTo("/me?setupUsername=1&ignored=drop#fragment")).toBe("/me?setupUsername=1");
    expect(safePartnerReturnTo("/manage?ignored=drop#fragment")).toBe("/manage");
    expect(safePartnerReturnTo("/me?ignored=drop#fragment")).toBe("/me");
  });

  it("keeps a session challenge on one canonical sign-in return target", () => {
    expect(canonicalSessionReturnPath("/me")).toBe("/me");
    expect(canonicalSessionReturnPath("/partner/me")).toBe("/me");
    expect(canonicalSessionReturnPath("/me", "?returnTo=%2Fsignin%3FreturnTo%3D%252Fme")).toBe("/me");
    expect(signInPathFor(canonicalSessionReturnPath("/partner/me"))).toBe("/signin?returnTo=%2Fme");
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
    for (const path of ["/partner", "/partner/me", "/partner/manage", "/partner/schedule", "/me", "/manage"]) {
      expect(isPartnerPublicPath(path), path).toBe(false);
    }
  });

  it("never sends a member back to one of them after signing in", () => {
    expect(safePartnerReturnTo("/partner/email")).toBe("/");
  });
});

describe("independent Administrator route boundaries", () => {
  it("does not treat lookalike paths as Administrator apps", () => {
    expect(isPathOrChild("/manage", "/manage")).toBe(true);
    expect(isPathOrChild("/manage/", "/manage")).toBe(true);
    expect(isPathOrChild("/manage?tab=access", "/manage")).toBe(false);
    expect(isPathOrChild("/management", "/manage")).toBe(false);
    expect(isPathOrChild("/members", "/me")).toBe(false);
    expect(isPathOrChild("/me", "/me")).toBe(true);
    expect(isPathOrChild("/me/settings", "/me")).toBe(true);
  });
});

describe("support mode and member activity navigation", () => {
  it("validates PII-free member section views", () => {
    expect(validatedMemberView("module-access")).toBe("module-access");
    expect(validatedMemberView("activity")).toBe("activity");
    expect(validatedMemberView("unknown")).toBeNull();
    expect(validatedMemberView("")).toBeNull();
    expect(validatedMemberView(null)).toBeNull();
    expect(validatedMemberView("name=Morgan")).toBeNull();
  });

  it("builds canonical account paths with validated views and drops arbitrary query", () => {
    expect(canonicalAccountPath({ view: "activity", token: "secret" })).toBe("/me?view=activity");
    expect(canonicalAccountPath({ view: "module-access", email: "drop@example.test" })).toBe("/me?view=module-access");
    expect(canonicalAccountPath({ view: "other" })).toBe("/me");
    expect(canonicalAccountPath({ setupUsername: "1", view: "activity" })).toBe("/me?setupUsername=1");
  });

  it("builds canonical home paths with validated views", () => {
    expect(canonicalHomePath({ view: "module-access", pii: "drop" })).toBe("/?view=module-access");
    expect(canonicalHomePath({ view: "activity" })).toBe("/?view=activity");
    expect(canonicalHomePath({ view: "invalid" })).toBe("/");
    expect(canonicalHomePath({})).toBe("/");
  });

  it("preserves support-mode and activity tabs with validated account id", () => {
    const accountId = "usr_11111111111111111111111111111111";
    expect(canonicalManagementPath({ tab: "support-mode", account: accountId }))
      .toBe(`/manage?tab=support-mode&account=${accountId}`);
    expect(canonicalManagementPath({ tab: "activity", account: accountId }))
      .toBe(`/manage?tab=activity&account=${accountId}`);
    expect(canonicalManagementPath({ tab: "support-mode", account: "invalid" }))
      .toBe("/manage?tab=support-mode");
  });

  it("builds clean hrefs for activity and module access", () => {
    expect(memberActivityHref("/me")).toBe("/me?view=activity");
    expect(memberActivityHref()).toBe("/me?view=activity");
    expect(moduleAccessHref("/")).toBe("/?view=module-access");
    expect(moduleAccessHref()).toBe("/?view=module-access");
  });

  it("routes canonical home paths through safePartnerReturnTo", () => {
    expect(safePartnerReturnTo("/?view=module-access")).toBe("/?view=module-access");
    expect(safePartnerReturnTo("/?view=activity")).toBe("/?view=activity");
    expect(safePartnerReturnTo("/me?view=activity")).toBe("/me?view=activity");
    expect(safePartnerReturnTo("/?view=unknown")).toBe("/");
  });
});
