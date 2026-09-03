"use client";

import { useCallback, useEffect, useMemo, useState, type FormEvent, type ReactNode } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { AlertTriangle, ArrowLeft, Clock3, LoaderCircle, Search, ShieldCheck, UserRound, UsersRound } from "lucide-react";
import { partnerFetch } from "@/lib/partner/client-http";
import { auditTabHref } from "./AuditPanel";
import { buttonPrimary, buttonSecondary, EmptyState, fieldClass, Feedback, Modal, StatusBadge } from "./ui";
import type {
  AdminAccountDirectoryResponse,
  AdminAccountAllowedActions,
  AdminAccountLifecycleAction,
  AdminAccountModuleDecision,
  AdminAccountRecord,
  ManagementSnapshot,
} from "./types";

type DirectoryFilter = "all" | "pending_verification" | "operational" | "suspended" | "deletion_review" | "deactivated";
type ActionableLifecycle = Exclude<AdminAccountLifecycleAction, "approve_deletion_review">;
const EMPTY_ACCOUNTS: readonly AdminAccountRecord[] = [];

const LIFECYCLE_ACTIONS: readonly ActionableLifecycle[] = ["suspend", "begin_deletion_review", "cancel_deletion_review", "reactivate"];
type LifecyclePermission = keyof Pick<AdminAccountAllowedActions, "suspend" | "beginDeletionReview" | "cancelDeletionReview" | "reactivate">;
const LIFECYCLE_PERMISSION: Record<ActionableLifecycle, LifecyclePermission> = {
  suspend: "suspend",
  begin_deletion_review: "beginDeletionReview",
  cancel_deletion_review: "cancelDeletionReview",
  reactivate: "reactivate",
};
const ACTION_LABELS: Record<ActionableLifecycle, string> = {
  suspend: "Suspend account",
  begin_deletion_review: "Begin deletion review",
  cancel_deletion_review: "Cancel deletion review",
  reactivate: "Reactivate account",
};
const ACTION_IMPACT: Record<ActionableLifecycle, string> = {
  suspend: "Suspending stops operational access while keeping account history and audit records. Nothing is permanently deleted.",
  begin_deletion_review: "This starts a non-destructive review. Operational access is paused, history is retained, and approval is not available from this screen.",
  cancel_deletion_review: "Cancelling returns the account to its prior operational state only when the server confirms the pending review and revision.",
  reactivate: "Reactivation restores the account only when the server confirms its current lifecycle revision. Module access remains server-controlled.",
};

export type AccountRequest = <T>(
  path: string,
  init?: RequestInit,
  options?: { fallbackMessage?: string },
) => Promise<T>;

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

export function adminAccountDetailPath(accountId: string): string {
  return `/api/partner/admin/accounts/${encodeURIComponent(accountId)}`;
}

export function accountDetailHref(basePath: string, accountId?: string | null): string {
  const params = new URLSearchParams({ tab: "accounts" });
  if (accountId) params.set("account", accountId);
  return `${basePath}?${params.toString()}`;
}

export function accountRecoveryHref(basePath: string, accountId: string): string {
  const params = new URLSearchParams({ tab: "access", account: accountId });
  return `${basePath}?${params.toString()}`;
}

export function mergeAdminAccountPages(...pages: readonly AdminAccountDirectoryResponse[]): AdminAccountDirectoryResponse {
  const accounts = new Map<string, AdminAccountRecord>();
  let latest: AdminAccountDirectoryResponse = pages[0] ?? { accounts: [], nextCursor: null, limit: 50 };
  for (const page of pages) {
    latest = page;
    for (const account of page.accounts) accounts.set(account.id, account);
  }
  return { ...latest, accounts: Array.from(accounts.values()) };
}

export function adminAccountLifecyclePayload(
  action: AdminAccountLifecycleAction,
  expectedAccountRevision: number,
  reason: string,
  reviewId?: string,
): Record<string, string | number> {
  if (action === "approve_deletion_review") {
    throw new Error("Deletion-review approval is not available from this screen.");
  }
  if (action === "cancel_deletion_review" && !reviewId) {
    throw new Error("A pending deletion review is required before it can be cancelled.");
  }
  const normalizedReason = reason.trim();
  if (normalizedReason.length < 2 || normalizedReason.length > 500) {
    throw new Error("A reason between 2 and 500 characters is required.");
  }
  return {
    action,
    expectedAccountRevision,
    reason: normalizedReason,
    ...(action === "cancel_deletion_review" && reviewId ? { reviewId } : {}),
  };
}

