"use client";

import { LoaderCircle, Mail, ShieldCheck, UserCog } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { partnerFetch } from "@/lib/partner/client-http";
import { buttonPrimary, buttonSecondary, Feedback, fieldClass, Modal } from "./ui";
import type {
  AdminAccountDirectoryResponse,
  AdminAccountModuleDecision,
  AdminAccountModuleSource,
  AdminAccountRecord,
  AdminRecoveryQueueResult,
} from "./types";

type ModuleName = "worship" | "rooms";
type AccessMember = AdminAccountRecord;
type AccessResponse = AdminAccountDirectoryResponse;

type EffectiveAccess = {
  status: "granted" | "denied" | "unavailable";
  source: AdminAccountModuleSource;
  explanation: string | null;
  suppressedSources: readonly AdminAccountModuleSource[];
  decision: AdminAccountModuleDecision | null;
};

export function adminAccountDirectoryPath(cursor?: string | null): string {
  const params = new URLSearchParams({ limit: "50" });
  if (cursor) params.set("cursor", cursor);
  return `/api/partner/admin/accounts?${params.toString()}`;
}

export function adminAccountSearchPayload(query: string, cursor?: string | null): Record<string, string | number> | null {
  const value = query.trim();
  if (!value) return null;
  return {
    ...(value.includes("@") ? { email: value } : { displayName: value }),
    ...(cursor ? { cursor } : {}),
    limit: 50,
  };
}

export function mergeAdminAccountPages(...pages: readonly AccessResponse[]): AccessResponse {
  const accounts = new Map<string, AccessMember>();
  let latest: AccessResponse = pages[0] ?? { accounts: [], nextCursor: null, limit: 50 };
  for (const page of pages) {
    latest = page;
    for (const account of page.accounts) accounts.set(account.id, account);
  }
  return { ...latest, accounts: Array.from(accounts.values()) };
}

export function accessTabHref(basePath: string): string {
  return `${basePath}?tab=access`;
}

export function isRecoveryEligible(member: AccessMember): boolean {
  return member.allowedActions.issueRecovery === true
    && member.verificationState === "verified"
    && member.effectiveState === "operational"
    && Boolean(member.emailMasked);
}

export function recoveryTargetForAccount(accounts: readonly AccessMember[], accountId: string | null | undefined): AccessMember | null {
  if (!accountId) return null;
  const account = accounts.find((member) => member.id === accountId);
  return account && isRecoveryEligible(account) ? account : null;
}

export type AccessRequest = <T>(
  path: string,
  init?: RequestInit,
  options?: { fallbackMessage?: string },
) => Promise<T>;

export async function saveAdminModuleAccessAndRefresh({
  accountId,
  module,
  enabled,
  reason,
  expectedAccessRevision,
  request,
  refresh,
  idempotencyKey,
}: {
  accountId: string;
  module: ModuleName;
  enabled: boolean;
  reason: string;
  expectedAccessRevision: number;
  request: AccessRequest;
  refresh: () => Promise<AccessMember>;
  idempotencyKey?: string;
}) {
  const result = await request<AdminAccountRecord>(`/api/partner/admin/accounts/${encodeURIComponent(accountId)}/modules/${encodeURIComponent(module)}`, {
    method: "PATCH",
    ...(idempotencyKey ? { headers: { "Idempotency-Key": idempotencyKey } } : {}),
    body: JSON.stringify({ enabled, reason, expectedAccessRevision }),
  }, { fallbackMessage: "The account access change could not be saved." });
  try {
    return {
      kind: "refreshed" as const,
      result,
      data: await refresh(),
    };
  } catch (reasonValue) {
    return {
      kind: "saved_refresh_failed" as const,
      result,
      message: reasonValue instanceof Error
        ? reasonValue.message
        : "The saved access decision could not be refreshed.",
    };
  }
}

export async function issueAdminRecoveryAndRefresh({
  accountId,
  expectedAccountRevision,
  reason,
  request,
  refresh,
  idempotencyKey,
}: {
  accountId: string;
  expectedAccountRevision: number;
  reason: string;
  request: AccessRequest;
  refresh: () => Promise<AccessMember>;
  idempotencyKey?: string;
}) {
  const result = await request<AdminRecoveryQueueResult>(`/api/partner/admin/accounts/${encodeURIComponent(accountId)}/recovery`, {
    method: "POST",
    ...(idempotencyKey ? { headers: { "Idempotency-Key": idempotencyKey } } : {}),
    body: JSON.stringify({ expectedAccountRevision, reason }),
  }, { fallbackMessage: "The recovery link could not be issued." });
  try {
    return {
      kind: "refreshed" as const,
      result,
      data: await refresh(),
    };
  } catch (reasonValue) {
    return {
      kind: "saved_refresh_failed" as const,
      result,
      message: reasonValue instanceof Error
        ? reasonValue.message
        : "The issued recovery link could not be confirmed.",
    };
  }
}

