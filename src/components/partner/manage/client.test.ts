// @vitest-environment jsdom
import { partnerFetch } from "@/lib/partner/client-http";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { PartnerHttpError } from "@/lib/partner/client-http";
import { accessExplanation, accessTabHref, adminAccountDirectoryPath, adminAccountSearchPayload, isRecoveryEligible, issueAdminRecoveryAndRefresh, mergeAdminAccountPages, previewAdminModuleMutation, recoveryTargetForAccount, saveAdminModuleAccessAndRefresh } from "./MembersAccessPanel";
import { accountDetailHref, accountRecoveryHref, adminAccountDetailPath, adminAccountLifecyclePayload, adminAccountSearchPayload as directorySearchPayload, mergeAdminAccountPages as mergeDirectoryPages, mutateAdminAccountLifecycleAndRefresh } from "./AccountDirectoryPanel";
import { adminAuditPath, auditActionLabel, auditDetailFields, auditTabHref, mergeAuditPages, validatedAuditAccountId, validatedAuditAction } from "./AuditPanel";
import {
  adminInvitationCancelPath,
  adminInvitationCancelPayload,
  adminInvitationCreatePayload,
  adminInvitationDetailPath,
  adminInvitationReplacePath,
  adminInvitationReplacePayload,
  adminInvitationsPath,
  invitationPresetToCreateInput,
  invitationsTabHref,
  isStaleInvitationResponse,
  mapAdminInvitationDto,
  mergeAdminInvitationPages,
  mutateAdminInvitationAndRefresh,
  type AdminInvitationCreateInput,
  type InvitationPreset,
} from "./InvitationsPanel";
import { validatedInvitationStatus } from "@/lib/partner/navigation";
import {
  beginManagementLoad,
  blockerExplanation,
  generateIdempotencyKey,
  isStaleTransferResponse,
  stableStringHash,
  managementViewerFromSession,
  mapTransferItemActionLabel,
  mapTransferPolicyLabel,
  mapTransferPreviewViewModel,
  mapTransferReversalPreviewViewModel,
  mutateTransferAndRefresh,
  parseTransferSearchParams,
  saveMemberChanges,
  transferApplyPayload,
  transferPreviewPayload,
  transferReversalApplyPayload,
  transferReversalPreviewPayload,
  calculateSupportTimeRemaining,
  mapSupportStartError,
  mapSupportMemberActivityItem,
  startSupportModeSession,
  exitSupportModeSession,
  fetchAdminApps,
  fetchAdminSystemStatus,
  fetchRoomsCoordinators,
  fetchRoomsManagementSnapshot,
  fetchSupportSessionContext,
  fetchSupportMemberActivity,
  fetchSupportModuleAccess,
  isStaleOperationsResponse,
} from "./client";
import { ManagementApp } from "./ManagementApp";
import { Modal } from "./ui";
import type { AccessRequest } from "./MembersAccessPanel";
import type { AccountRequest } from "./AccountDirectoryPanel";
import type {
  AccountTransferItemDto,
  AccountTransferPreviewDto,
  AccountTransferReversalPreviewDto,
  AdminAccountModuleDecision,
  AdminAccountRecord,
  AdminAuditEntry,
  AdminInvitationDirectoryResponse,
  AdminInvitationDto,
  AgeGroupRecord,
  ManagementCoreSnapshot,
  MemberRecord,
  MemberTitle,
  PartnerManagementClient,
} from "./types";