export async function mutateAdminAccountLifecycleAndRefresh({
  accountId,
  action,
  expectedAccountRevision,
  reason,
  reviewId,
  request,
  refresh,
}: {
  accountId: string;
  action: AdminAccountLifecycleAction;
  expectedAccountRevision: number;
  reason: string;
  reviewId?: string;
  request: AccountRequest;
  refresh: () => Promise<AdminAccountRecord>;
}) {
  const body = adminAccountLifecyclePayload(action, expectedAccountRevision, reason, reviewId);
  const result = await request<AdminAccountRecord>(`${adminAccountDetailPath(accountId)}/lifecycle`, {
    method: "PATCH",
    body: JSON.stringify(body),
  }, { fallbackMessage: "The account lifecycle change could not be saved." });
  try {
    return { kind: "refreshed" as const, result, data: await refresh() };
  } catch (reasonValue) {
    return {
      kind: "saved_refresh_failed" as const,
      result,
      message: reasonValue instanceof Error ? reasonValue.message : "The saved lifecycle change could not be refreshed.",
    };
  }
}

function previewModule(key: string, effective: boolean, source: AdminAccountModuleDecision["source"] = "none"): AdminAccountModuleDecision {
  return {
    key,
    moduleKey: key,
    granted: effective,
    effectiveAccess: effective,
    effective,
    canActivate: true,
    status: "active",
    route: key === "worship" ? "/worship" : "/rooms",
    source,
    sources: effective ? [source] : ["none"],
    suppressedSources: [],
    denial: null,
    denialExplanation: null,
    catalog: "active",
  };
}

const PREVIEW_ACCOUNTS: readonly AdminAccountRecord[] = [
  {
    id: "usr_11111111111111111111111111111111",
    displayName: "Morgan Reed",
    memberTitle: "elder",
    verificationState: "verified",
    effectiveState: "operational",
    lifecycleState: "operational",
    emailMasked: "m••••n@example.test",
    accountRevision: 7,
    lifecycleVersion: 3,
    authGeneration: 4,
    placement: { id: "placement_preview_1", ageGroupId: "age_preview", groupId: "group_preview", unitId: "unit_preview", ageGroupName: "Young adults", groupName: "North Circle", unitName: "Unit A", startedAt: "2026-08-01T09:00:00.000Z" },
    roles: [{ id: "role_preview_1", role: "app_admin", scope: { ageGroupId: null, groupId: null, unitId: null }, startedAt: "2026-08-01T09:00:00.000Z" }],
    worship: [{ id: "worship_preview_1", departmentId: "worship_preview", departmentName: "Worship", role: "coordinator", startedAt: "2026-08-01T09:00:00.000Z" }],
    activeSessionCount: 2,
    pendingReview: null,
    allowedActions: { suspend: true, beginDeletionReview: true, approveDeletionReview: false, cancelDeletionReview: false, reactivate: false, editProfile: true, manageModules: true, issueRecovery: true },
    modules: { worship: previewModule("worship", true, "administrator"), rooms: previewModule("rooms", true, "direct_grant") },
  },
  {
    id: "usr_22222222222222222222222222222222",
    displayName: "Casey Vale",
    memberTitle: null,
    verificationState: "pending",
    effectiveState: "pending_verification",
    lifecycleState: "operational",
    emailMasked: null,
    accountRevision: 2,
    lifecycleVersion: 1,
    authGeneration: 1,
    placement: { id: "placement_preview_2", ageGroupId: "age_preview", groupId: "group_preview", unitId: null, ageGroupName: "Young adults", groupName: "North Circle", unitName: null, startedAt: "2026-08-15T09:00:00.000Z" },
    roles: [{ id: "role_preview_2", role: "member", scope: { ageGroupId: "age_preview", groupId: "group_preview", unitId: null }, startedAt: "2026-08-15T09:00:00.000Z" }],
    worship: [],
    activeSessionCount: 0,
    pendingReview: null,
    allowedActions: { suspend: false, beginDeletionReview: false, approveDeletionReview: false, cancelDeletionReview: false, reactivate: false, editProfile: true, manageModules: false, issueRecovery: false },
    modules: { worship: previewModule("worship", false), rooms: previewModule("rooms", false) },
  },
  {
    id: "usr_33333333333333333333333333333333",
    displayName: "Taylor Park",
    memberTitle: "sister",
    verificationState: "verified",
    effectiveState: "deletion_review",
    lifecycleState: "deletion_review",
    emailMasked: "t••••r@example.test",
    accountRevision: 9,
    lifecycleVersion: 5,
    authGeneration: 5,
    placement: null,
    roles: [{ id: "role_preview_3", role: "member", scope: { ageGroupId: null, groupId: null, unitId: null }, startedAt: "2026-07-01T09:00:00.000Z" }],
    worship: [],
    activeSessionCount: 0,
    pendingReview: { id: "review_preview_3", state: "pending", createdAt: "2026-08-30T17:00:00.000Z", expectedAccountRevision: 9 },
    allowedActions: { suspend: false, beginDeletionReview: false, approveDeletionReview: false, cancelDeletionReview: true, reactivate: false, editProfile: true, manageModules: false, issueRecovery: false },
    modules: { worship: previewModule("worship", false), rooms: previewModule("rooms", false) },
  },
];

const PREVIEW_DIRECTORY: AdminAccountDirectoryResponse = { accounts: PREVIEW_ACCOUNTS, nextCursor: null, limit: 50 };