const MODULES: Array<{ id: ModuleName; label: string; description: string }> = [
  { id: "worship", label: "Worship Duty", description: "Duties, swaps, and reminders" },
  { id: "rooms", label: "Study Rooms", description: "Read-only room schedule" },
];

const PREVIEW_ACCESS_DATA: AccessResponse = {
  accounts: [
    {
      id: "usr_11111111111111111111111111111111",
      displayName: "Morgan Reed",
      memberTitle: null,
      verificationState: "verified",
      effectiveState: "operational",
      lifecycleState: "operational",
      emailMasked: "m••••n@example.test",
      accountRevision: 1,
      lifecycleVersion: 1,
      authGeneration: 1,
      placement: null,
      roles: [{ id: "preview-admin-role", role: "app_admin", scope: { ageGroupId: null, groupId: null, unitId: null }, startedAt: "2026-08-01T09:00:00.000Z" }],
      worship: [],
      activeSessionCount: 1,
      pendingReview: null,
      allowedActions: { suspend: true, beginDeletionReview: true, approveDeletionReview: false, cancelDeletionReview: false, reactivate: false, editProfile: true, manageModules: true, issueRecovery: true },
      modules: {
        worship: { key: "worship", granted: true, effectiveAccess: true, effective: true, canActivate: true, status: "active", route: "/worship", source: "administrator", sources: ["administrator"], suppressedSources: [], denial: null, catalog: "active" },
        rooms: { key: "rooms", granted: true, effectiveAccess: true, effective: true, canActivate: true, status: "active", route: "/rooms", source: "direct_grant", sources: ["direct_grant"], suppressedSources: [], denial: null, catalog: "active" },
      },
    },
    {
      id: "preview-member-1",
      displayName: "Casey Vale",
      memberTitle: null,
      verificationState: "verified",
      effectiveState: "operational",
      lifecycleState: "operational",
      emailMasked: "c••••y@example.test",
      accountRevision: 1,
      lifecycleVersion: 1,
      authGeneration: 1,
      placement: { id: "preview-placement-1", ageGroupId: "preview-age", groupId: "preview-group-1", unitId: "preview-unit-a", ageGroupName: "Young adults", groupName: "Group 1", unitName: "Unit A", startedAt: "2026-08-01T09:00:00.000Z" },
      roles: [{ id: "preview-member-1-role", role: "member", scope: { ageGroupId: "preview-age", groupId: "preview-group-1", unitId: "preview-unit-a" }, startedAt: "2026-08-01T09:00:00.000Z" }],
      worship: [],
      activeSessionCount: 0,
      pendingReview: null,
      allowedActions: { suspend: false, beginDeletionReview: false, approveDeletionReview: false, cancelDeletionReview: false, reactivate: false, editProfile: true, manageModules: true, issueRecovery: true },
      modules: {
        worship: { key: "worship", granted: true, effectiveAccess: true, effective: true, canActivate: true, status: "active", route: "/worship", source: "direct_grant", sources: ["direct_grant"], suppressedSources: [], denial: null, catalog: "active" },
        rooms: { key: "rooms", granted: false, effectiveAccess: false, effective: false, canActivate: true, status: "active", route: "/rooms", source: "none", sources: ["none"], suppressedSources: [], denial: null, catalog: "active" },
      },
    },
    {
      id: "preview-member-2",
      displayName: "Taylor Park",
      memberTitle: null,
      verificationState: "pending",
      effectiveState: "pending_verification",
      lifecycleState: "operational",
      emailMasked: null,
      accountRevision: 1,
      lifecycleVersion: 1,
      authGeneration: 1,
      placement: { id: "preview-placement-2", ageGroupId: "preview-age", groupId: "preview-group-2", unitId: "preview-unit-b", ageGroupName: "Young adults", groupName: "Group 2", unitName: "Unit B", startedAt: "2026-08-01T09:00:00.000Z" },
      roles: [{ id: "preview-member-2-role", role: "member", scope: { ageGroupId: "preview-age", groupId: "preview-group-2", unitId: "preview-unit-b" }, startedAt: "2026-08-01T09:00:00.000Z" }],
      worship: [],
      activeSessionCount: 0,
      pendingReview: null,
      allowedActions: { suspend: false, beginDeletionReview: false, approveDeletionReview: false, cancelDeletionReview: false, reactivate: false, editProfile: true, manageModules: false, issueRecovery: false },
      modules: {
        worship: { key: "worship", granted: false, effectiveAccess: false, effective: false, canActivate: true, status: "active", route: "/worship", source: "administrator", sources: ["administrator"], suppressedSources: ["administrator"], denial: "Verify the account email before module access can be effective.", catalog: "active" },
        rooms: { key: "rooms", granted: false, effectiveAccess: false, effective: false, canActivate: true, status: "active", route: "/rooms", source: "none", sources: ["none"], suppressedSources: [], denial: "Verify the account email before module access can be effective.", catalog: "active" },
      },
    },
  ],
  nextCursor: null,
  limit: 50,
};