const navigationState = vi.hoisted(() => ({ tab: "accounts" }));
vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(`tab=${navigationState.tab}`),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}));
vi.mock("next/link", () => ({ default: ({ children }: { children?: unknown }) => children }));
(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const ageGroups: AgeGroupRecord[] = [{
  id: "age-1",
  name: "Young Adults",
  memberCount: 1,
  groups: [{ id: "group-a", name: "North Circle", memberCount: 1, units: [{ id: "unit-b", name: "Unit B", memberCount: 1 }] }],
}];

const sourceText = (relativePath: string) => readFileSync(fileURLToPath(new URL(relativePath, import.meta.url)), "utf8");

const editableMember: MemberRecord = {
  id: "member-1",
  membershipId: "membership-1",
  name: "Casey Vale",
  title: "sister",
  initials: "CV",
  ageGroupId: "age-1",
  ageGroupName: "Young Adults",
  groupId: "group-a",
  groupName: "North Circle",
  unitId: "unit-a",
  unitName: "Unit A",
  role: "member",
  status: "active",
};

const moduleDecision = (overrides: Partial<AdminAccountModuleDecision> = {}): AdminAccountModuleDecision => ({
  key: "rooms",
  moduleKey: "rooms",
  granted: false,
  effectiveAccess: false,
  effective: false,
  canActivate: true,
  status: "active",
  route: "/rooms",
  source: "none",
  sources: ["none"],
  suppressedSources: [],
  denial: null,
  denialExplanation: null,
  catalog: "active",
  ...overrides,
});

const account = (modules: Partial<Record<"worship" | "rooms", AdminAccountModuleDecision>> = {}): AdminAccountRecord => ({
  id: "account-1",
  displayName: "Casey Vale",
  memberTitle: null,
  verificationState: "verified",
  effectiveState: "operational",
  lifecycleState: "operational",
  emailMasked: "c••••y@example.test",
  accountRevision: 4,
  lifecycleVersion: 2,
  authGeneration: 2,
  placement: null,
  roles: [],
  worship: [],
  activeSessionCount: 1,
  pendingReview: null,
  allowedActions: { suspend: true, beginDeletionReview: true, approveDeletionReview: false, cancelDeletionReview: false, reactivate: false, editProfile: true, manageModules: true, issueRecovery: true },
  modules: {
    worship: moduleDecision({ key: "worship", moduleKey: "worship", route: "/worship" }),
    rooms: moduleDecision(),
    ...modules,
  },
});

describe("Administrator viewer scope mapping", () => {
  it("uses the specific authorized group scope instead of membership order", () => {
    const viewer = managementViewerFromSession({
      user: { displayName: "Morgan Reed" },
      memberships: [
        { id: "unit-membership", role: "unit_leader", ageGroupId: "age-1", groupId: "group-b", unitId: "unit-other" },
        { id: "group-membership", role: "group_leader", ageGroupId: "age-1", groupId: "group-a", unitId: null },
      ],
      scopes: {
        isAppAdmin: false,
        ageGroupIds: ["age-1"],
        managedGroupIds: ["group-a"],
        managedUnitIds: ["unit-b"],
      },
    }, ageGroups);
    expect(viewer).toMatchObject({ role: "group_leader", groupId: "group-a", unitId: undefined });
  });

  it("fails closed when no membership matches an authoritative managed scope", () => {
    expect(() => managementViewerFromSession({
      user: { displayName: "Morgan Reed" },
      memberships: [{ id: "member", role: "member", ageGroupId: "age-1", groupId: "group-a", unitId: "unit-a" }],
      scopes: { isAppAdmin: false, ageGroupIds: ["age-1"], managedGroupIds: [], managedUnitIds: [] },
    }, ageGroups)).toThrow("Administrator scope could not be verified.");
  });

  it("fails closed when more than one group membership matches", () => {
    expect(() => managementViewerFromSession({
      user: { displayName: "Morgan Reed" },
      memberships: [
        { id: "group-a", role: "group_leader", ageGroupId: "age-1", groupId: "group-a", unitId: null },
        { id: "group-b", role: "group_leader", ageGroupId: "age-1", groupId: "group-b", unitId: null },
      ],
      scopes: { isAppAdmin: false, ageGroupIds: ["age-1"], managedGroupIds: ["group-a", "group-b"], managedUnitIds: [] },
    }, ageGroups)).toThrow("Administrator scope could not be verified.");
  });

  it("fails closed when more than one unit membership matches", () => {
    expect(() => managementViewerFromSession({
      user: { displayName: "Morgan Reed" },
      memberships: [
        { id: "unit-a", role: "unit_leader", ageGroupId: "age-1", groupId: "group-a", unitId: "unit-a" },
        { id: "unit-b", role: "unit_leader", ageGroupId: "age-1", groupId: "group-a", unitId: "unit-b" },
      ],
      scopes: { isAppAdmin: false, ageGroupIds: ["age-1"], managedGroupIds: [], managedUnitIds: ["unit-a", "unit-b"] },
    }, ageGroups)).toThrow("Administrator scope could not be verified.");
  });

  it("fails closed when group and unit assignments both match", () => {
    expect(() => managementViewerFromSession({
      user: { displayName: "Morgan Reed" },
      memberships: [
        { id: "group-a", role: "group_leader", ageGroupId: "age-1", groupId: "group-a", unitId: null },
        { id: "unit-b", role: "unit_leader", ageGroupId: "age-1", groupId: "group-a", unitId: "unit-b" },
      ],
      scopes: { isAppAdmin: false, ageGroupIds: ["age-1"], managedGroupIds: ["group-a"], managedUnitIds: ["unit-b"] },
    }, ageGroups)).toThrow("Administrator scope could not be verified.");
  });

  it("fails closed when a matching membership has no returned age group", () => {
    expect(() => managementViewerFromSession({
      user: { displayName: "Morgan Reed" },
      memberships: [{ id: "group-a", role: "group_leader", ageGroupId: "age-missing", groupId: "group-a", unitId: null }],
      scopes: { isAppAdmin: false, ageGroupIds: ["age-missing"], managedGroupIds: ["group-a"], managedUnitIds: [] },
    }, ageGroups)).toThrow("Administrator scope could not be verified.");
  });

  it.each([true, false])("saves an enabled=%s module decision, then adopts the exact refreshed account detail", async (enabled) => {
    const requests: Array<{ path: string; init?: RequestInit }> = [];
    const request: AccessRequest = async <T>(path: string, init?: RequestInit) => {
      requests.push({ path, init });
      return account() as T;
    };
    const refreshed = { ...account(), accountRevision: 5 };
    const outcome = await saveAdminModuleAccessAndRefresh({
      accountId: "account-1",
      module: "rooms",
      enabled,
      reason: "Current service",
      expectedAccessRevision: 4,
      idempotencyKey: "admin-module:account-1:rooms:change-1",
      request,
      refresh: async () => refreshed,
    });

    expect(outcome).toMatchObject({ kind: "refreshed", data: refreshed });
    expect(outcome.data).not.toHaveProperty("accounts");
    expect(requests).toHaveLength(1);
    expect(requests[0]).toMatchObject({
      path: "/api/partner/admin/accounts/account-1/modules/rooms",
      init: {
        method: "PATCH",
        body: JSON.stringify({ enabled, reason: "Current service", expectedAccessRevision: 4 }),
        headers: { "Idempotency-Key": "admin-module:account-1:rooms:change-1" },
      },
    });
  });

  it("reports a saved decision when the authoritative refresh fails without inventing a decision", async () => {
    const request: AccessRequest = async <T>() => account() as T;
    const outcome = await saveAdminModuleAccessAndRefresh({
      accountId: "account-1",
      module: "rooms",
      enabled: true,
      reason: "Current service",
      expectedAccessRevision: 4,
      idempotencyKey: "admin-module:account-1:rooms:change-2",
      request,
      refresh: async () => { throw new Error("Refresh unavailable"); },
    });

    expect(outcome).toMatchObject({ kind: "saved_refresh_failed", message: "Refresh unavailable" });
    expect(outcome).not.toHaveProperty("data");
  });

  it("issues a recovery link to the verified address with a revision and stable idempotency key", async () => {
    const requests: Array<{ path: string; init?: RequestInit }> = [];
    const request: AccessRequest = async <T>(path: string, init?: RequestInit) => {
      requests.push({ path, init });
      return {
        queued: true,
        requestId: "rcv_0123456789abcdef0123456789abcdef",
        accountId: "account-1",
        expiresAt: "2026-08-31T10:00:00.000Z",
        provider: "pending_auth_integration",
      } as T;
    };
    const refreshed = { ...account(), accountRevision: 5 };
    const outcome = await issueAdminRecoveryAndRefresh({
      accountId: "account-1",
      expectedAccountRevision: 4,
      reason: "Administrator requested a fresh sign-in link",
      idempotencyKey: "admin-recovery:account-1:issue-1",
      request,
      refresh: async () => refreshed,
    });

    expect(outcome).toMatchObject({ kind: "refreshed", data: refreshed, result: { queued: true } });
    expect(requests).toHaveLength(1);
    expect(requests[0]).toMatchObject({
      path: "/api/partner/admin/accounts/account-1/recovery",
      init: {
        method: "POST",
        headers: { "Idempotency-Key": "admin-recovery:account-1:issue-1" },
        body: JSON.stringify({ expectedAccountRevision: 4, reason: "Administrator requested a fresh sign-in link" }),
      },
    });
    expect(String(requests[0]?.init?.body)).not.toContain("@");
    expect(outcome.data).not.toHaveProperty("accounts");
  });

  it("keeps the issuance result when refresh fails and preserves the retry truth", async () => {
    const request: AccessRequest = async <T>() => ({
      queued: true,
      requestId: "rcv_0123456789abcdef0123456789abcdef",
      accountId: "account-1",
      expiresAt: "2026-08-31T10:00:00.000Z",
      provider: "pending_auth_integration",
    } as T);
    const outcome = await issueAdminRecoveryAndRefresh({
      accountId: "account-1",
      expectedAccountRevision: 4,
      reason: "Fresh sign-in link requested",
      idempotencyKey: "admin-recovery:account-1:issue-2",
      request,
      refresh: async () => { throw new Error("Refresh unavailable"); },
    });

    expect(outcome).toMatchObject({ kind: "saved_refresh_failed", message: "Refresh unavailable", result: { queued: true } });
    expect(outcome).not.toHaveProperty("data");
  });

  it("targets any authoritative eligible account, not only app administrators", () => {
    const nonAdmin: AdminAccountRecord = {
      ...account(),
      id: "usr_44444444444444444444444444444444",
      roles: [{ id: "member-role", role: "member", scope: { ageGroupId: null, groupId: null, unitId: null }, startedAt: "2026-08-01T09:00:00.000Z" }],
    };
    expect(isRecoveryEligible(nonAdmin)).toBe(true);
    expect(recoveryTargetForAccount([nonAdmin], nonAdmin.id)).toBe(nonAdmin);

    const pending: AdminAccountRecord = {
      ...nonAdmin,
      id: "usr_55555555555555555555555555555555",
      verificationState: "pending",
      effectiveState: "pending_verification",
      emailMasked: null,
      allowedActions: { suspend: false, beginDeletionReview: false, approveDeletionReview: false, cancelDeletionReview: false, reactivate: false, editProfile: true, manageModules: false, issueRecovery: false },
    };
    const suspended: AdminAccountRecord = {
      ...nonAdmin,
      id: "usr_66666666666666666666666666666666",
      effectiveState: "suspended",
      lifecycleState: "suspended",
      allowedActions: { suspend: false, beginDeletionReview: false, approveDeletionReview: false, cancelDeletionReview: false, reactivate: false, editProfile: true, manageModules: false, issueRecovery: false },
    };
    expect(isRecoveryEligible(pending)).toBe(false);
    expect(isRecoveryEligible(suspended)).toBe(false);
    expect(recoveryTargetForAccount([pending, suspended], pending.id)).toBeNull();
    expect(recoveryTargetForAccount([nonAdmin], "missing-account")).toBeNull();

    const accessSource = sourceText("./MembersAccessPanel.tsx");
    expect(accessSource).toContain("member.allowedActions.issueRecovery === true");
    expect(accessSource).not.toContain("roles.some((role) => role.role === \"app_admin\")");
    expect(accessSource).toContain("const activeSelectedAccountId = requestedAccountId");
    expect(accessSource).toContain("router.replace(accessTabHref(basePath))");
    expect(accessTabHref("/manage")).toBe("/manage?tab=access");
  });

  it("clears deep-link recovery state when search or reset replaces the collection, not pagination", () => {
    const accessSource = sourceText("./MembersAccessPanel.tsx");
    const searchStart = accessSource.indexOf("async function searchAccounts");
    const loadMoreStart = accessSource.indexOf("async function loadMoreAccounts");
    const resetStart = accessSource.indexOf("function resetSearch");
    expect(searchStart).toBeGreaterThanOrEqual(0);
    expect(loadMoreStart).toBeGreaterThan(searchStart);
    expect(resetStart).toBeGreaterThan(loadMoreStart);
    expect(accessSource).toContain("const suppressedRequestedAccountId = useRef<string | null>(null)");
    expect(accessSource).toContain("suppressedRequestedAccountId.current === requestedAccountId");
    expect(accessSource.slice(searchStart, loadMoreStart)).toContain("clearRequestedAccount();");
    expect(accessSource.slice(loadMoreStart, resetStart)).not.toContain("clearRequestedAccount();");
    expect(accessSource.slice(resetStart, accessSource.indexOf("useEffect(() =>", resetStart))).toContain("clearRequestedAccount();");
  });

  it("keeps the recovery workflow on the canonical endpoint and preview-only copy", () => {
    const panelSource = sourceText("./MembersAccessPanel.tsx");
    expect(panelSource).toContain("/api/partner/admin/accounts/${encodeURIComponent(accountId)}/recovery");
    expect(panelSource).toContain("Send recovery link");
    expect(panelSource).toContain("Preview only: no recovery link was issued");
    expect(panelSource).not.toContain("/api/partner/members/");
    expect(panelSource).not.toContain("/recovery-email");
    expect(panelSource).not.toContain("New recovery email");
  });

  it("refreshes the exact mutation target and keeps preview lifecycle controls inert", () => {
    const accessSource = sourceText("./MembersAccessPanel.tsx");
    const directorySource = sourceText("./AccountDirectoryPanel.tsx");
    expect(accessSource).toContain("refresh: () => fetchAccountDetail(target.member.id)");
    expect(accessSource).toContain("refresh: () => fetchAccountDetail(target.id)");
    expect(accessSource).toContain("preserveRefreshedAccount(outcome.data)");
    expect(accessSource).not.toContain("refresh: fetchAccess");
    expect(directorySource).toContain("account.allowedActions[LIFECYCLE_PERMISSION[action]]");
    expect(directorySource).toContain('suspend: "suspend"');
    expect(directorySource).toContain('begin_deletion_review: "beginDeletionReview"');
    expect(directorySource).toContain('cancel_deletion_review: "cancelDeletionReview"');
    expect(directorySource).toContain('reactivate: "reactivate"');
    expect(directorySource).toContain("disabled={preview}");
    expect(directorySource).toContain("Preview only: lifecycle controls are disabled.");
    expect(directorySource).toContain("Returned sources:");
    expect(directorySource).toContain("Suppressed sources:");
    expect(directorySource).toContain("Availability:");
    expect(directorySource).toContain('decision.source === "explicit_denial" ? "Denied"');
  });

  it("keeps Accounts, Access, and Invitations available when legacy snapshot data is unavailable", () => {
    const clientSource = sourceText("./client.ts");
    const managementSource = sourceText("./ManagementApp.tsx");
    expect(clientSource).toContain("legacyDataUnavailable = true");
    expect(clientSource).toContain("return { members: [] }");
    expect(clientSource).toContain("const invitations: InviteRecord[] = [];");
    expect(clientSource).toContain("legacyDataUnavailable,");
    expect(managementSource).toContain("snapshot.legacyDataUnavailable");
    expect(managementSource).toContain('tab !== "accounts" && tab !== "access" && tab !== "invitations"');
  });

  it("returns core authority while a never-resolving legacy load continues in the background", async () => {
    let legacyStarted = false;
    const core = {
      viewer: { name: "Morgan Reed", role: "app_admin" as const, scopeLabel: "All age groups", companionEnabled: false },
      ageGroups,
    };
    const client = {
      load: async () => ({ ...core, members: [], invitations: [] }),
      loadCore: async () => core,
      loadLegacy: async () => {
        legacyStarted = true;
        return new Promise<never>(() => undefined);
      },
    } satisfies Pick<PartnerManagementClient, "load" | "loadCore" | "loadLegacy">;

    const pending = await beginManagementLoad(client);
    expect(pending.core).toBe(core);
    expect(legacyStarted).toBe(true);
    expect(await Promise.race([Promise.resolve(pending.core.viewer.role), Promise.resolve("legacy blocked")])).toBe("app_admin");

    const managementSource = sourceText("./ManagementApp.tsx");
    expect(managementSource).toContain("const pending = await beginManagementLoad(client)");
    expect(managementSource).toContain("void pending.legacy.then");
    expect(managementSource).toContain('tab !== "accounts" && tab !== "access" && tab !== "invitations"');
    expect(managementSource).toContain("data is still loading");
  });

  it("mounts Accounts before a never-resolving legacy load", async () => {
    navigationState.tab = "accounts";
    let legacyStarted = false;
    const core: ManagementCoreSnapshot = {
      viewer: { name: "Morgan Reed", role: "app_admin", scopeLabel: "All age groups", companionEnabled: false },
      ageGroups,
    };
    const client = {
      load: async () => ({ ...core, members: [], invitations: [] }),
      loadCore: async () => core,
      loadLegacy: async () => {
        legacyStarted = true;
        return new Promise<never>(() => undefined);
      },
    } as unknown as PartnerManagementClient;
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ accounts: [], nextCursor: null, limit: 50 }), { status: 200, headers: { "Content-Type": "application/json" } })));
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);
    try {
      await act(async () => { root.render(createElement(ManagementApp, { client })); });
      await new Promise((resolve) => setTimeout(resolve, 30));
      await act(async () => undefined);
      expect(legacyStarted).toBe(true);
      expect(host.textContent).toContain("Accounts");
      expect(host.textContent).toContain("Find an account");
      navigationState.tab = "overview";
      await act(async () => { root.render(createElement(ManagementApp, { client })); });
      expect(host.textContent).toContain("Overview data is still loading");
      expect(host.textContent).not.toContain("0 members");
      navigationState.tab = "organization";
      await act(async () => { root.render(createElement(ManagementApp, { client })); });
      expect(host.textContent).toContain("Organization data is still loading");
      navigationState.tab = "accounts";
    } finally {
      await act(async () => root.unmount());
      host.remove();
      vi.unstubAllGlobals();
    }
  });

  it("preserves core after legacy error, fails closed on overlapping core retry, then restores on retry", async () => {
    navigationState.tab = "accounts";
    let coreAttempts = 0;
    const core: ManagementCoreSnapshot = {
      viewer: { name: "Morgan Reed", role: "app_admin", scopeLabel: "All age groups", companionEnabled: false },
      ageGroups,
    };
    const client = {
      load: async () => ({ ...core, members: [], invitations: [] }),
      loadCore: async () => {
        coreAttempts += 1;
        if (coreAttempts === 2) throw new Error("Core refresh unavailable");
        return core;
      },
      loadLegacy: async () => { throw new Error("Legacy roster unavailable"); },
    } as unknown as PartnerManagementClient;
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ accounts: [], nextCursor: null, limit: 50 }), { status: 200, headers: { "Content-Type": "application/json" } })));
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);
    const settle = () => new Promise((resolve) => setTimeout(resolve, 30));
    try {
      await act(async () => { root.render(createElement(ManagementApp, { client })); });
      await settle();
      await act(async () => undefined);
      expect(host.textContent).toContain("Find an account");

      const overlappingClient = { ...client };
      await act(async () => { root.render(createElement(ManagementApp, { client: overlappingClient })); });
      await settle();
      await act(async () => undefined);
      expect(host.textContent).toContain("Organization could not be loaded");
      expect(host.textContent).not.toContain("Find an account");

      const retry = host.querySelector("button");
      expect(retry).not.toBeNull();
      await act(async () => { retry?.dispatchEvent(new MouseEvent("click", { bubbles: true })); });
      await settle();
      await act(async () => undefined);
      expect(host.textContent).toContain("Find an account");

      navigationState.tab = "overview";
      await act(async () => { root.render(createElement(ManagementApp, { client: overlappingClient })); });
      await settle();
      await act(async () => undefined);
      expect(host.textContent).toContain("Overview data is unavailable");
      expect(host.textContent).not.toContain("0 members");
    } finally {
      await act(async () => root.unmount());
      host.remove();
      vi.unstubAllGlobals();
      navigationState.tab = "accounts";
    }
  });

  it("fails closed after a core refresh error while retaining legacy-only error truth", () => {
    const managementSource = sourceText("./ManagementApp.tsx");
    const coreCatch = managementSource.indexOf("setSnapshot(null)");
    expect(coreCatch).toBeGreaterThanOrEqual(0);
    expect(managementSource.slice(coreCatch - 100, coreCatch + 160)).toContain("setLegacyLoading(false)");
    expect(managementSource).toContain("setSnapshot((current) => current ? { ...current, legacyDataUnavailable: true }");
    expect(managementSource).toContain("void load().catch(() => undefined)");
    expect(managementSource).toContain("Organization could not be loaded");
  });

  it("keeps legacy-dependent panels and member actions truthful until the legacy load succeeds", () => {
    const managementSource = sourceText("./ManagementApp.tsx");
    expect(managementSource).toContain("const legacyReady = !legacyLoading && !snapshot.legacyDataUnavailable");
    expect(managementSource).toContain('subject="Overview"');
    expect(managementSource).toContain('subject="Organization"');
    expect(managementSource).toContain("legacyReady && leaderTarget");
    expect(managementSource).toContain("legacyReady && <EditMemberDialog");
    expect(managementSource).toContain("setArchiveTarget(null)");
    expect(managementSource).toContain("setLeaderTarget(null)");
    expect(managementSource).toContain("if (sequence !== loadSequence.current) {");
    expect(managementSource).toContain("if (sequence !== loadSequence.current) return;");
    expect(managementSource).toContain("void pending.legacy?.catch(() => undefined)");
  });

  it("uses authoritative effective status for derived access and denial precedence", () => {
    const member = account({
      worship: moduleDecision({ key: "worship", moduleKey: "worship", route: "/worship", granted: true, effectiveAccess: true, effective: true, source: "administrator", sources: ["administrator"] }),
      rooms: moduleDecision({ source: "explicit_denial", granted: true, effectiveAccess: true, effective: true, sources: ["explicit_denial"], suppressedSources: ["direct_grant", "worship_department_membership"], denial: "Module is not available to this account", denialExplanation: "Explicit module denial suppresses every other access source." }),
    });
    expect(accessExplanation(member, "worship")).toMatchObject({ status: "granted", source: "administrator" });
    expect(accessExplanation(member, "rooms")).toMatchObject({ status: "denied", source: "explicit_denial", suppressedSources: ["direct_grant", "worship_department_membership"] });
    const accessSource = sourceText("./MembersAccessPanel.tsx");
    expect(accessSource).toContain("access.status === \"granted\"");
    expect(accessSource).toContain("Direct grant:");
  });

  it("uses the POST search contract without placing the query in a URL", () => {
    expect(adminAccountDirectoryPath("next-page")).toBe("/api/partner/admin/accounts?limit=50&cursor=next-page");
    expect(adminAccountSearchPayload(" Casey Vale ", "next-page")).toEqual({ displayName: "Casey Vale", cursor: "next-page", limit: 50 });
    expect(adminAccountSearchPayload("casey@example.test")).toEqual({ email: "casey@example.test", limit: 50 });
    expect(adminAccountSearchPayload("   ")).toBeNull();
  });

  it("deduplicates accounts while loading a cursor page", () => {
    const nextAccount = { ...account(), id: "account-2", displayName: "Taylor Park" };
    const merged = mergeAdminAccountPages(
      { accounts: [account()], nextCursor: "next-page", limit: 50 },
      { accounts: [account(), nextAccount], nextCursor: null, limit: 50 },
    );
    expect(merged.accounts.map((member) => member.id)).toEqual(["account-1", "account-2"]);
    expect(merged.nextCursor).toBeNull();
  });

  it("keeps the account detail URL opaque and safely scoped to the Accounts tab", () => {
    const accountId = "usr_11111111111111111111111111111111";
    expect(accountDetailHref("/manage", accountId)).toBe(`/manage?tab=accounts&account=${accountId}`);
    expect(accountDetailHref("/manage")).toBe("/manage?tab=accounts");
    expect(accountRecoveryHref("/manage", accountId)).toBe(`/manage?tab=access&account=${accountId}`);
    expect(adminAccountDetailPath(accountId)).toBe(`/api/partner/admin/accounts/${accountId}`);
    const directorySource = sourceText("./AccountDirectoryPanel.tsx");
    const managementSource = sourceText("./ManagementApp.tsx");
    expect(directorySource).toContain("router.replace(accountDetailHref(basePath))");
    expect(directorySource).toContain("account.effectiveState");
    expect(directorySource).toContain("account.verificationState === \"pending\"");
    expect(directorySource).toContain("account.activeSessionCount");
    expect(directorySource).toContain("account.pendingReview");
    expect(directorySource).toContain("account.allowedActions[LIFECYCLE_PERMISSION[action]]");
    expect(directorySource).toContain("begin_deletion_review: \"beginDeletionReview\"");
    expect(directorySource).not.toContain("/api/partner/members");
    expect(managementSource).not.toContain("AccountDirectoryPanel members=");
    expect(managementSource).not.toContain("manageableMembers");
    expect(managementSource).toContain("item.id !== \"accounts\"");
    expect(directorySource).toContain("Returned sources:");
    expect(directorySource).toContain("Suppressed sources:");
    expect(directorySource).toContain("Availability:");
    expect(directorySource).toContain("Preview only: lifecycle controls are disabled.");
  });

  it("uses authoritative POST search and keyset pagination without PII in URLs", () => {
    expect(directorySearchPayload("Casey Vale", "next-page")).toEqual({ displayName: "Casey Vale", cursor: "next-page", limit: 50 });
    expect(directorySearchPayload("casey@example.test")).toEqual({ email: "casey@example.test", limit: 50 });
    expect(directorySearchPayload("  ")).toBeNull();
    const second = { ...account(), id: "account-2", displayName: "Taylor Park" };
    const merged = mergeDirectoryPages(
      { accounts: [account()], nextCursor: "next-page", limit: 50 },
      { accounts: [account(), second], nextCursor: null, limit: 50 },
    );
    expect(merged.accounts.map((item) => item.id)).toEqual(["account-1", "account-2"]);
    expect(adminAccountDirectoryPath("next-page")).toBe("/api/partner/admin/accounts?limit=50&cursor=next-page");
  });

  it.each(["suspend", "begin_deletion_review", "reactivate"] as const)("sends the %s lifecycle action with revision and bounded reason", async (action) => {
    const requests: Array<{ path: string; init?: RequestInit }> = [];
    const request: AccountRequest = async <T>(path: string, init?: RequestInit) => {
      requests.push({ path, init });
      return account() as T;
    };
    const refreshed = { ...account(), lifecycleVersion: 3, authGeneration: 3 };
    const outcome = await mutateAdminAccountLifecycleAndRefresh({
      accountId: "account-1",
      action,
      expectedAccountRevision: 4,
      reason: " Current lifecycle review ",
      reviewId: "review-ignored",
      request,
      refresh: async () => refreshed,
    });
    expect(outcome).toMatchObject({ kind: "refreshed", data: refreshed });
    expect(requests[0]).toMatchObject({
      path: "/api/partner/admin/accounts/account-1/lifecycle",
      init: { method: "PATCH", body: JSON.stringify({ action, expectedAccountRevision: 4, reason: "Current lifecycle review" }) },
    });
    expect(requests[0]?.init?.headers).toBeUndefined();
    expect(String(requests[0]?.init?.body)).not.toContain("@");
  });

  it("sends the cancellation review ID only for cancel_deletion_review", async () => {
    expect(adminAccountLifecyclePayload("cancel_deletion_review", 4, "Cancel review", "review-1")).toEqual({ action: "cancel_deletion_review", expectedAccountRevision: 4, reason: "Cancel review", reviewId: "review-1" });
    expect(() => adminAccountLifecyclePayload("cancel_deletion_review", 4, "Cancel review")).toThrow("pending deletion review");
  });

  it("keeps approval unavailable and rejects an unsupported lifecycle request", () => {
    expect(() => adminAccountLifecyclePayload("approve_deletion_review", 4, "Approve review", "review-1")).toThrow("not available");
    const directorySource = sourceText("./AccountDirectoryPanel.tsx");
    expect(directorySource).toContain("Approval remains unavailable because the backend approval boundary is still pending.");
    expect(directorySource).toContain("Approve deletion review unavailable");
  });

  it("preserves stale errors and saved-but-refresh-failed truth for lifecycle changes", async () => {
    const staleRequest: AccountRequest = async () => { throw new Error("The account changed. Refresh before trying again."); };
    await expect(mutateAdminAccountLifecycleAndRefresh({
      accountId: "account-1",
      action: "suspend",
      expectedAccountRevision: 4,
      reason: "Suspend for review",
      request: staleRequest,
      refresh: async () => account(),
    })).rejects.toThrow("account changed");

    const outcome = await mutateAdminAccountLifecycleAndRefresh({
      accountId: "account-1",
      action: "suspend",
      expectedAccountRevision: 4,
      reason: "Suspend for review",
      request: async <T>() => account() as T,
      refresh: async () => { throw new Error("Directory refresh unavailable"); },
    });
    expect(outcome).toMatchObject({ kind: "saved_refresh_failed", result: account(), message: "Directory refresh unavailable" });
    expect(outcome).not.toHaveProperty("data");
  });

  it("keeps canonical invitations free of raw tokens, credentials, or link displays", () => {
    const panelSource = sourceText("./InvitationsPanel.tsx");
    expect(panelSource).not.toMatch(/token|tokenHash|rawToken/i);
    expect(panelSource).toContain("Private links reveal no roster details");
  });

  it("mirrors deny and grant transitions for administrator, worship, and direct sources in preview", () => {
    const derived = account({ rooms: moduleDecision({ source: "administrator", sources: ["administrator"], granted: true, effectiveAccess: true, effective: true }) });
    const denied = previewAdminModuleMutation(derived, "rooms", false);
    expect(denied.modules.rooms).toMatchObject({ source: "explicit_denial", effective: false, suppressedSources: ["administrator"] });
    const restored = previewAdminModuleMutation(denied, "rooms", true);
    expect(restored.modules.rooms).toMatchObject({ source: "administrator", effective: true, sources: ["administrator", "direct_grant"], suppressedSources: [] });

    const worship = account({ rooms: moduleDecision({ source: "worship_department_membership", sources: ["worship_department_membership"], granted: true, effectiveAccess: true, effective: true }) });
    expect(previewAdminModuleMutation(worship, "rooms", false).modules.rooms.suppressedSources).toEqual(["worship_department_membership"]);
    const direct = account({ rooms: moduleDecision({ source: "direct_grant", sources: ["direct_grant"], granted: true, effectiveAccess: true, effective: true }) });
    expect(previewAdminModuleMutation(direct, "rooms", false).modules.rooms.suppressedSources).toEqual(["direct_grant"]);
  });

  it("keeps session redirects single-owned and list markup valid", () => {
    const appShellSource = sourceText("../AppShell.tsx");
    const accountSource = sourceText("../../../app/me/page.tsx");
    expect(appShellSource).toContain("canonicalSessionReturnPath(pathname, window.location.search)");
    expect(accountSource).toContain('router.replace(signInPathFor("/me"))');
    expect(accountSource).not.toContain("window.location");

    const structureSource = sourceText("./StructurePanel.tsx");
    expect(structureSource).toContain("<ul className=\"flex gap-2 overflow-x-auto pb-1\"");
    expect(structureSource).toContain("<li key={ageGroup.id}");
    const statusSource = sourceText("./SystemStatusPanel.tsx");
    expect(statusSource).not.toContain("<dt");
    expect(statusSource).not.toContain("<dd");
    expect(statusSource).toContain("role=\"listitem\"");
  });

  it("keeps canonical account and invitation surfaces free of legacy Preaching controls", () => {
    const accountSource = sourceText("../../../app/me/page.tsx");
    expect(accountSource).toContain("AccountEmailSettings");
    expect(accountSource).toContain("Try again");
    expect(accountSource).not.toMatch(/TextingSettings|preaching|reminder|phone\/preferences/i);

    const invitationsSource = sourceText("./InvitationsPanel.tsx");
    expect(invitationsSource).not.toMatch(/join-applications|group-join-links|ReusableJoinSection|companionEnabled/);

    const accessSource = sourceText("./MembersAccessPanel.tsx");
    expect(accessSource).toContain("Retry refresh");
    expect(accessSource).toMatch(/!data.*Retry/);
  });

  it("refreshes after a profile save when placement fails, then reports the partial result", async () => {
    const calls: string[] = [];
    const result = await saveMemberChanges({
      client: {
        updateMember: async () => { calls.push("profile"); },
        moveMember: async () => { calls.push("placement"); throw new Error("Placement unavailable"); },
      },
      member: editableMember,
      displayName: "Casey Vale",
      title: editableMember.title as MemberTitle,
      ageGroupId: "age-2",
      groupId: "group-b",
      unitId: "unit-b",
      placementChanged: true,
      refresh: async () => { calls.push("refresh"); },
    });

    expect(result).toMatchObject({ kind: "partial", placementError: new Error("Placement unavailable") });
    expect(calls).toEqual(["profile", "placement", "refresh"]);
  });

  it("keeps a profile save explicit when placement and the follow-up refresh both fail", async () => {
    const result = await saveMemberChanges({
      client: {
        updateMember: async () => undefined,
        moveMember: async () => { throw new Error("Placement unavailable"); },
      },
      member: editableMember,
      displayName: "Casey Vale",
      title: editableMember.title as MemberTitle,
      ageGroupId: "age-2",
      groupId: "group-b",
      unitId: "unit-b",
      placementChanged: true,
      refresh: async () => { throw new Error("Refresh unavailable"); },
    });

    expect(result).toMatchObject({
      kind: "partial_refresh_failed",
      placementError: new Error("Placement unavailable"),
      refreshError: new Error("Refresh unavailable"),
    });
  });
});