function stateLabel(value: string): string {
  return value.replaceAll("_", " ").replace(/\b\w/g, (letter) => letter.toUpperCase());
}

function accountInitials(account: AdminAccountRecord): string {
  return account.displayName.split(/\s+/).slice(0, 2).map((part) => part[0]).join("").toUpperCase();
}

function accountStatus(account: AdminAccountRecord): DirectoryFilter {
  return account.effectiveState;
}

function moduleSummary(decision: AdminAccountModuleDecision): { label: string; tone: string } {
  if (decision.source === "explicit_denial") return { label: "Denied", tone: "border-[#e2bcb0] bg-[#fff1ed] text-[#7f3929]" };
  if (decision.effective === true) return { label: "Granted", tone: "border-emerald-200 bg-emerald-50 text-emerald-800" };
  return { label: "Unavailable", tone: "border-[#dedfdc] bg-[#f6f6f4] text-[#5d6671]" };
}

export function AccountDirectoryPanel({
  viewerRole,
  basePath = "/manage",
  preview = false,
}: {
  viewerRole: ManagementSnapshot["viewer"]["role"];
  basePath?: string;
  preview?: boolean;
}) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const requestedAccountId = searchParams.get("account");
  const [data, setData] = useState<AdminAccountDirectoryResponse | null>(() => preview ? PREVIEW_DIRECTORY : null);
  const [activeSearch, setActiveSearch] = useState("");
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState<DirectoryFilter>("all");
  const [loading, setLoading] = useState(!preview);
  const [directoryBusy, setDirectoryBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [detailAccount, setDetailAccount] = useState<AdminAccountRecord | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [lifecycleTarget, setLifecycleTarget] = useState<{ account: AdminAccountRecord; action: ActionableLifecycle } | null>(null);
  const [lifecycleReason, setLifecycleReason] = useState("");
  const [lifecycleBusy, setLifecycleBusy] = useState(false);
  const [refreshFailure, setRefreshFailure] = useState<{ accountId: string; message: string } | null>(null);

  const fetchDirectory = useCallback(async (cursor?: string | null): Promise<AdminAccountDirectoryResponse> => {
    return partnerFetch<AdminAccountDirectoryResponse>(adminAccountDirectoryPath(cursor), {}, { fallbackMessage: "Accounts could not be loaded." });
  }, []);

  const fetchSearch = useCallback(async (value: string, cursor?: string | null): Promise<AdminAccountDirectoryResponse> => {
    const payload = adminAccountSearchPayload(value, cursor);
    if (!payload) return fetchDirectory();
    return partnerFetch<AdminAccountDirectoryResponse>("/api/partner/admin/accounts/search", { method: "POST", body: JSON.stringify(payload) }, { fallbackMessage: "The account search could not be completed." });
  }, [fetchDirectory]);

  const fetchDetail = useCallback(async (accountId: string): Promise<AdminAccountRecord> => {
    return partnerFetch<AdminAccountRecord>(adminAccountDetailPath(accountId), {}, { fallbackMessage: "This account could not be loaded." });
  }, []);

  const refreshDirectory = useCallback(async (cursor?: string | null) => {
    const next = activeSearch ? await fetchSearch(activeSearch, cursor) : await fetchDirectory(cursor);
    setData((current) => cursor && current ? mergeAdminAccountPages(current, next) : next);
    return next;
  }, [activeSearch, fetchDirectory, fetchSearch]);

  const loadInitialDirectory = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const next = await fetchDirectory();
      setData(next);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Accounts could not be loaded.");
    } finally {
      setLoading(false);
    }
  }, [fetchDirectory]);

  useEffect(() => {
    if (preview) return;
    const timer = window.setTimeout(() => void loadInitialDirectory(), 0);
    return () => window.clearTimeout(timer);
  }, [loadInitialDirectory, preview]);

  useEffect(() => {
    if (!requestedAccountId) {
      return;
    }
    const fromDirectory = data?.accounts.find((account) => account.id === requestedAccountId);
    if (fromDirectory) {
      return;
    }
    if (preview) {
      router.replace(accountDetailHref(basePath));
      return;
    }
    if (!data || loading) return;
    let active = true;
    const timer = window.setTimeout(() => {
      if (!active) return;
      setDetailLoading(true);
      void fetchDetail(requestedAccountId).then((account) => {
        if (active) setDetailAccount(account);
      }).catch(() => {
        if (!active) return;
        setDetailAccount(null);
        setError("This account is not available in your authorized scope.");
        router.replace(accountDetailHref(basePath));
      }).finally(() => {
        if (active) setDetailLoading(false);
      });
    }, 0);
    return () => { active = false; window.clearTimeout(timer); };
  }, [basePath, data, fetchDetail, loading, preview, requestedAccountId, router]);

  const accounts = data?.accounts ?? EMPTY_ACCOUNTS;
  const filtered = useMemo(() => accounts.filter((account) => status === "all" || accountStatus(account) === status), [accounts, status]);
  const selectedAccount = requestedAccountId
    ? accounts.find((account) => account.id === requestedAccountId) ?? (detailAccount?.id === requestedAccountId ? detailAccount : null)
    : null;
  const counts = useMemo(() => ({
    operational: accounts.filter((account) => account.effectiveState === "operational").length,
    pending: accounts.filter((account) => account.verificationState === "pending" || account.effectiveState === "pending_verification").length,
    suspended: accounts.filter((account) => account.lifecycleState === "suspended").length,
    reviews: accounts.filter((account) => account.pendingReview?.state === "pending").length,
  }), [accounts]);

  async function searchAccounts(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const value = query.trim();
    setError("");
    setNotice("");
    setDirectoryBusy(true);
    try {
      if (preview) {
        const lowered = value.toLocaleLowerCase();
        setData(value ? { ...PREVIEW_DIRECTORY, accounts: PREVIEW_DIRECTORY.accounts.filter((account) => account.displayName.toLocaleLowerCase().includes(lowered) || account.emailMasked?.toLocaleLowerCase().includes(lowered)) } : PREVIEW_DIRECTORY);
      } else {
        const next = value ? await fetchSearch(value) : await fetchDirectory();
        setData(next);
      }
      setActiveSearch(value);
      if (requestedAccountId) router.replace(accountDetailHref(basePath));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "The account search could not be completed.");
    } finally {
      setDirectoryBusy(false);
    }
  }

  function resetSearch() {
    setQuery("");
    setActiveSearch("");
    setStatus("all");
    if (preview) {
      setData(PREVIEW_DIRECTORY);
      return;
    }
    void loadInitialDirectory();
  }

  async function loadMore() {
    if (!data?.nextCursor || directoryBusy || preview) return;
    setDirectoryBusy(true);
    setError("");
    try {
      await refreshDirectory(data.nextCursor);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "More accounts could not be loaded.");
    } finally {
      setDirectoryBusy(false);
    }
  }

  async function refreshAccountView(accountId: string) {
    const [detail, directory] = await Promise.all([
      fetchDetail(accountId),
      activeSearch ? fetchSearch(activeSearch) : fetchDirectory(),
    ]);
    setDetailAccount(detail);
    setData(directory);
    setRefreshFailure(null);
    setNotice("Account details refreshed from the server.");
  }

  async function retryRefresh(accountId: string) {
    setError("");
    try {
      await refreshAccountView(accountId);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "The saved account state could not be refreshed.");
    }
  }

  async function saveLifecycle(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!lifecycleTarget || lifecycleReason.trim().length < 2 || lifecycleReason.trim().length > 500 || preview) return;
    setLifecycleBusy(true);
    setError("");
    setNotice("");
    const target = lifecycleTarget;
    try {
      const outcome = await mutateAdminAccountLifecycleAndRefresh({
        accountId: target.account.id,
        action: target.action,
        expectedAccountRevision: target.account.accountRevision,
        reason: lifecycleReason,
        reviewId: target.action === "cancel_deletion_review" ? target.account.pendingReview?.id : undefined,
        request: partnerFetch,
        refresh: async () => {
          const [detail, directory] = await Promise.all([
            fetchDetail(target.account.id),
            activeSearch ? fetchSearch(activeSearch) : fetchDirectory(),
          ]);
          setDetailAccount(detail);
          setData(directory);
          return detail;
        },
      });
      if (outcome.kind === "refreshed") {
        setNotice(`${target.account.displayName}: ${ACTION_LABELS[target.action].replace(" account", "")} completed and the authoritative account state was refreshed.`);
      } else {
        setRefreshFailure({ accountId: target.account.id, message: outcome.message });
        setError("Saved, but refresh failed. Retry refresh to confirm the current account state.");
      }
      setLifecycleTarget(null);
      setLifecycleReason("");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "The account lifecycle change could not be saved.");
    } finally {
      setLifecycleBusy(false);
    }
  }

  return (
    <div className="space-y-5">
      <section className="admin-hero">
        <div className="flex flex-col justify-between gap-5 lg:flex-row lg:items-end">
          <div><p className="admin-eyebrow">Directory</p><h2 className="mt-2 text-3xl font-bold tracking-[-0.04em] text-[#27343d]">Accounts</h2><p className="mt-3 max-w-2xl text-base leading-7 text-[#606861]">Find an account, confirm its authoritative status, and review the access decisions returned by the Administrator service.</p></div>
          <div className="flex items-center gap-2 rounded-2xl border border-[#d7d0c5] bg-[#f4f1eb] px-4 py-3 text-sm font-semibold text-[#27343d]"><ShieldCheck className="size-5" aria-hidden="true" /><span>Administrator scope: {viewerRole === "app_admin" ? "all age groups" : "assigned area"}</span></div>
        </div>
      </section>

      {error && <Feedback kind="error" onDismiss={() => setError("")}>{error}{!data && <button type="button" onClick={() => void loadInitialDirectory()} className="ml-3 inline-flex min-h-9 items-center rounded-xl border border-current px-3 text-xs font-bold">Retry</button>}{refreshFailure && <button type="button" onClick={() => void retryRefresh(refreshFailure.accountId)} className="ml-3 inline-flex min-h-9 items-center rounded-xl border border-current px-3 text-xs font-bold">Retry refresh</button>}</Feedback>}
      {notice && !error && <Feedback kind="success" onDismiss={() => setNotice("")}>{notice}</Feedback>}

      <section aria-label="Authoritative account summary" className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4"><SummaryCard label="Operational accounts" value={counts.operational} tone="blue" icon={<UsersRound className="size-5" aria-hidden="true" />} /><SummaryCard label="Pending verification" value={counts.pending} tone="amber" icon={<Clock3 className="size-5" aria-hidden="true" />} /><SummaryCard label="Suspended accounts" value={counts.suspended} tone="slate" icon={<UserRound className="size-5" aria-hidden="true" />} /><SummaryCard label="Pending lifecycle reviews" value={counts.reviews} tone="terracotta" icon={<AlertTriangle className="size-5" aria-hidden="true" />} /></section>

      <section className="admin-card">
        <form className="grid gap-3 xl:grid-cols-[minmax(240px,1fr)_220px_auto]" onSubmit={searchAccounts}><label className="relative"><span className="sr-only">Search accounts</span><Search className="pointer-events-none absolute left-3.5 top-3.5 size-5 text-[#5e6872]" aria-hidden="true" /><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Display name or exact email" className={`${fieldClass} min-h-12 pl-11 text-base`} /></label><label><span className="sr-only">Filter by effective account state</span><select value={status} onChange={(event) => setStatus(event.target.value as DirectoryFilter)} className={`${fieldClass} min-h-12 text-base`}><option value="all">All account states</option><option value="pending_verification">Pending verification</option><option value="operational">Operational</option><option value="suspended">Suspended</option><option value="deletion_review">Deletion review</option><option value="deactivated">Deactivated</option></select></label><div className="flex gap-2"><button type="submit" disabled={directoryBusy || loading} className={buttonPrimary}>{directoryBusy ? "Searching…" : "Search"}</button>{(activeSearch || status !== "all") && <button type="button" disabled={directoryBusy || loading} onClick={resetSearch} className={buttonSecondary}>Clear</button>}</div></form>
        <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border-b border-[#e6ebf0] pb-3"><p className="text-sm font-semibold text-[#536173]" aria-live="polite">{data ? `${filtered.length} accounts shown` : "Accounts"}</p><p className="text-sm text-[#606861]">Search terms stay out of the URL. Account truth comes from the Administrator service.</p></div>
        {loading ? <p role="status" className="flex items-center gap-2 p-5 text-sm font-semibold"><LoaderCircle className="size-4 animate-spin" aria-hidden="true" />Loading authorized accounts…</p> : filtered.length === 0 ? <div className="mt-4"><EmptyState title={accounts.length === 0 ? "No accounts are available" : "No accounts match this state"} body={accounts.length === 0 ? "The authorized account directory returned no records." : "Try another account state. No account state was changed."} /></div> : <div className="mt-2 divide-y divide-[#e9edf1]">{filtered.map((account) => <AccountRow key={account.id} account={account} href={accountDetailHref(basePath, account.id)} />)}</div>}
        {data?.nextCursor && <div className="mt-5 flex justify-center"><button type="button" disabled={directoryBusy} onClick={() => void loadMore()} className={buttonSecondary}>{directoryBusy ? "Loading…" : "Load more accounts"}</button></div>}
      </section>

      {detailLoading && <p role="status" className="flex items-center gap-2 rounded-2xl border border-[#dedfdc] bg-white p-5 text-sm font-semibold"><LoaderCircle className="size-4 animate-spin" aria-hidden="true" />Loading account details…</p>}
      {selectedAccount && <AccountDetail account={selectedAccount} basePath={basePath} preview={preview} onLifecycle={(action) => { setLifecycleTarget({ account: selectedAccount, action }); setLifecycleReason(""); setError(""); setNotice(""); }} />}
      {selectedAccount && <Modal open={Boolean(lifecycleTarget)} busy={lifecycleBusy} title={lifecycleTarget ? ACTION_LABELS[lifecycleTarget.action] : "Account lifecycle change"} description={lifecycleTarget ? ACTION_IMPACT[lifecycleTarget.action] : undefined} onClose={() => { if (!lifecycleBusy) setLifecycleTarget(null); }}>{lifecycleTarget && <form className="space-y-4" onSubmit={saveLifecycle}><div className="rounded-2xl border border-[#d7d0c5] bg-[#f4f1eb] p-4"><p className="text-base font-bold">{lifecycleTarget.account.displayName}</p><p className="mt-1 text-sm text-[#606861]">Current effective state: {stateLabel(lifecycleTarget.account.effectiveState)}. Revision {lifecycleTarget.account.accountRevision}.</p></div>{lifecycleTarget.action === "begin_deletion_review" && <div className="rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm leading-6 text-amber-950"><p className="font-bold">Impact before any review request</p><ul className="mt-2 list-disc space-y-1 pl-5"><li>History and audit records remain retained.</li><li>Operational access is paused by the server.</li><li>There is no permanent-delete action in this interface.</li></ul></div>}{lifecycleTarget.action === "cancel_deletion_review" && <p className="rounded-2xl border border-[#d7d0c5] bg-[#f4f1eb] p-4 text-sm leading-6 text-[#606861]">Pending review {lifecycleTarget.account.pendingReview?.id ?? "not returned"} will be cancelled only if its server revision still matches.</p>}<label className="block text-sm font-bold" htmlFor="account-lifecycle-reason">Reason<textarea id="account-lifecycle-reason" required minLength={2} maxLength={500} autoFocus value={lifecycleReason} onChange={(event) => setLifecycleReason(event.target.value)} placeholder="Describe why this lifecycle change is needed" className={`${fieldClass} mt-2 min-h-28 py-3`} /></label><div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end"><button type="button" disabled={lifecycleBusy} onClick={() => setLifecycleTarget(null)} className={buttonSecondary}>Cancel</button><button type="submit" disabled={lifecycleBusy || lifecycleReason.trim().length < 2} className={buttonPrimary}>{lifecycleBusy ? "Saving…" : ACTION_LABELS[lifecycleTarget.action]}</button></div></form>}</Modal>}
    </div>
  );
}

function SummaryCard({ label, value, tone, icon }: { label: string; value: number; tone: "blue" | "amber" | "slate" | "terracotta"; icon: ReactNode }) {
  const tones = { blue: "border-[#d7d0c5] bg-[#f4f1eb] text-[#27343d]", amber: "border-[#eadcae] bg-[#fffaf0] text-[#745a15]", slate: "border-[#d7d0c5] bg-[#f4f1eb] text-[#606861]", terracotta: "border-[#e2c8bd] bg-[#f8ebe5] text-[#7f3929]" };
  return <article className={`rounded-[20px] border p-4 ${tones[tone]}`}><div className="flex items-center justify-between gap-3"><span className="grid size-10 place-items-center rounded-2xl bg-white/80">{icon}</span><span className="text-3xl font-bold tracking-[-0.04em]">{value}</span></div><p className="mt-3 text-sm font-semibold">{label}</p></article>;
}

function AccountRow({ account, href }: { account: AdminAccountRecord; href: string }) {
  return <Link href={href} className="group grid gap-4 py-5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#8f5844] focus-visible:ring-offset-2 lg:grid-cols-[minmax(230px,1.2fr)_minmax(190px,1fr)_minmax(180px,0.8fr)_auto] lg:items-center"><div className="flex min-w-0 items-center gap-3"><span aria-hidden="true" className="grid size-11 shrink-0 place-items-center rounded-2xl bg-[#f3e3dc] text-sm font-extrabold text-[#7f3929]">{accountInitials(account)}</span><div className="min-w-0"><div className="flex flex-wrap items-center gap-2"><h3 className="truncate text-base font-bold text-[#293240]">{account.displayName}</h3>{account.verificationState === "pending" && <StatusBadge status="pending" />}</div><p className="mt-1 text-sm text-[#667486]">{account.roles[0] ? stateLabel(account.roles[0].role) : "Account only"}</p></div></div><div><p className="text-sm font-semibold text-[#27343d]">{account.placement?.ageGroupName ?? "No roster placement"}</p><p className="mt-1 text-sm text-[#606861]">{account.placement ? `${account.placement.groupName ?? "Group"} · ${account.placement.unitName ?? "No unit"}` : "Placement not returned"}</p></div><div><p className="text-xs font-bold uppercase tracking-[0.08em] text-[#606861]">Effective state</p><div className="mt-2"><span className="inline-flex rounded-full border border-[#dedfdc] bg-[#f6f6f4] px-2.5 py-1 text-xs font-bold capitalize">{stateLabel(account.effectiveState)}</span></div>{account.verificationState === "pending" && <p className="mt-2 text-xs leading-5 text-[#745a15]">Verify the account before granting module access.</p>}</div><span className="inline-flex min-h-11 items-center justify-center rounded-2xl border border-[#dedfdc] bg-white px-4 py-2.5 text-sm font-bold text-[#444c57] group-hover:border-[#c9856b]">View account</span></Link>;
}

function AccountDetail({ account, basePath, preview = false, onLifecycle }: { account: AdminAccountRecord; basePath: string; preview?: boolean; onLifecycle: (action: ActionableLifecycle) => void }) {
  const availableActions = LIFECYCLE_ACTIONS.filter((action) => account.allowedActions[LIFECYCLE_PERMISSION[action]] === true && (action !== "cancel_deletion_review" || Boolean(account.pendingReview?.id)));
  return <section className="admin-card" aria-labelledby="account-detail-heading">
    <div className="flex flex-col gap-4 border-b border-[#e6ebf0] pb-5 sm:flex-row sm:items-start sm:justify-between"><div><Link href={accountDetailHref(basePath)} className="inline-flex min-h-10 items-center gap-2 text-sm font-bold text-[#7f3929] underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#8f5844]"><ArrowLeft className="size-4" aria-hidden="true" />Back to accounts</Link><div className="mt-4 flex items-center gap-3"><span aria-hidden="true" className="grid size-12 place-items-center rounded-2xl bg-[#f3e3dc] text-sm font-extrabold text-[#7f3929]">{accountInitials(account)}</span><div><h2 id="account-detail-heading" className="text-2xl font-bold tracking-[-0.03em] text-[#27343d]">{account.displayName}</h2><p className="mt-1 text-sm text-[#606861]">Authoritative account detail, revision {account.accountRevision}</p></div></div></div><div className="flex flex-wrap gap-2"><span className="inline-flex rounded-full border border-[#dedfdc] bg-[#f6f6f4] px-3 py-1.5 text-xs font-bold">{stateLabel(account.effectiveState)}</span><span className="inline-flex rounded-full border border-[#dedfdc] bg-[#f6f6f4] px-3 py-1.5 text-xs font-bold">{stateLabel(account.verificationState)}</span></div></div>
    <div className="mt-5 grid gap-4 sm:grid-cols-2 lg:grid-cols-4"><DetailValue label="Lifecycle state" value={stateLabel(account.lifecycleState)} /><DetailValue label="Effective state" value={stateLabel(account.effectiveState)} /><DetailValue label="Account revision" value={String(account.accountRevision)} /><DetailValue label="Active sessions" value={String(account.activeSessionCount)} /><DetailValue label="Verified address" value={account.emailMasked ?? "No verified address returned"} /><DetailValue label="Lifecycle version" value={String(account.lifecycleVersion)} /><DetailValue label="Auth generation" value={String(account.authGeneration)} /><DetailValue label="Member title" value={account.memberTitle ? stateLabel(account.memberTitle) : "Not configured"} /></div>
    <div className="mt-5 rounded-2xl border border-[#e4e5e2] bg-[#fbfbfa] p-4"><div className="flex flex-wrap items-center justify-between gap-2"><p className="text-sm leading-6 text-[#606861]"><span className="font-bold text-[#27343d]">{account.activeSessionCount} active {account.activeSessionCount === 1 ? "session" : "sessions"}.</span> Suspending, beginning or cancelling a deletion review, or reactivating this account immediately revokes every one of its active sessions. This is a server rule, not a control on this screen; there is no separate revoke action here.</p><Link href={auditTabHref(basePath, { accountId: account.id })} className={buttonSecondary}>View audit history</Link></div></div>
    <div className="mt-5 grid gap-4 lg:grid-cols-2"><section className="rounded-2xl border border-[#e4e5e2] bg-[#fbfbfa] p-4"><h3 className="text-sm font-bold">Placement</h3>{account.placement ? <p className="mt-2 text-sm leading-6 text-[#606861]">{account.placement.ageGroupName ?? "Age group unavailable"} · {account.placement.groupName ?? "Group unavailable"} · {account.placement.unitName ?? "No unit"}<br />Started {account.placement.startedAt}</p> : <p className="mt-2 text-sm leading-6 text-[#606861]">No current roster placement was returned.</p>}</section><section className="rounded-2xl border border-[#e4e5e2] bg-[#fbfbfa] p-4"><h3 className="text-sm font-bold">Roles and departments</h3>{account.roles.length === 0 && account.worship.length === 0 ? <p className="mt-2 text-sm leading-6 text-[#606861]">No active role or Worship department membership was returned.</p> : <ul className="mt-2 space-y-2 text-sm leading-6 text-[#606861]">{account.roles.map((role) => <li key={role.id}><span className="font-bold text-[#27343d]">{stateLabel(role.role)}</span> · active since {role.startedAt}</li>)}{account.worship.map((membership) => <li key={membership.id}><span className="font-bold text-[#27343d]">Worship {stateLabel(membership.role)}</span>{membership.departmentName ? ` · ${membership.departmentName}` : ""} · active since {membership.startedAt}</li>)}</ul>}</section></div>
    <div className="mt-5 rounded-2xl border border-[#e4e5e2] bg-white p-4"><div className="flex flex-wrap items-center justify-between gap-2"><h3 className="text-sm font-bold">Pending lifecycle review</h3>{account.pendingReview ? <StatusBadge status={account.pendingReview.state} /> : <span className="text-sm text-[#606861]">None returned</span>}</div>{account.pendingReview && <p className="mt-2 text-sm leading-6 text-[#606861]">Review {account.pendingReview.id} was created {account.pendingReview.createdAt}. It expects account revision {account.pendingReview.expectedAccountRevision}.</p>}</div>
    <div className="mt-5 rounded-2xl border border-[#e4e5e2] bg-white p-4"><div className="flex flex-wrap items-center justify-between gap-2"><h3 className="text-sm font-bold">Effective module access</h3><Link href={accountRecoveryHref(basePath, account.id)} className={buttonSecondary}>Open access and recovery tools</Link></div><div className="mt-3 grid gap-3 sm:grid-cols-2">{Object.entries(account.modules).length === 0 ? <p className="text-sm text-[#606861]">No module decisions were returned.</p> : Object.entries(account.modules).map(([key, decision]) => { const summary = moduleSummary(decision); const effectiveLabel = decision.source === "explicit_denial" ? "Denied" : decision.effective ? "Granted" : "Not granted"; const sources = decision.sources.length > 0 ? decision.sources.map(stateLabel).join(", ") : "None returned"; const suppressedSources = decision.suppressedSources.length > 0 ? decision.suppressedSources.map(stateLabel).join(", ") : "None"; return <article key={key} className={`rounded-2xl border p-3 ${summary.tone}`}><div className="flex items-center justify-between gap-2"><h4 className="text-sm font-bold">{stateLabel(key)}</h4><span className="rounded-full bg-white/70 px-2 py-1 text-[11px] font-bold">{summary.label}</span></div><p className="mt-2 text-xs leading-5"><span className="font-bold">Effective:</span> {effectiveLabel}. <span className="font-bold">Catalog:</span> {decision.catalog}. <span className="font-bold">Availability:</span> {stateLabel(decision.status)}.</p><p className="mt-2 text-xs leading-5"><span className="font-bold">Returned sources:</span> {sources}. <span className="font-bold">Suppressed sources:</span> {suppressedSources}.</p><p className="mt-2 text-xs leading-5">Authoritative primary source: {stateLabel(decision.source)}. {decision.denialExplanation ?? decision.denial ?? "No additional explanation returned."}</p></article>; })}</div><p className="mt-3 text-xs leading-5 text-[#606861]">Recovery tools show only the masked verified address and never edit or reveal a recovery address.</p><p className="mt-2 text-sm font-semibold text-[#27343d]">Recovery action: {account.allowedActions.issueRecovery ? "Allowed for this account" : "Unavailable for this account state"}. <Link href={accountRecoveryHref(basePath, account.id)} className="text-[#7f3929] underline underline-offset-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#8f5844]">Review Members &amp; access</Link></p></div>
    <div className="mt-5 rounded-2xl border border-[#e4e5e2] bg-[#fbfbfa] p-4"><div className="flex items-center gap-2"><ShieldCheck className="size-4 text-[#606861]" aria-hidden="true" /><h3 className="text-sm font-bold">Allowed lifecycle actions</h3></div>{preview && <p className="mt-2 rounded-xl border border-[#d7d0c5] bg-[#f4f1eb] p-3 text-sm leading-6 text-[#606861]">Preview only: lifecycle controls are disabled. No account state changes or network requests occur in this fictional view.</p>}{account.verificationState === "pending" && <p className="mt-2 text-sm leading-6 text-[#745a15]">Pending verification keeps lifecycle and module actions unavailable until the authoritative account response changes.</p>}{account.effectiveState === "deletion_review" && <p className="mt-2 text-sm leading-6 text-[#606861]">This review is non-destructive. Approval remains unavailable because the backend approval boundary is still pending.</p>}{account.effectiveState !== "deletion_review" && account.verificationState !== "pending" && availableActions.length === 0 && <p className="mt-2 text-sm leading-6 text-[#606861]">No lifecycle action is allowed for the current server state.</p>}<dl className="mt-3 grid gap-2 text-sm sm:grid-cols-3"><div><dt className="font-bold">Profile editing</dt><dd className="text-[#606861]">{account.allowedActions.editProfile ? "Allowed" : "Unavailable"}</dd></div><div><dt className="font-bold">Module access</dt><dd className="text-[#606861]">{account.allowedActions.manageModules ? "Allowed" : "Unavailable"}</dd></div><div><dt className="font-bold">Recovery issue</dt><dd className="text-[#606861]">{account.allowedActions.issueRecovery ? "Allowed" : "Unavailable"}</dd></div></dl><div className="mt-3 flex flex-wrap gap-2">{availableActions.map((action) => <button key={action} type="button" disabled={preview} aria-disabled={preview || undefined} onClick={() => onLifecycle(action)} className={`${action === "begin_deletion_review" ? buttonSecondary : buttonPrimary} disabled:cursor-not-allowed disabled:opacity-50`} title={preview ? "Fictional preview control disabled" : undefined}>{preview ? `${ACTION_LABELS[action]} unavailable in preview` : ACTION_LABELS[action]}</button>)}{account.effectiveState === "deletion_review" && <button type="button" disabled className={`${buttonSecondary} cursor-not-allowed opacity-50`} title="The backend approval boundary is still pending">Approve deletion review unavailable</button>}</div></div>
  </section>;
}

function DetailValue({ label, value }: { label: string; value: string }) {
  return <div className="rounded-2xl border border-[#e4e5e2] bg-[#fbfbfa] p-3"><p className="text-xs font-bold uppercase tracking-[0.08em] text-[#606861]">{label}</p><p className="mt-1 break-words text-sm font-semibold text-[#27343d]">{value}</p></div>;
}