function roleLabel(member: AccessMember): string {
  const role = member.roles.find((entry) => entry.role === "app_admin")?.role ?? member.roles[0]?.role;
  if (!role) return "Account only";
  return role.replaceAll("_", " ").replace(/\b\w/g, (letter) => letter.toUpperCase());
}

function placementLabel(member: AccessMember): string {
  if (!member.placement) return "No roster placement";
  return [member.placement.ageGroupName, member.placement.groupName, member.placement.unitName]
    .filter((value): value is string => Boolean(value))
    .join(" · ") || "Roster placement";
}

function sourceLabel(source: AdminAccountModuleSource): string {
  switch (source) {
    case "administrator": return "Administrator-derived access";
    case "direct_grant": return "Direct grant";
    case "worship_department_membership": return "Worship department access";
    case "explicit_denial": return "Explicit denial";
    case "module_unavailable": return "Module unavailable";
    default: return "No access source";
  }
}

export function accessExplanation(member: AccessMember, module: ModuleName): EffectiveAccess {
  const decision = member.modules[module];
  if (!decision) return {
    status: "unavailable",
    source: "module_unavailable",
    explanation: "The account response did not include this module.",
    suppressedSources: [],
    decision: null,
  };
  if (decision.source === "explicit_denial") return {
    status: "denied",
    source: decision.source,
    explanation: decision.denial ?? decision.denialExplanation ?? "Access is explicitly denied by an administrator.",
    suppressedSources: decision.suppressedSources,
    decision,
  };
  if (decision.effective === true) return {
    status: "granted",
    source: decision.source,
    explanation: decision.denial ?? decision.denialExplanation ?? null,
    suppressedSources: decision.suppressedSources,
    decision,
  };
  return {
    status: "unavailable",
    source: decision.source,
    explanation: decision.denial ?? decision.denialExplanation ?? "The account does not currently have effective access.",
    suppressedSources: decision.suppressedSources,
    decision,
  };
}

const ACCESS_SOURCES: AdminAccountModuleSource[] = ["administrator", "direct_grant", "worship_department_membership"];

export function previewAdminModuleMutation(member: AccessMember, module: ModuleName, enabled: boolean): AccessMember {
  const current = member.modules[module];
  if (!current || !current.canActivate) return member;
  const heldSources = ACCESS_SOURCES.filter((source) => current.sources.includes(source) || current.suppressedSources.includes(source));
  const nextDecision: AdminAccountModuleDecision = enabled
    ? {
      ...current,
      granted: true,
      effectiveAccess: true,
      effective: true,
      source: heldSources[0] ?? "direct_grant",
      sources: Array.from(new Set<AdminAccountModuleSource>([...heldSources, "direct_grant"])),
      suppressedSources: [],
      denial: null,
      denialExplanation: null,
    }
    : {
      ...current,
      granted: false,
      effectiveAccess: false,
      effective: false,
      source: "explicit_denial" as const,
      sources: ["explicit_denial"] as const,
      suppressedSources: heldSources,
      denial: "Access is explicitly denied by an administrator.",
      denialExplanation: "Explicit module denial suppresses every other access source.",
    };
  return {
    ...member,
    accountRevision: member.accountRevision + 1,
    modules: { ...member.modules, [module]: nextDecision },
  };
}