describe("Audit view", () => {
  const auditEvent = (overrides: Partial<AdminAuditEntry> = {}): AdminAuditEntry => ({
    id: "aev_11111111111111111111111111111111",
    actorUserId: "usr_11111111111111111111111111111111",
    action: "admin.account_lifecycle.suspend",
    resourceType: "account",
    resourceId: "usr_33333333333333333333333333333333",
    before: { lifecycleState: "operational" },
    after: { lifecycleState: "suspended" },
    createdAt: "2026-08-30T17:05:00.000Z",
    ...overrides,
  });

  it("builds the audit API path with only the present filters", () => {
    expect(adminAuditPath()).toBe("/api/partner/admin/audit?limit=50");
    expect(adminAuditPath({ accountId: "usr_11111111111111111111111111111111" }))
      .toBe("/api/partner/admin/audit?limit=50&accountId=usr_11111111111111111111111111111111");
    expect(adminAuditPath({ action: "admin.account_lifecycle.suspend", cursor: "cursor-1" }))
      .toBe("/api/partner/admin/audit?limit=50&action=admin.account_lifecycle.suspend&cursor=cursor-1");
  });

  it("builds the Audit tab URL contract with tab plus optional account and action state", () => {
    expect(auditTabHref("/manage")).toBe("/manage?tab=audit");
    expect(auditTabHref("/manage", { accountId: "usr_11111111111111111111111111111111" }))
      .toBe("/manage?tab=audit&account=usr_11111111111111111111111111111111");
    expect(auditTabHref("/manage", { action: "admin.account_lifecycle.suspend" }))
      .toBe("/manage?tab=audit&action=admin.account_lifecycle.suspend");
  });

  it("validates the opaque account id and action filter independently, without PII leaking through", () => {
    expect(validatedAuditAccountId("usr_11111111111111111111111111111111")).toBe("usr_11111111111111111111111111111111");
    expect(validatedAuditAccountId("casey@example.test")).toBeNull();
    expect(validatedAuditAccountId(null)).toBeNull();
    expect(validatedAuditAction("admin.account_lifecycle.suspend")).toBe("admin.account_lifecycle.suspend");
    expect(validatedAuditAction("DROP TABLE;")).toBeNull();
    expect(validatedAuditAction("a".repeat(121))).toBeNull();
    expect(validatedAuditAction(null)).toBeNull();
  });

  it("dedupes audit pages by event id and keeps the latest cursor", () => {
    const first = { events: [auditEvent()], nextCursor: "cursor-1" };
    const second = { events: [auditEvent(), auditEvent({ id: "aev_22222222222222222222222222222222" })], nextCursor: null };
    expect(mergeAuditPages(first, second)).toEqual({
      events: [auditEvent(), auditEvent({ id: "aev_22222222222222222222222222222222" })],
      nextCursor: null,
    });
  });

  it("formats an audit action code into a readable label", () => {
    expect(auditActionLabel("admin.account_lifecycle.suspend")).toBe("Admin Account Lifecycle Suspend");
    expect(auditActionLabel("admin.account_recovery.requested")).toBe("Admin Account Recovery Requested");
  });

  it("keeps only primitive audit detail fields, never an object or array", () => {
    expect(auditDetailFields({ reason: "Requested by the member", count: 2, queued: true })).toEqual([
      { key: "reason", value: "Requested by the member" },
      { key: "count", value: "2" },
      { key: "queued", value: "true" },
    ]);
    expect(auditDetailFields({ nested: { a: 1 }, list: [1, 2], missing: null })).toEqual([]);
  });
});

describe("Modal focus lifecycle", () => {
  // jsdom does not implement HTMLDialogElement.showModal/close (tracked
  // upstream; the impl module is a stub), so a minimal, scoped polyfill is
  // required to exercise the real Modal effect end to end. It mirrors only
  // the "open" reflection the component relies on.
  if (!HTMLDialogElement.prototype.showModal) {
    HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
      this.setAttribute("open", "");
    };
    HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
      this.removeAttribute("open");
    };
  }

  it("focuses the close control when the dialog body has no other focusable descendant", async () => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);
    try {
      /* eslint-disable react/no-children-prop -- Modal's props type requires children;
         createElement's typed overload only accepts it passed this way. */
      await act(async () => {
        root.render(createElement(
          Modal,
          {
            open: true,
            title: "Only a title",
            onClose: () => {},
            children: createElement("p", null, "Nothing focusable here."),
          },
        ));
      });
      /* eslint-enable react/no-children-prop */
      await act(async () => { await new Promise((resolve) => setTimeout(resolve, 50)); });
      const closeControl = host.querySelector("[data-modal-close]");
      expect(closeControl).not.toBeNull();
      expect(document.activeElement).toBe(closeControl);
    } finally {
      await act(async () => root.unmount());
      host.remove();
    }
  });
});