export function MembersAccessPanel({ basePath = "/manage", preview = false }: { basePath?: string; preview?: boolean }) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const requestedAccountId = searchParams.get("account");
  const requestedResolution = useRef<string | null>(null);
  const suppressedRequestedAccountId = useRef<string | null>(null);
  const [data, setData] = useState<AccessResponse | null>(() => preview ? PREVIEW_ACCESS_DATA : null);
  const [loading, setLoading] = useState(!preview);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [grantTarget, setGrantTarget] = useState<{ member: AccessMember; module: ModuleName; enabled: boolean } | null>(null);
  const [grantReason, setGrantReason] = useState("");
  const [grantBusy, setGrantBusy] = useState(false);
  const [refreshFailure, setRefreshFailure] = useState<{ accountId: string; message: string } | null>(null);
  const [refreshBusy, setRefreshBusy] = useState(false);
  const [selectedAccountId, setSelectedAccountId] = useState("");
  const [requestedAccount, setRequestedAccount] = useState<AccessMember | null>(null);
  const [requestedRejectedId, setRequestedRejectedId] = useState<string | null>(null);
  const [recoveryReason, setRecoveryReason] = useState("");
  const [recoveryBusy, setRecoveryBusy] = useState(false);
  const [searchTerm, setSearchTerm] = useState("");
  const [activeSearchTerm, setActiveSearchTerm] = useState("");
  const [searchMode, setSearchMode] = useState(false);
  const [directoryBusy, setDirectoryBusy] = useState(false);

  const fetchAccess = useCallback(async (cursor?: string | null): Promise<AccessResponse> => {
    return partnerFetch<AccessResponse>(adminAccountDirectoryPath(cursor), {}, {
      fallbackMessage: "Members and access could not be loaded.",
    });
  }, []);

  const fetchSearch = useCallback(async (query: string, cursor?: string | null): Promise<AccessResponse> => {
    const payload = adminAccountSearchPayload(query, cursor);
    if (!payload) return fetchAccess();
    return partnerFetch<AccessResponse>("/api/partner/admin/accounts/search", {
      method: "POST",
      body: JSON.stringify(payload),
    }, {
      fallbackMessage: "The account search could not be completed.",
    });
  }, [fetchAccess]);

  const fetchAccountDetail = useCallback(async (accountId: string): Promise<AccessMember> => {
    return partnerFetch<AccessMember>(`/api/partner/admin/accounts/${encodeURIComponent(accountId)}`, {}, {
      fallbackMessage: "The requested account could not be loaded.",
    });
  }, []);

  const clearRequestedAccount = useCallback(() => {
    setSelectedAccountId("");
    setRequestedAccount(null);
    setRequestedRejectedId(null);
    requestedResolution.current = null;
    if (requestedAccountId) {
      suppressedRequestedAccountId.current = requestedAccountId;
      router.replace(accessTabHref(basePath));
    }
  }, [basePath, requestedAccountId, router]);

  const preserveRefreshedAccount = useCallback((refreshed: AccessMember) => {
    setData((current) => current
      ? { ...current, accounts: current.accounts.map((member) => member.id === refreshed.id ? refreshed : member) }
      : { accounts: [refreshed], nextCursor: null, limit: 50 });
    setRequestedAccount(refreshed);
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    setSearchMode(false);
    setActiveSearchTerm("");
    setSearchTerm("");
    try {
      setData(await fetchAccess());
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Members and access could not be loaded.");
    } finally {
      setLoading(false);
    }
  }, [fetchAccess]);

  const retryRefresh = useCallback(async () => {
    const accountId = refreshFailure?.accountId;
    if (!accountId) return;
    setRefreshBusy(true);
    setError("");
    try {
      const refreshed = await fetchAccountDetail(accountId);
      preserveRefreshedAccount(refreshed);
      setRefreshFailure(null);
      setNotice("The selected account was refreshed from the server.");
    } catch (reason) {
      setRefreshFailure({ accountId, message: reason instanceof Error ? reason.message : "The selected account could not be refreshed." });
      setNotice("The change was saved, but the latest server-derived access decision is still unavailable.");
      setError(reason instanceof Error ? reason.message : "The saved account decision could not be refreshed.");
    } finally {
      setRefreshBusy(false);
    }
  }, [fetchAccountDetail, preserveRefreshedAccount, refreshFailure]);

  async function searchAccounts(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const query = searchTerm.trim();
    setError("");
    setNotice("");
    if (!query) {
      clearRequestedAccount();
      if (preview) {
        setData(PREVIEW_ACCESS_DATA);
        setActiveSearchTerm("");
        setSearchMode(false);
        return;
      }
      await load();
      return;
    }
    if (preview) {
      clearRequestedAccount();
      const lowered = query.toLocaleLowerCase();
      setData((current) => current ? {
        ...current,
        accounts: current.accounts.filter((member) => member.displayName.toLocaleLowerCase().includes(lowered) || member.emailMasked?.toLocaleLowerCase().includes(lowered)),
        nextCursor: null,
      } : current);
      setActiveSearchTerm(query);
      setSearchMode(true);
      return;
    }
    setDirectoryBusy(true);
    clearRequestedAccount();
    try {
      setData(await fetchSearch(query));
      setActiveSearchTerm(query);
      setSearchMode(true);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "The account search could not be completed.");
    } finally {
      setDirectoryBusy(false);
    }
  }

  async function loadMoreAccounts() {
    const cursor = data?.nextCursor;
    if (!cursor || directoryBusy) return;
    if (preview) return;
    setDirectoryBusy(true);
    setError("");
    try {
      const nextPage = searchMode ? await fetchSearch(activeSearchTerm, cursor) : await fetchAccess(cursor);
      setData((current) => current ? mergeAdminAccountPages(current, nextPage) : nextPage);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "More accounts could not be loaded.");
    } finally {
      setDirectoryBusy(false);
    }
  }

  function resetSearch() {
    clearRequestedAccount();
    setSearchTerm("");
    setActiveSearchTerm("");
    setSearchMode(false);
    if (preview) {
      setData(PREVIEW_ACCESS_DATA);
      return;
    }
    void load();
  }

  useEffect(() => {
    if (preview) return;
    const timer = window.setTimeout(() => void load(), 0);
    return () => window.clearTimeout(timer);
  }, [load, preview]);

  useEffect(() => {
    if (!requestedAccountId) {
      requestedResolution.current = null;
      suppressedRequestedAccountId.current = null;
      return;
    }
    if (suppressedRequestedAccountId.current === requestedAccountId) {
      return;
    }
    const fromDirectory = data?.accounts.find((member) => member.id === requestedAccountId);
    if (fromDirectory && !isRecoveryEligible(fromDirectory)) {
      if (requestedResolution.current === requestedAccountId && requestedRejectedId === requestedAccountId) return;
      requestedResolution.current = requestedAccountId;
      const timer = window.setTimeout(() => {
        setRequestedAccount(null);
        setRequestedRejectedId(requestedAccountId);
        setError("This account is not eligible for recovery in its current server state.");
        router.replace(accessTabHref(basePath));
      }, 0);
      return () => window.clearTimeout(timer);
    }
    if (requestedResolution.current === requestedAccountId) return;
    if (!data || loading) return;
    requestedResolution.current = requestedAccountId;
    if (fromDirectory) {
      return;
    }
    if (preview) {
      const timer = window.setTimeout(() => {
        setRequestedAccount(null);
        setRequestedRejectedId(requestedAccountId);
        setError("This preview account is not available in the recovery directory.");
        router.replace(accessTabHref(basePath));
      }, 0);
      return () => window.clearTimeout(timer);
    }
    let active = true;
    const timer = window.setTimeout(() => {
      if (!active) return;
      void fetchAccountDetail(requestedAccountId).then((account) => {
        if (!active) return;
        if (!isRecoveryEligible(account)) {
          setRequestedAccount(account);
          setRequestedRejectedId(requestedAccountId);
          setError("This account is not eligible for recovery in its current server state.");
          router.replace(accessTabHref(basePath));
          return;
        }
        setRequestedRejectedId(null);
        setRequestedAccount(account);
      }).catch(() => {
        if (!active) return;
        setRequestedAccount(null);
        setRequestedRejectedId(requestedAccountId);
        setError("This account is not available in your authorized scope.");
        router.replace(accessTabHref(basePath));
      });
    }, 0);
    return () => { active = false; window.clearTimeout(timer); };
  }, [basePath, data, fetchAccountDetail, loading, preview, requestedAccountId, requestedRejectedId, router]);

  const recoveryTargets = useMemo(() => {
    const targets = (data?.accounts ?? []).filter(isRecoveryEligible);
    const directoryRequestedAccount = requestedAccountId
      ? data?.accounts.find((member) => member.id === requestedAccountId)
      : null;
    const resolvedRequestedAccount = directoryRequestedAccount
      ? isRecoveryEligible(directoryRequestedAccount) ? directoryRequestedAccount : null
      : requestedRejectedId !== requestedAccountId && requestedAccount?.id === requestedAccountId && isRecoveryEligible(requestedAccount)
        ? requestedAccount
        : null;
    if (resolvedRequestedAccount && !targets.some((member) => member.id === resolvedRequestedAccount.id)) {
      targets.push(resolvedRequestedAccount);
    }
    return targets;
  }, [data, requestedAccount, requestedAccountId, requestedRejectedId]);
  const requestedRecoveryTarget = recoveryTargetForAccount(recoveryTargets, requestedAccountId);
  const activeSelectedAccountId = requestedAccountId
    ? requestedRecoveryTarget?.id ?? ""
    : recoveryTargets.some((member) => member.id === selectedAccountId)
      ? selectedAccountId
      : "";
  const selectedAccount = recoveryTargets.find((member) => member.id === activeSelectedAccountId);

  function openGrantDialog(member: AccessMember, module: ModuleName) {
    const access = accessExplanation(member, module);
    const enabled = access.status !== "granted";
    if (!member.allowedActions.manageModules || !access.decision?.canActivate) {
      setNotice("");
      setError("Module access changes are not available for this account state.");
      return;
    }
    if (enabled && member.verificationState !== "verified") {
      setNotice("");
      setError("Verify this account's email before granting module access.");
      return;
    }
    setGrantTarget({ member, module, enabled });
    setGrantReason("");
    setError("");
    setNotice("");
  }

  async function saveGrant(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!grantTarget) return;
    setGrantBusy(true);
    setError("");
    setNotice("");
    try {
      if (preview) {
        const updated = previewAdminModuleMutation(grantTarget.member, grantTarget.module, grantTarget.enabled);
        setData((current) => current ? {
          ...current,
          accounts: current.accounts.map((member) => member.id === updated.id ? updated : member),
        } : current);
        setNotice(grantTarget.enabled
          ? `${grantTarget.member.displayName} can now access ${grantTarget.module === "worship" ? "Worship Duty" : "Study Rooms"}. This preview cleared any explicit denial and added a direct grant.`
          : `${grantTarget.member.displayName} is now denied ${grantTarget.module === "worship" ? "Worship Duty" : "Study Rooms"}. This preview created an explicit denial and suppressed the returned access sources.`);
        setGrantTarget(null);
        setGrantReason("");
        setGrantBusy(false);
        return;
      }
      const target = grantTarget;
      const outcome = await saveAdminModuleAccessAndRefresh({
        accountId: target.member.id,
        module: target.module,
        enabled: target.enabled,
        reason: grantReason.trim(),
        expectedAccessRevision: target.member.accountRevision,
        request: partnerFetch,
        refresh: () => fetchAccountDetail(target.member.id),
      });
      if (outcome.kind === "refreshed") {
        preserveRefreshedAccount(outcome.data);
        setRefreshFailure(null);
        const updatedAccess = accessExplanation(outcome.data, target.module);
        setNotice(target.enabled
          ? `${target.member.displayName} module access is enabled. The explicit denial was cleared, and the server-derived decision was refreshed.`
          : `${target.member.displayName} module access is denied. The server returned ${updatedAccess?.suppressedSources.length ?? 0} suppressed access source(s), and the decision was refreshed.`);
      } else {
        setRefreshFailure({ accountId: target.member.id, message: outcome.message });
        setNotice(`${target.member.displayName}'s access change was saved, but the latest server-derived account decision could not be loaded.`);
        setError("Saved, but refresh failed. Retry refresh to confirm the current access decision.");
      }
      setGrantTarget(null);
      setGrantReason("");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "The module access change could not be saved.");
    } finally {
      setGrantBusy(false);
    }
  }

  async function issueRecoveryLink(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selectedAccount || !isRecoveryEligible(selectedAccount) || recoveryReason.trim().length < 2) return;
    setRecoveryBusy(true);
    setError("");
    setNotice("");
    try {
      if (preview) {
        setRecoveryReason("");
        setNotice(`Preview only: no recovery link was issued. In the live flow, a temporary link would be sent to ${selectedAccount.emailMasked}. No network request was made.`);
        setRecoveryBusy(false);
        return;
      }
      const target = selectedAccount;
      const outcome = await issueAdminRecoveryAndRefresh({
        accountId: target.id,
        expectedAccountRevision: target.accountRevision,
        reason: recoveryReason.trim(),
        request: partnerFetch,
        refresh: () => fetchAccountDetail(target.id),
      });
      setRecoveryReason("");
      if (outcome.kind === "refreshed") {
        preserveRefreshedAccount(outcome.data);
        setRefreshFailure(null);
        setNotice(`${target.displayName}'s temporary recovery link was issued to ${outcome.data.emailMasked ?? target.emailMasked}. The verified address was not changed.`);
      } else {
        setRefreshFailure({ accountId: target.id, message: outcome.message });
        setNotice(`${target.displayName}'s recovery link was issued, but the latest account state could not be loaded.`);
        setError("Saved, but refresh failed. Retry refresh to confirm the current account state.");
      }
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "The recovery link could not be issued.");
    } finally {
      setRecoveryBusy(false);
    }
  }

  return <div className="space-y-4">
    <section className="rounded-[22px] border border-[#e9e4e0] bg-[#fff8f4] p-5">
      <div className="flex items-center gap-3">
        <span className="grid size-11 place-items-center rounded-2xl bg-[#f5e4dc] text-[#8f5844]"><UserCog className="size-5" aria-hidden="true" /></span>
         <div><p className="text-sm font-semibold text-[#8f5a45]">Administrator tools</p><h2 className="mt-1 text-2xl font-bold tracking-[-0.03em]">Members &amp; access</h2><p className="mt-1 text-sm leading-6 text-[#5d6671]">Review effective access to Worship Duty or Study Rooms and manage the account decision returned by the server.</p></div>
      </div>
    </section>

    {refreshFailure ? <Feedback kind="error">{notice}<button type="button" disabled={refreshBusy} onClick={() => void retryRefresh()} className="ml-3 inline-flex min-h-9 items-center rounded-xl border border-current px-3 text-xs font-bold disabled:opacity-50">{refreshBusy ? "Refreshing…" : "Retry refresh"}</button></Feedback> : error ? <Feedback kind="error" onDismiss={data ? () => setError("") : undefined}>{error}{!data && <button type="button" disabled={loading} onClick={() => void load()} className="ml-3 inline-flex min-h-9 items-center rounded-xl border border-current px-3 text-xs font-bold disabled:opacity-50">{loading ? "Loading…" : "Retry"}</button>}</Feedback> : null}
    {notice && !refreshFailure && <Feedback kind="success" onDismiss={() => setNotice("")}>{notice}</Feedback>}

    <section className="rounded-[22px] border border-[#e4e5e2] bg-white p-4 sm:p-5">
       <div className="flex items-start gap-3"><span className="grid size-10 shrink-0 place-items-center rounded-2xl bg-[#eeece5] text-[#606861]"><ShieldCheck className="size-5" aria-hidden="true" /></span><div><h3 className="text-base font-bold">Account recovery link</h3><p className="mt-1 text-sm leading-6 text-[#5d6671]">Choose an authoritative eligible account to send a temporary recovery link to the existing verified address. The address is never changed here; only its masked form is shown.</p></div></div>
       {recoveryTargets.length === 0 ? <p className="mt-4 rounded-2xl border border-dashed border-[#d7d8d5] bg-[#fbfbfa] p-4 text-sm text-[#5d6671]">No account is currently eligible for recovery.</p> : <form className="mt-4 space-y-3" onSubmit={issueRecoveryLink}>
         <label className="block text-sm font-bold">Recovery target<select required value={selectedAccount?.id ?? ""} onChange={(event) => { setSelectedAccountId(event.target.value); setRecoveryReason(""); setError(""); setNotice(""); }} className={`${fieldClass} mt-2`}><option value="">Choose an eligible account</option>{recoveryTargets.map((member) => <option key={member.id} value={member.id}>{member.displayName} · {member.emailMasked}</option>)}</select><span className="mt-1 block text-xs font-normal text-[#5d6671]">Only authoritative accounts marked eligible for recovery appear here. Changing the selection clears the reason field.</span></label>
         {selectedAccount && <>
           <p className="text-sm"><span className="font-bold">{selectedAccount.displayName}</span>{selectedAccount.emailMasked ? ` · Verified address: ${selectedAccount.emailMasked}` : " · No verified recovery address saved"}</p>
           <p className="text-xs leading-5 text-[#5d6671]">The temporary link expires according to the account recovery policy and does not reveal the address to this workspace.</p>
           <label className="block text-sm font-bold">Reason<textarea required minLength={2} maxLength={500} value={recoveryReason} onChange={(event) => setRecoveryReason(event.target.value)} placeholder="Example: Administrator requested a new sign-in link" className={`${fieldClass} mt-2 min-h-24 py-3`} /></label>
           <div className="flex justify-end"><button type="submit" disabled={recoveryBusy || !isRecoveryEligible(selectedAccount) || recoveryReason.trim().length < 2} className={`${buttonPrimary} shrink-0`}><Mail className="size-4" aria-hidden="true" />{recoveryBusy ? "Sending…" : "Send recovery link"}</button></div>
         </>}
      </form>}
    </section>

    <section className="rounded-[22px] border border-[#e4e5e2] bg-white p-4 sm:p-5">
      <div className="flex flex-col justify-between gap-3 border-b border-[#eeeeeb] pb-4 sm:flex-row sm:items-end"><div><h3 className="text-base font-bold">Module access decisions</h3><p className="mt-1 text-sm leading-6 text-[#5d6671]">Every change records who made it, when, and why. Effective access is returned by the Administrator account service, including direct grants, Administrator authority, Worship department membership, and explicit denials.</p></div><p className="text-xs font-bold uppercase tracking-[0.08em] text-[#5f6872]">{data ? `${data.accounts.length} accounts shown` : "Accounts"}</p></div>
      <form className="mt-4 flex flex-col gap-2 sm:flex-row sm:items-end" onSubmit={searchAccounts}>
        <label className="flex-1 text-sm font-bold" htmlFor="admin-account-search">Search accounts<span className="mt-1 block text-xs font-normal leading-5 text-[#5d6671]">Search by display name or exact email. Search terms stay out of the URL.</span><input id="admin-account-search" type="search" value={searchTerm} onChange={(event) => setSearchTerm(event.target.value)} placeholder="Display name or exact email" className={`${fieldClass} mt-2 font-normal`} /></label>
        <div className="flex gap-2"><button type="submit" disabled={directoryBusy || loading} className={buttonPrimary}>{directoryBusy ? "Searching…" : "Search"}</button>{searchMode && <button type="button" disabled={directoryBusy || loading} onClick={resetSearch} className={buttonSecondary}>Clear search</button>}</div>
      </form>
       {loading ? <p role="status" className="flex items-center gap-2 p-5 text-sm font-semibold"><LoaderCircle className="size-4 animate-spin" aria-hidden="true" />Loading members and access…</p> : data?.accounts.length === 0 ? <p className="mt-4 rounded-2xl border border-dashed border-[#d7d8d5] bg-[#fbfbfa] p-5 text-sm text-[#5d6671]">No accounts matched this view.</p> : <div className="mt-2 divide-y divide-[#efefec]">{data?.accounts.map((member) => <article key={member.id} className="grid gap-4 py-4 lg:grid-cols-[minmax(220px,1fr)_minmax(360px,1.2fr)] lg:items-center"><div className="min-w-0"><div className="flex items-center gap-3"><span aria-hidden="true" className="grid size-10 shrink-0 place-items-center rounded-2xl bg-[#f3e3dc] text-sm font-extrabold text-[#7f3929]">{member.displayName.split(/\s+/).slice(0, 2).map((part) => part[0]).join("").toUpperCase()}</span><div className="min-w-0"><div className="flex items-center gap-2"><h4 className="truncate text-sm font-bold">{member.displayName}</h4>{member.verificationState !== "verified" ? <span className="rounded-full bg-[#fff3d6] px-2 py-1 text-[11px] font-bold text-[#73570f]">Pending</span> : null}</div><p className="mt-0.5 text-xs text-[#606861]">{roleLabel(member)} · {placementLabel(member)}</p>{member.verificationState !== "verified" ? <p className="mt-1 text-xs leading-5 text-[#73570f]">Email verification is required before module access can be granted.</p> : null}</div></div></div><div className="grid gap-2 sm:grid-cols-2">{MODULES.map((module) => { const access = accessExplanation(member, module.id); const decision = access.decision; const directGrantActive = decision?.sources.includes("direct_grant") === true; const canManage = member.allowedActions.manageModules && Boolean(decision?.canActivate); const actionEnabled = access.status !== "granted"; const grantDisabled = !canManage || (actionEnabled && member.verificationState !== "verified"); const accessStatusClasses = access.status === "granted" ? "border-emerald-200 bg-emerald-50/60" : access.status === "denied" ? "border-[#e2bcb0] bg-[#fff1ed]" : "border-[#e8e9e6] bg-[#fbfbfa]"; const accessBadgeClasses = access.status === "granted" ? "bg-emerald-100 text-emerald-800" : access.status === "denied" ? "bg-[#f8dfd8] text-[#7f3929]" : "bg-[#eceeeb] text-[#5d6671]"; const accessStatusLabel = access.status === "granted" ? "Granted" : access.status === "denied" ? "Denied" : "Unavailable"; const actionLabel = access.status === "granted" ? `Deny ${module.label} access` : grantDisabled ? member.verificationState !== "verified" ? "Verify email before granting access" : "Module access unavailable" : `Grant ${module.label} access`; return <div key={module.id} className={`rounded-2xl border p-3 ${accessStatusClasses}`}><div className="flex items-start justify-between gap-2"><div><p className="text-sm font-bold">{module.label}</p><p className="mt-0.5 text-xs text-[#5d6671]">{module.description}</p></div><span className={`rounded-full px-2 py-1 text-[11px] font-bold ${accessBadgeClasses}`}>{accessStatusLabel}</span></div><p className="mt-2 text-xs leading-5 text-[#606861]"><span className="font-bold">Direct grant:</span> {directGrantActive ? "On" : "Off"}. <span className="font-bold">Effective source:</span> {sourceLabel(access.source)}.</p>{access.suppressedSources.length > 0 && <p className="mt-2 text-xs leading-5 text-[#606861]">Suppressed by decision: {access.suppressedSources.map(sourceLabel).join(", ")}.</p>}{access.explanation && <p className="mt-2 text-xs leading-5 text-[#606861]">{access.explanation}</p>}<p className="mt-2 text-xs leading-5 text-[#606861]"><span className="font-bold">Catalog:</span> {decision?.catalog ?? "Unavailable"}.</p><button type="button" onClick={() => openGrantDialog(member, module.id)} disabled={grantDisabled} aria-disabled={grantDisabled || undefined} className={`${access.status === "granted" ? buttonSecondary : buttonPrimary} mt-3 w-full disabled:cursor-not-allowed disabled:opacity-50`}>{actionLabel}</button></div>; })}</div></article>)}</div>}
       {data?.nextCursor && <div className="mt-4 flex justify-center"><button type="button" disabled={directoryBusy} onClick={() => void loadMoreAccounts()} className={buttonSecondary}>{directoryBusy ? "Loading…" : "Load more accounts"}</button></div>}
      <div className="mt-4 rounded-2xl border border-[#d7d0c5] bg-[#f4f1eb] p-4"><p className="text-xs font-bold uppercase tracking-[0.08em] text-[#606861]">Access source guide</p><p className="mt-2 text-sm leading-6 text-[#606861]">Direct grants are shown when present. Administrator-derived access, Worship department access, denials, and explanations are shown only when the server returns them. Otherwise this view says Unavailable and does not infer authority.</p></div>
    </section>

    <Modal open={Boolean(grantTarget)} title={grantTarget ? `${grantTarget.enabled ? "Grant" : "Deny"} ${grantTarget.module === "worship" ? "Worship Duty" : "Study Rooms"} access` : "Change module access"} description={grantTarget ? (grantTarget.enabled ? `${grantTarget.member.displayName} will receive a direct grant and any explicit denial will be cleared.` : `${grantTarget.member.displayName} will receive an explicit denial. This may suppress Administrator or Worship department access.`) : undefined} onClose={() => { if (!grantBusy) setGrantTarget(null); }}>
      {grantTarget && <form onSubmit={saveGrant}><label className="text-sm font-bold">Reason<textarea required minLength={2} maxLength={500} autoFocus value={grantReason} onChange={(event) => setGrantReason(event.target.value)} placeholder={grantTarget.enabled ? "Example: Added for the current Worship schedule" : "Example: Access is not needed for this account"} className={`${fieldClass} mt-2 min-h-24 py-3`} /></label><p className="mt-3 text-xs leading-5 text-[#5d6671]">{grantTarget.enabled ? "The reason is retained with the access history. This grant clears an active explicit denial." : "The denial reason is retained with the access history. It ends a direct grant and may suppress every other source returned by the server."}</p><div className="mt-5 flex flex-wrap justify-end gap-2"><button type="button" disabled={grantBusy} onClick={() => setGrantTarget(null)} className={buttonSecondary}>Cancel</button><button type="submit" disabled={grantBusy || grantReason.trim().length < 2} className={buttonPrimary}>{grantBusy ? "Saving…" : grantTarget.enabled ? "Grant access" : "Deny access"}</button></div></form>}
    </Modal>
  </div>;
}