describe("Administrator invitations panel pure helpers", () => {
  const sampleDto: AdminInvitationDto = {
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
    inviterAccountId: "usr_11111111111111111111111111111111",
    claimedByAccountId: null,
    createdAt: "2026-08-30T10:00:00.000Z",
    expiresAt: "2026-09-02T10:00:00.000Z",
    acceptedAt: null,
    revokedAt: null,
    allowedActions: { replace: true, cancel: true },
  };

  it("builds the canonical invitations directory endpoint path", () => {
    expect(adminInvitationsPath()).toBe("/api/partner/admin/invitations?limit=25");
    expect(adminInvitationsPath({ status: "pending" })).toBe("/api/partner/admin/invitations?limit=25&status=pending");
    expect(adminInvitationsPath({ status: "all" })).toBe("/api/partner/admin/invitations?limit=25");
    expect(adminInvitationsPath({ cursor: "cursor_abc123" })).toBe("/api/partner/admin/invitations?limit=25&cursor=cursor_abc123");
    expect(adminInvitationsPath({ limit: 50, status: "expired" })).toBe("/api/partner/admin/invitations?limit=50&status=expired");
  });

  it("builds canonical detail, replace, and cancel paths", () => {
    const id = "inv_12345";
    expect(adminInvitationDetailPath(id)).toBe("/api/partner/admin/invitations/inv_12345");
    expect(adminInvitationReplacePath(id)).toBe("/api/partner/admin/invitations/inv_12345/replace");
    expect(adminInvitationCancelPath(id)).toBe("/api/partner/admin/invitations/inv_12345/cancel");
  });

  it("builds navigation hrefs for invitations with validated status", () => {
    expect(invitationsTabHref("/manage")).toBe("/manage?tab=invitations");
    expect(invitationsTabHref("/manage", { status: "pending" })).toBe("/manage?tab=invitations&status=pending");
    expect(invitationsTabHref("/manage", { status: "all" })).toBe("/manage?tab=invitations");
    expect(invitationsTabHref("/manage", { status: "invalid_status" })).toBe("/manage?tab=invitations");
    expect(invitationsTabHref("/manage", { status: "user@example.test" })).toBe("/manage?tab=invitations");
  });

  it("validates invitation status filter values and rejects invalid values", () => {
    expect(validatedInvitationStatus("pending")).toBe("pending");
    expect(validatedInvitationStatus("setting_up")).toBe("setting_up");
    expect(validatedInvitationStatus("accepted")).toBe("accepted");
    expect(validatedInvitationStatus("expired")).toBe("expired");
    expect(validatedInvitationStatus("revoked")).toBe("revoked");
    expect(validatedInvitationStatus("all")).toBeNull();
    expect(validatedInvitationStatus("")).toBeNull();
    expect(validatedInvitationStatus(null)).toBeNull();
    expect(validatedInvitationStatus("random_filter")).toBeNull();
  });

  it("determines whether an invitation response is stale against the latest request ID", () => {
    expect(isStaleInvitationResponse(1, 2)).toBe(true);
    expect(isStaleInvitationResponse(2, 3)).toBe(true);
    expect(isStaleInvitationResponse(3, 3)).toBe(false);
    expect(isStaleInvitationResponse(4, 3)).toBe(false);
  });

  it("merges paginated directory responses and dedupes items by id", () => {
    const page1: AdminInvitationDirectoryResponse = {
      invitations: [sampleDto],
      nextCursor: "cur_page_1",
      limit: 1,
    };
    const dto2: AdminInvitationDto = {
      ...sampleDto,
      id: "inv_22222222222222222222222222222222",
      recipientLabel: "Morgan Reed",
    };
    const page2: AdminInvitationDirectoryResponse = {
      invitations: [sampleDto, dto2],
      nextCursor: null,
      limit: 2,
    };
    const merged = mergeAdminInvitationPages(page1, page2);
    expect(merged.invitations).toHaveLength(2);
    expect(merged.invitations[0].id).toBe(sampleDto.id);
    expect(merged.invitations[1].id).toBe(dto2.id);
    expect(merged.nextCursor).toBeNull();
  });

  it("constructs and validates create invitation payload", () => {
    const input: AdminInvitationCreateInput = {
      role: "member",
      ageGroupId: "age_1",
      groupId: "group_1",
      unitId: "unit_1",
      recipientLabel: "Casey Vale",
      recipientTitle: "sister",
      email: "casey@example.test",
      reason: "Adding new choir member to North Circle",
      expiresInHours: 48,
    };
    const payload = adminInvitationCreatePayload(input);
    expect(payload.role).toBe("member");
    expect(payload.ageGroupId).toBe("age_1");
    expect(payload.groupId).toBe("group_1");
    expect(payload.unitId).toBe("unit_1");
    expect(payload.recipientLabel).toBe("Casey Vale");
    expect(payload.recipientTitle).toBe("sister");
    expect(payload.email).toBe("casey@example.test");
    expect(payload.reason).toBe("Adding new choir member to North Circle");
    expect(payload.expiresInHours).toBe(48);

    expect(() => adminInvitationCreatePayload({ ...input, reason: " " })).toThrow(
      "A reason between 2 and 500 characters is required.",
    );
    expect(() => adminInvitationCreatePayload({ ...input, reason: "a".repeat(501) })).toThrow(
      "A reason between 2 and 500 characters is required.",
    );
    expect(() => adminInvitationCreatePayload({ ...input, role: "unit_leader", unitId: null })).toThrow(
      "A unit leader invitation requires a unit.",
    );
  });

  it("produces a create invitation payload containing replacement appointment id from preset", () => {
    const preset: InvitationPreset = {
      role: "group_leader",
      ageGroupId: "age_1",
      groupId: "group_1",
      replacementForAppointmentId: "apt_22222222222222222222222222222222",
      currentLeaderName: "Jordan Bell",
    };
    const input = invitationPresetToCreateInput(preset, "Replacing current group leader", {
      recipientLabel: "Casey Vale",
      recipientTitle: "brother",
    });
    const payload = adminInvitationCreatePayload(input);
    expect(payload.role).toBe("group_leader");
    expect(payload.ageGroupId).toBe("age_1");
    expect(payload.groupId).toBe("group_1");
    expect(payload.replacementForAppointmentId).toBe("apt_22222222222222222222222222222222");
    expect(payload.recipientLabel).toBe("Casey Vale");
    expect(payload.recipientTitle).toBe("brother");
    expect(payload.reason).toBe("Replacing current group leader");
    expect(payload.grantGroupLeader).toBe(true);
  });

  it("constructs and validates replace invitation payload", () => {
    const payload = adminInvitationReplacePayload("pending", "Link was lost by member", {
      recipientTitle: "sister",
    });
    expect(payload.expectedStatus).toBe("pending");
    expect(payload.reason).toBe("Link was lost by member");
    expect(payload.recipientTitle).toBe("sister");

    expect(() => adminInvitationReplacePayload("pending", "x")).toThrow(
      "A reason between 2 and 500 characters is required.",
    );
  });

  it("constructs and validates cancel invitation payload", () => {
    const payload = adminInvitationCancelPayload("setting_up", "Member requested cancellation");
    expect(payload.expectedStatus).toBe("setting_up");
    expect(payload.reason).toBe("Member requested cancellation");

    expect(() => adminInvitationCancelPayload("setting_up", " ")).toThrow(
      "A reason between 2 and 500 characters is required.",
    );
  });

  it("maps DTO to view model and formats fields truthfully without leaking secrets", () => {
    const vm = mapAdminInvitationDto(sampleDto);
    expect(vm.id).toBe(sampleDto.id);
    expect(vm.status).toBe("pending");
    expect(vm.roleLabel).toBe("Member");
    expect(vm.displayRecipient).toBe("S. Casey Vale");
    expect(vm.placementLabel).toBe("Young Adults · North Circle · Unit A");
    expect(vm.recipientVerificationRequired).toBe(true);
    expect(vm.grants).toEqual(sampleDto.grants);
    expect(vm.grantedModules).toEqual([]);
    expect(vm.grantsSummary).toBe("No elevated grants");
    expect(vm.deliveryStatus).toBe("sent");
    expect(vm.deliverySummary).toBe("Delivered");
    expect(vm.allowedActions.replace).toBe(true);
    expect(vm.allowedActions.cancel).toBe(true);
    expect(vm).not.toHaveProperty("token");
    expect(vm).not.toHaveProperty("tokenHash");
  });

  it("maps elevated access grants and verification required on invitation view model", () => {
    const grantedDto: AdminInvitationDto = {
      ...sampleDto,
      grants: { appAdmin: true, groupLeader: true, unitLeader: false },
      recipientVerificationRequired: true,
    };
    const vm = mapAdminInvitationDto(grantedDto);
    expect(vm.recipientVerificationRequired).toBe(true);
    expect(vm.grants.appAdmin).toBe(true);
    expect(vm.grants.groupLeader).toBe(true);
    expect(vm.grantedModules).toEqual(["App administrator", "Group leader"]);
    expect(vm.grantsSummary).toBe("App administrator, Group leader");
  });

  it("formats delivery summary with error code when delivery fails", () => {
    const failedDto: AdminInvitationDto = {
      ...sampleDto,
      delivery: {
        status: "failed",
        errorCode: "INVALID_PHONE_NUMBER",
        attemptedAt: "2026-08-30T10:00:00.000Z",
        deliveredAt: null,
      },
    };
    const vm = mapAdminInvitationDto(failedDto);
    expect(vm.deliverySummary).toBe("Delivery failed (INVALID_PHONE_NUMBER)");
  });

  it("formats fallback display recipient when title and label are absent", () => {
    const anonymizedDto: AdminInvitationDto = {
      ...sampleDto,
      recipientLabel: null,
      recipientTitle: null,
      maskedEmail: "j••••e@example.test",
    };
    const vm = mapAdminInvitationDto(anonymizedDto);
    expect(vm.displayRecipient).toBe("j••••e@example.test");

    const noContactDto: AdminInvitationDto = {
      ...anonymizedDto,
      maskedEmail: null,
      maskedPhone: null,
    };
    const vm2 = mapAdminInvitationDto(noContactDto);
    expect(vm2.displayRecipient).toBe("Shareable invite link");
  });

  it("tracks saved-but-refresh-failed state truthfully during mutations", async () => {
    const fakeRequest = vi.fn().mockResolvedValue({ ok: true });
    const fakeRefreshSuccess = vi.fn().mockResolvedValue({ invitations: [] });
    const successResult = await mutateAdminInvitationAndRefresh({
      path: "/api/partner/admin/invitations",
      body: { reason: "test" },
      request: fakeRequest,
      refresh: fakeRefreshSuccess,
      fallbackMessage: "Failed",
    });
    expect(successResult.kind).toBe("refreshed");

    const fakeRefreshFail = vi.fn().mockRejectedValue(new Error("Network timeout"));
    const failResult = await mutateAdminInvitationAndRefresh({
      path: "/api/partner/admin/invitations",
      body: { reason: "test" },
      request: fakeRequest,
      refresh: fakeRefreshFail,
      fallbackMessage: "Failed",
    });
    expect(failResult.kind).toBe("saved_refresh_failed");
    if (failResult.kind === "saved_refresh_failed") {
      expect(failResult.message).toBe("Network timeout");
    }
  });
});

describe("Account Transfer Client Helpers", () => {
  const validSource = "usr_11111111111111111111111111111111";
  const validDest = "usr_22222222222222222222222222222222";
  const validTransfer = "tr_33333333333333333333333333333333";

  it("parses URL search params safely and rejects PII or malformed IDs", () => {
    const params = new URLSearchParams({
      source: validSource,
      destination: validDest,
      transfer: validTransfer,
    });
    const parsed = parseTransferSearchParams(params);
    expect(parsed.source).toBe(validSource);
    expect(parsed.destination).toBe(validDest);
    expect(parsed.transfer).toBe(validTransfer);

    // Drops emails, plain text, and injection attacks
    const maliciousParams = new URLSearchParams({
      source: "casey@example.test",
      destination: "DROP TABLE users;",
      transfer: "<script>alert(1)</script>",
    });
    const sanitized = parseTransferSearchParams(maliciousParams);
    expect(sanitized.source).toBeNull();
    expect(sanitized.destination).toBeNull();
    expect(sanitized.transfer).toBeNull();

    // Works with record objects
    const recordParsed = parseTransferSearchParams({
      source: validSource,
      destination: ["not_valid", validDest],
    });
    expect(recordParsed.source).toBe(validSource);
    expect(recordParsed.destination).toBeNull();
    expect(recordParsed.transfer).toBeNull();
  });

  it("maps blocker codes to plain language explanations without dashes", () => {
    const knownCodes = [
      "last_app_admin",
      "rooms_reservation",
      "actor_source_forbidden",
      "actor_destination_forbidden",
      "source_not_operational",
      "destination_not_operational",
      "destination_credential_required",
      "nonequivalent_membership_collision",
      "nonequivalent_placement_collision",
      "post_apply_drift",
      "row_drift",
      "reversal_role_prerequisite_missing",
      "accommodation_anchor_drift",
      "stale_transfer",
    ];

    for (const code of knownCodes) {
      const explanation = blockerExplanation(code);
      expect(explanation).toBeTruthy();
      expect(explanation.length).toBeGreaterThan(10);
      expect(explanation).not.toMatch(/[\u2013\u2014]/);
    }

    const fallback = blockerExplanation("custom_unrecognized_code");
    expect(fallback).toBe("Transfer condition blocked: custom unrecognized code.");
    expect(fallback).not.toMatch(/[\u2013\u2014]/);
  });

  it("maps transfer item actions and policies to user-friendly labels", () => {
    expect(mapTransferItemActionLabel("move")).toBe("Move");
    expect(mapTransferItemActionLabel("merge")).toBe("Merge");
    expect(mapTransferItemActionLabel("end")).toBe("End and recreate");
    expect(mapTransferItemActionLabel("reissue")).toBe("Reissue secret");
    expect(mapTransferItemActionLabel("manual_review")).toBe("Manual review");

    expect(mapTransferPolicyLabel("destination_wins")).toBe("Destination wins");
    expect(mapTransferPolicyLabel("fill_destination")).toBe("Fill empty destination");
    expect(mapTransferPolicyLabel("end_and_recreate")).toBe("End and recreate");
    expect(mapTransferPolicyLabel("preserve_source_history")).toBe("Preserve source history");
    expect(mapTransferPolicyLabel("canonical_parent_before_child")).toBe("Parent before child");
    expect(mapTransferPolicyLabel("source_frozen")).toBe("Source frozen");
    expect(mapTransferPolicyLabel("exact_digest_only")).toBe("Exact digest only");
  });

  it("maps preview DTO to view model with collision count and explanations", () => {
    const items: AccountTransferItemDto[] = [
      {
        ordinal: 1,
        itemKey: "auth_credential",
        resourceKind: "credential",
        resourceId: "c1",
        action: "move",
        collisionPolicy: "fill_destination",
        historyPolicy: "preserve_source_history",
        lockPolicy: "none",
        freezePolicy: "source_frozen",
        reversalPolicy: "exact_digest_only",
        beforeDigest: "aaa",
        afterDigest: "bbb",
      },
      {
        ordinal: 2,
        itemKey: "worship_duty_assignment",
        resourceKind: "worship_duty",
        resourceId: "w1",
        action: "merge",
        collisionPolicy: "destination_wins",
        historyPolicy: "preserve_source_history",
        lockPolicy: "none",
        freezePolicy: "source_frozen",
        reversalPolicy: "exact_digest_only",
        beforeDigest: "ccc",
        afterDigest: "ddd",
      },
    ];

    const dto: AccountTransferPreviewDto = {
      transferId: validTransfer,
      transferRevision: 1,
      state: "previewed",
      canApply: true,
      blockers: ["last_app_admin"],
      itemCount: 2,
      items,
      inventoryDigest: "inv_12345",
    };

    const vm = mapTransferPreviewViewModel(dto);
    expect(vm.transferId).toBe(validTransfer);
    expect(vm.transferRevision).toBe(1);
    expect(vm.state).toBe("previewed");
    expect(vm.canApply).toBe(true);
    expect(vm.collisionCount).toBe(1);
    expect(vm.blockersWithExplanation).toHaveLength(1);
    expect(vm.blockersWithExplanation[0].code).toBe("last_app_admin");
    expect(vm.blockersWithExplanation[0].explanation).toContain("fewer than two");
  });

  it("maps reversal preview DTO to view model", () => {
    const dto: AccountTransferReversalPreviewDto = {
      transferId: validTransfer,
      reversalRevision: 2,
      canReverse: false,
      blockers: ["post_apply_drift"],
      appliedPostDigest: "digest_999",
    };

    const vm = mapTransferReversalPreviewViewModel(dto);
    expect(vm.transferId).toBe(validTransfer);
    expect(vm.reversalRevision).toBe(2);
    expect(vm.canReverse).toBe(false);
    expect(vm.appliedPostDigest).toBe("digest_999");
    expect(vm.blockersWithExplanation[0].code).toBe("post_apply_drift");
  });

  it("validates and builds transfer preview payload", () => {
    const payload = transferPreviewPayload(
      validSource,
      validDest,
      "Duplicate member account cleanup",
    );
    expect(payload.sourceUserId).toBe(validSource);
    expect(payload.destinationUserId).toBe(validDest);
    expect(payload.reason).toBe("Duplicate member account cleanup");

    // Throws on same source and destination
    expect(() =>
      transferPreviewPayload(validSource, validSource, "Same account test"),
    ).toThrow("must be different");

    // Throws on invalid IDs
    expect(() =>
      transferPreviewPayload("not_an_id", validDest, "Valid reason"),
    ).toThrow("valid source account identifier is required");

    // Throws on empty reason or short reason
    expect(() =>
      transferPreviewPayload(validSource, validDest, "a"),
    ).toThrow("between 2 and 500 characters");
  });

  it("validates and builds apply and reversal payloads", () => {
    const applyPayload = transferApplyPayload(validTransfer, 3);
    expect(applyPayload.transferId).toBe(validTransfer);
    expect(applyPayload.transferRevision).toBe(3);

    expect(() => transferApplyPayload("invalid_id", 1)).toThrow("valid transfer identifier");
    expect(() => transferApplyPayload(validTransfer, 0)).toThrow("positive expected revision");
    // Transfer ids always match tr_ plus 32 hex; an account-shaped id is no longer accepted here.
    expect(() => transferApplyPayload(validSource, 1)).toThrow("valid transfer identifier");

    const reversalPreviewPayload = transferReversalPreviewPayload(validTransfer, "Undo transfer");
    expect(reversalPreviewPayload.transferId).toBe(validTransfer);
    expect(reversalPreviewPayload.reason).toBe("Undo transfer");
    // Reversal preview is read-only and non-idempotent by server contract
    // (previewAccountTransferReversal and its route never read Idempotency-Key),
    // so its payload carries only transferId and reason, nothing key-related.
    expect(Object.keys(reversalPreviewPayload).sort()).toEqual(["reason", "transferId"]);

    const reversalApplyPayload = transferReversalApplyPayload(
      validTransfer,
      3,
      4,
      "Confirmed undo transfer",
    );
    expect(reversalApplyPayload.transferId).toBe(validTransfer);
    expect(reversalApplyPayload.transferRevision).toBe(3);
    expect(reversalApplyPayload.reversalRevision).toBe(4);
    expect(reversalApplyPayload.reason).toBe("Confirmed undo transfer");
  });

  it("flags a lower request id as stale against the latest one for its own category", () => {
    expect(isStaleTransferResponse(1, 2)).toBe(true);
    expect(isStaleTransferResponse(0, 3)).toBe(true);
    expect(isStaleTransferResponse(2, 2)).toBe(false);
    expect(isStaleTransferResponse(3, 2)).toBe(false);
  });

  it("derives a stable idempotency key per attempt, and a new revision yields a new key", () => {
    // Two retries of the same attempt (same operation, target, and revision) produce the same key.
    const firstAttempt = generateIdempotencyKey("apply", validTransfer, 3);
    const retryOfFirstAttempt = generateIdempotencyKey("apply", validTransfer, 3);
    expect(retryOfFirstAttempt).toBe(firstAttempt);

    // A new preview (a new revision) produces a different key.
    const newPreviewAttempt = generateIdempotencyKey("apply", validTransfer, 4);
    expect(newPreviewAttempt).not.toBe(firstAttempt);

    // Different operations or targets never collide either.
    expect(generateIdempotencyKey("reverse", validTransfer, 3)).not.toBe(firstAttempt);
    expect(generateIdempotencyKey("apply", "tr_44444444444444444444444444444444", 3)).not.toBe(firstAttempt);

    // No timestamp component: the key contains no current-time value.
    expect(firstAttempt).toBe(`apply-${validTransfer}-3`);
  });

  it("folds the trimmed reason into the preview idempotency key, so an edited reason is a new attempt", () => {
    const pairTarget = `${validSource}:${validDest}`;
    const reasonA = "Consolidating duplicate member account";
    const reasonB = "Consolidating after a different duplicate report";

    // Same pair, same reason, retried: the key is stable.
    const firstPreview = generateIdempotencyKey("preview", pairTarget, stableStringHash(reasonA));
    const retryOfFirstPreview = generateIdempotencyKey("preview", pairTarget, stableStringHash(reasonA));
    expect(retryOfFirstPreview).toBe(firstPreview);

    // Same pair, edited reason: a different key, matching the server's fingerprint
    // (source, destination, and reason), so the server sees a new attempt rather
    // than an idempotency_conflict against the first attempt's fingerprint.
    const editedReasonPreview = generateIdempotencyKey("preview", pairTarget, stableStringHash(reasonB));
    expect(editedReasonPreview).not.toBe(firstPreview);

    // The hash itself is stable and deterministic.
    expect(stableStringHash(reasonA)).toBe(stableStringHash(reasonA));
    expect(stableStringHash(reasonA)).not.toBe(stableStringHash(reasonB));
  });

  it("tracks saved-but-refresh-failed state truthfully during transfer mutations", async () => {
    const fakeAction = vi.fn().mockResolvedValue({ transferId: validTransfer, state: "applied" });
    const fakeRefresh = vi.fn().mockResolvedValue({ ok: true });

    const success = await mutateTransferAndRefresh({
      action: fakeAction,
      refresh: fakeRefresh,
    });
    expect(success.kind).toBe("refreshed");

    const fakeRefreshFail = vi.fn().mockRejectedValue(new Error("Network disconnect"));
    const fail = await mutateTransferAndRefresh({
      action: fakeAction,
      refresh: fakeRefreshFail,
    });
    expect(fail.kind).toBe("saved_refresh_failed");
    if (fail.kind === "saved_refresh_failed") {
      expect(fail.message).toBe("Network disconnect");
    }
  });

  describe("support mode helpers and client calls", () => {
    it("maps start errors to clear messages without em dashes or en dashes", () => {
      expect(mapSupportStartError(new PartnerHttpError("Not found", "not_found", 404))).toBe(
        "Support mode is unavailable. The feature flag is turned off or this account was not found.",
      );
      expect(mapSupportStartError(new PartnerHttpError("Forbidden", "forbidden", 403))).toBe(
        "You do not have permission to open support mode for this account.",
      );
      expect(mapSupportStartError(new PartnerHttpError("Conflict", "support_session_already_active", 409))).toBe(
        "End the open support session before starting another.",
      );
      expect(mapSupportStartError(new PartnerHttpError("Rate limited", "support_session_rate_limit", 429))).toBe(
        "Support mode creation limit reached (maximum 5 sessions per 24 hours). Try again later.",
      );
      expect(mapSupportStartError(new PartnerHttpError("Reason is required", "bad_request", 400))).toBe(
        "Reason is required",
      );
    });

    it("calculates support time remaining strictly from server ISO timestamp", () => {
      const nowMs = 1700000000000;
      const futureIso = new Date(nowMs + 90000).toISOString(); // 90 seconds
      const remaining = calculateSupportTimeRemaining(futureIso, nowMs);
      expect(remaining.isExpired).toBe(false);
      expect(remaining.label).toBe("2 minutes remaining");

      const pastIso = new Date(nowMs - 5000).toISOString();
      const expired = calculateSupportTimeRemaining(pastIso, nowMs);
      expect(expired.isExpired).toBe(true);
      expect(expired.label).toBe("Session expired");
    });

    it("maps support activity DTO correctly", () => {
      const entry = mapSupportMemberActivityItem({
        id: "act_1",
        actorDisplayName: "Elder Admin",
        reasonCategory: "account_access",
        reason: "Login help",
        startedAt: "2026-09-02T10:00:00.000Z",
        expiresAt: "2026-09-02T10:15:00.000Z",
        endedAt: "2026-09-02T10:15:00.000Z",
        endedReason: "completed",
      });
      expect(entry.administratorDisplayName).toBe("Elder Admin");
      expect(entry.reason).toBe("Login help");
      expect(entry.status).toBe("ended");
      expect(entry.startedAt.iso).toBe("2026-09-02T10:00:00.000Z");
    });

    it("invokes start, exit, context, activity, and module access endpoints correctly", async () => {
      const fakeRequest = vi.fn().mockImplementation((path: string) => {
        if (path === "/api/partner/admin/support-sessions/start") {
          return Promise.resolve({
            session: {
              id: "sup_1",
              actorUserId: "admin_1",
              subjectUserId: "sub_1",
              reason: "Help",
              reasonCategory: "account_access",
              startedAt: "2026-09-02T10:00:00.000Z",
              expiresAt: "2026-09-02T10:15:00.000Z",
            },
            subject: { accountId: "sub_1", displayName: "Jordan Member" },
          });
        }
        if (path === "/api/partner/admin/support-sessions/exit") {
          return Promise.resolve();
        }
        if (path === "/api/partner/admin/support-sessions/context") {
          return Promise.resolve({
            session: { id: "sup_1", expiresAt: "2026-09-02T10:15:00.000Z" },
            subject: { accountId: "sub_1", displayName: "Jordan Member" },
          });
        }
        if (path === "/api/partner/admin/support-sessions/activity") {
          return Promise.resolve({ activity: [] });
        }
        if (path === "/api/partner/admin/support-sessions/module-access") {
          return Promise.resolve({ modules: [] });
        }
        return Promise.reject(new Error(`Unexpected path: ${path}`));
      });

      const started = await startSupportModeSession({
        accountId: "sub_1",
        expectedTargetRevision: 1,
        category: "account_access",
        reason: "Assisting member",
        request: fakeRequest as never,
      });
      expect(started.session.id).toBe("sup_1");

      await exitSupportModeSession(fakeRequest as never);
      expect(fakeRequest).toHaveBeenCalledWith(
        "/api/partner/admin/support-sessions/exit",
        { method: "POST" },
        expect.any(Object),
      );

      const context = await fetchSupportSessionContext(fakeRequest as never);
      expect(context?.session.id).toBe("sup_1");

      const activity = await fetchSupportMemberActivity(fakeRequest as never);
      expect(activity).toEqual([]);

      const modules = await fetchSupportModuleAccess(fakeRequest as never);
      expect(modules).toEqual([]);
    });
  });

  describe("operations and rooms client helpers", () => {
    it("guards against stale operations responses using request IDs", () => {
      expect(isStaleOperationsResponse(1, 2)).toBe(true);
      expect(isStaleOperationsResponse(2, 2)).toBe(false);
      expect(isStaleOperationsResponse(3, 2)).toBe(false);
    });

    it("fetches system status DTO through fetchAdminSystemStatus", async () => {
      const mockStatus = {
        source: "LV Zion App server",
        lastUpdated: "Not configured",
        freshness: "unknown" as const,
        syncFreshness: "unknown" as const,
        mappingFreshness: "not-configured" as const,
        correctionFreshness: "not-configured" as const,
        unresolvedMappings: "not measured" as const,
        fieldCorrections: "not measured" as const,
      };
      const mockRequest = vi.fn().mockResolvedValue(mockStatus);

      const result = await fetchAdminSystemStatus(mockRequest as unknown as typeof partnerFetch);
      expect(mockRequest).toHaveBeenCalledWith(
        "/api/partner/admin/system-status",
        { method: "GET" },
        expect.objectContaining({ fallbackMessage: "System status could not be loaded." }),
      );
      expect(result).toEqual(mockStatus);
    });

    it("fetches apps DTO through fetchAdminApps", async () => {
      const mockApps = [
        {
          id: "account-access" as const,
          name: "Account access",
          status: "current" as const,
        },
      ];
      const mockRequest = vi.fn().mockResolvedValue(mockApps);

      const result = await fetchAdminApps(mockRequest as unknown as typeof partnerFetch);
      expect(mockRequest).toHaveBeenCalledWith(
        "/api/partner/admin/apps",
        { method: "GET" },
        expect.objectContaining({ fallbackMessage: "Member apps could not be loaded." }),
      );
      expect(result).toEqual(mockApps);
    });

    it("fetches coordinators through fetchRoomsCoordinators", async () => {
      const mockData = {
        coordinators: [
          {
            id: "coord_1",
            userId: "usr_1",
            displayName: "Harper Quinn",
            startedAt: "2026-08-01T00:00:00Z",
            endedAt: null,
          },
        ],
      };
      const mockRequest = vi.fn().mockResolvedValue(mockData);

      const result = await fetchRoomsCoordinators(mockRequest as unknown as typeof partnerFetch);
      expect(mockRequest).toHaveBeenCalledWith(
        "/api/rooms/coordinators",
        { method: "GET" },
        expect.objectContaining({ fallbackMessage: "Room Coordinator details could not be loaded." }),
      );
      expect(result.coordinators).toHaveLength(1);
    });

    it("fetches day summary through fetchRoomsManagementSnapshot", async () => {
      const mockSnapshot = {
        date: "2026-08-31",
        units: [],
        reservations: [],
      };
      const mockRequest = vi.fn().mockResolvedValue(mockSnapshot);

      const result = await fetchRoomsManagementSnapshot("2026-08-31", mockRequest as unknown as typeof partnerFetch);
      expect(mockRequest).toHaveBeenCalledWith(
        "/api/rooms/manage?date=2026-08-31",
        { method: "GET" },
        expect.objectContaining({ fallbackMessage: "Study Rooms day summary could not be loaded." }),
      );
      expect(result.date).toBe("2026-08-31");
    });
  });
});
