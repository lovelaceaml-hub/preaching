"use client";

import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { History, LoaderCircle, ShieldCheck } from "lucide-react";
import { partnerFetch } from "@/lib/partner/client-http";
import { AUDIT_ACTION_FILTER, OPAQUE_ACCOUNT_ID } from "@/lib/partner/navigation";
import { buttonPrimary, buttonSecondary, EmptyState, fieldClass, Feedback } from "./ui";
import type { AdminAuditEntry, AdminAuditResponse } from "./types";

const EMPTY_EVENTS: readonly AdminAuditEntry[] = [];
const PAGE_LIMIT = 50;

export function adminAuditPath({
  accountId,
  action,
  cursor,
  limit = PAGE_LIMIT,
}: {
  accountId?: string | null;
  action?: string | null;
  cursor?: string | null;
  limit?: number;
} = {}): string {
  const params = new URLSearchParams({ limit: String(limit) });
  if (accountId) params.set("accountId", accountId);
  if (action) params.set("action", action);
  if (cursor) params.set("cursor", cursor);
  return `/api/partner/admin/audit?${params.toString()}`;
}

/** The Audit tab's own URL contract: tab plus an optional opaque account id and action filter. */
export function auditTabHref(
  basePath: string,
  filters: { accountId?: string | null; action?: string | null } = {},
): string {
  const params = new URLSearchParams({ tab: "audit" });
  if (filters.accountId) params.set("account", filters.accountId);
  if (filters.action) params.set("action", filters.action);
  return `${basePath}?${params.toString()}`;
}

export function validatedAuditAccountId(value: string | null): string | null {
  return value && OPAQUE_ACCOUNT_ID.test(value) ? value : null;
}

export function validatedAuditAction(value: string | null): string | null {
  return value && AUDIT_ACTION_FILTER.test(value) ? value : null;
}

export function mergeAuditPages(...pages: readonly AdminAuditResponse[]): AdminAuditResponse {
  const events = new Map<string, AdminAuditEntry>();
  let latest: AdminAuditResponse = pages[0] ?? { events: [], nextCursor: null };
  for (const page of pages) {
    latest = page;
    for (const event of page.events) events.set(event.id, event);
  }
  return { ...latest, events: Array.from(events.values()) };
}

export function auditActionLabel(action: string): string {
  return action
    .replace(/[._]/g, " ")
    .replace(/\b\w/g, (letter) => letter.toUpperCase());
}

/** Only primitive fields render; the server already strips anything sensitive. */
export function auditDetailFields(value: Readonly<Record<string, unknown>>): Array<{ key: string; value: string }> {
  return Object.entries(value)
    .filter((entry): entry is [string, string | number | boolean] => {
      const entryValue = entry[1];
      return typeof entryValue === "string" || typeof entryValue === "number" || typeof entryValue === "boolean";
    })
    .map(([key, entryValue]) => ({ key, value: String(entryValue) }));
}

function auditTimestamp(value: string): string {
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime())
    ? value
    : new Intl.DateTimeFormat("en", { dateStyle: "medium", timeStyle: "short" }).format(parsed);
}

const PREVIEW_EVENTS: readonly AdminAuditEntry[] = [
  {
    id: "aev_11111111111111111111111111111111",
    actorUserId: "usr_11111111111111111111111111111111",
    action: "admin.account_lifecycle.suspend",
    resourceType: "account",
    resourceId: "usr_33333333333333333333333333333333",
    before: { lifecycleState: "operational" },
    after: { lifecycleState: "suspended", reason: "Requested by the member" },
    createdAt: "2026-08-30T17:05:00.000Z",
  },
  {
    id: "aev_22222222222222222222222222222222",
    actorUserId: "usr_11111111111111111111111111111111",
    action: "admin.account_module.rooms.granted",
    resourceType: "account",
    resourceId: "usr_22222222222222222222222222222222",
    before: { granted: false },
    after: { granted: true, reason: "Added for the current Worship schedule" },
    createdAt: "2026-08-29T21:40:00.000Z",
  },
  {
    id: "aev_33333333333333333333333333333333",
    actorUserId: "usr_11111111111111111111111111111111",
    action: "admin.account_recovery.requested",
    resourceType: "account",
    resourceId: "usr_11111111111111111111111111111111",
    before: {},
    after: { queued: true, reason: "Administrator requested a new sign-in link" },
    createdAt: "2026-08-28T15:12:00.000Z",
  },
];
const PREVIEW_AUDIT: AdminAuditResponse = { events: PREVIEW_EVENTS, nextCursor: null };

export function AuditPanel({
  basePath = "/manage",
  preview = false,
}: {
  basePath?: string;
  preview?: boolean;
}) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const requestedAccountId = searchParams.get("account");
  const requestedAction = searchParams.get("action");
  const accountId = validatedAuditAccountId(requestedAccountId);
  const action = validatedAuditAction(requestedAction);
  const hasInvalidFilter = (requestedAccountId !== null && accountId === null)
    || (requestedAction !== null && action === null);

  const [data, setData] = useState<AdminAuditResponse | null>(null);
  const [loading, setLoading] = useState(!preview);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [actionInput, setActionInput] = useState(action ?? "");
  const [actionInputError, setActionInputError] = useState("");
  // Adjusts the filter field when the URL's action changes (back/forward,
  // a bookmark, a fresh Link) without a redundant post-render effect.
  const [syncedAction, setSyncedAction] = useState(action);
  if (action !== syncedAction) {
    setSyncedAction(action);
    setActionInput(action ?? "");
  }

  const previewData = useMemo<AdminAuditResponse>(() => {
    if (!accountId && !action) return PREVIEW_AUDIT;
    return {
      ...PREVIEW_AUDIT,
      events: PREVIEW_EVENTS.filter((event) => (!accountId || event.resourceId === accountId) && (!action || event.action === action)),
    };
  }, [accountId, action]);
  const activeData = preview ? previewData : data;

  const fetchEvents = useCallback(async (cursor?: string | null): Promise<AdminAuditResponse> => {
    return partnerFetch<AdminAuditResponse>(
      adminAuditPath({ accountId, action, cursor }),
      {},
      { fallbackMessage: "The audit history could not be loaded." },
    );
  }, [accountId, action]);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      setData(await fetchEvents());
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "The audit history could not be loaded.");
    } finally {
      setLoading(false);
    }
  }, [fetchEvents]);

  useEffect(() => {
    if (hasInvalidFilter) {
      const timer = window.setTimeout(() => {
        router.replace(auditTabHref(basePath, { accountId, action }));
      }, 0);
      return () => window.clearTimeout(timer);
    }
    if (preview) return;
    const timer = window.setTimeout(() => void load(), 0);
    return () => window.clearTimeout(timer);
  }, [accountId, action, basePath, hasInvalidFilter, load, preview, router]);

  async function loadMore() {
    if (!data?.nextCursor || busy || preview) return;
    setBusy(true);
    setError("");
    try {
      const next = await fetchEvents(data.nextCursor);
      setData((current) => current ? mergeAuditPages(current, next) : next);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "More audit history could not be loaded.");
    } finally {
      setBusy(false);
    }
  }

  function applyActionFilter(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmed = actionInput.trim();
    if (trimmed && !AUDIT_ACTION_FILTER.test(trimmed)) {
      setActionInputError("Use lowercase letters, digits, periods, underscores, colons, or hyphens only.");
      return;
    }
    setActionInputError("");
    router.push(auditTabHref(basePath, { accountId, action: trimmed || null }));
  }

  function clearFilters() {
    setActionInputError("");
    router.push(auditTabHref(basePath));
  }

  const events = activeData?.events ?? EMPTY_EVENTS;

  const filterSummary = useMemo(() => {
    if (!accountId && !action) return null;
    const parts: string[] = [];
    if (accountId) parts.push(`account ${accountId.slice(0, 16)}…`);
    if (action) parts.push(`action “${auditActionLabel(action)}”`);
    return parts.join(" and ");
  }, [accountId, action]);

  return (
    <div className="space-y-5">
      <section className="admin-hero">
        <div className="flex flex-col justify-between gap-5 lg:flex-row lg:items-end">
          <div>
            <p className="admin-eyebrow">History</p>
            <h2 className="mt-2 text-3xl font-bold tracking-[-0.04em] text-[#27343d]">Audit</h2>
            <p className="mt-3 max-w-2xl text-base leading-7 text-[#606861]">
              Every Administrator lifecycle, access, and recovery change the server recorded, in order. Details shown here are exactly what the audit service returns; nothing sensitive is added or inferred.
            </p>
          </div>
          <div className="flex items-center gap-2 rounded-2xl border border-[#d7d0c5] bg-[#f4f1eb] px-4 py-3 text-sm font-semibold text-[#27343d]">
            <ShieldCheck className="size-5" aria-hidden="true" />
            <span>Read-only history</span>
          </div>
        </div>
      </section>

      {error && <Feedback kind="error" onDismiss={() => setError("")}>{error}{!data && <button type="button" onClick={() => void load()} className="ml-3 inline-flex min-h-9 items-center rounded-xl border border-current px-3 text-xs font-bold">Retry</button>}</Feedback>}

      <section className="admin-card">
        <div className="flex flex-col justify-between gap-3 border-b border-[#eeeeeb] pb-4 sm:flex-row sm:items-end">
          <div>
            <h3 className="text-base font-bold">Filters</h3>
            <p className="mt-1 text-sm leading-6 text-[#5d6671]">{filterSummary ? `Showing events for ${filterSummary}.` : "Showing every recorded event."}</p>
          </div>
          {accountId && <Link href={auditTabHref(basePath, { action })} className={buttonSecondary}>Clear account filter</Link>}
        </div>
        <form className="mt-4 flex flex-col gap-2 sm:flex-row sm:items-end" onSubmit={applyActionFilter}>
          <label className="flex-1 text-sm font-bold" htmlFor="audit-action-filter">
            Action code
            <span className="mt-1 block text-xs font-normal leading-5 text-[#5d6671]">Example: admin.account_lifecycle.suspend. Leave blank to show every action.</span>
            <input
              id="audit-action-filter"
              value={actionInput}
              onChange={(event) => { setActionInput(event.target.value); setActionInputError(""); }}
              placeholder="admin.account_lifecycle.suspend"
              className={`${fieldClass} mt-2 font-normal`}
            />
          </label>
          <div className="flex gap-2">
            <button type="submit" disabled={loading} className={buttonPrimary}>Apply filter</button>
            {(accountId || action) && <button type="button" onClick={clearFilters} className={buttonSecondary}>Clear all</button>}
          </div>
        </form>
        {actionInputError && <p role="alert" className="mt-2 text-sm font-semibold text-rose-800">{actionInputError}</p>}
      </section>

      <section className="admin-card">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#e6ebf0] pb-3">
          <p className="text-sm font-semibold text-[#536173]" aria-live="polite">{activeData ? `${events.length} events shown` : "Audit history"}</p>
        </div>
        {loading ? (
          <p role="status" className="flex items-center gap-2 p-5 text-sm font-semibold"><LoaderCircle className="size-4 animate-spin" aria-hidden="true" />Loading audit history…</p>
        ) : events.length === 0 ? (
          <div className="mt-4"><EmptyState title="No audit events match this view" body="Either nothing has been recorded yet, or the current filters exclude every event. No event was invented to fill this view." /></div>
        ) : (
          <ul className="mt-2 divide-y divide-[#e9edf1]">
            {events.map((event) => {
              const beforeFields = auditDetailFields(event.before);
              const afterFields = auditDetailFields(event.after);
              return (
                <li key={event.id} className="py-4">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="flex items-start gap-3">
                      <span aria-hidden="true" className="mt-0.5 grid size-9 shrink-0 place-items-center rounded-2xl bg-[#f3e3dc] text-[#7f3929]"><History className="size-4" aria-hidden="true" /></span>
                      <div>
                        <p className="text-sm font-bold text-[#27343d]">{auditActionLabel(event.action)}</p>
                        <p className="mt-1 text-xs text-[#667486]">{event.resourceType} · {event.resourceId}</p>
                      </div>
                    </div>
                    <p className="text-xs font-semibold text-[#606861]">{auditTimestamp(event.createdAt)}</p>
                  </div>
                  <p className="mt-2 text-xs text-[#667486]">Actor: {event.actorUserId}</p>
                  {(beforeFields.length > 0 || afterFields.length > 0) && (
                    <dl className="mt-3 grid gap-3 sm:grid-cols-2">
                      {beforeFields.length > 0 && (
                        <div className="rounded-2xl border border-[#e4e5e2] bg-[#fbfbfa] p-3">
                          <dt className="text-xs font-bold uppercase tracking-[0.08em] text-[#606861]">Before</dt>
                          <dd className="mt-1 space-y-1 text-xs leading-5 text-[#606861]">{beforeFields.map((field) => <div key={field.key}><span className="font-semibold text-[#27343d]">{field.key}:</span> {field.value}</div>)}</dd>
                        </div>
                      )}
                      {afterFields.length > 0 && (
                        <div className="rounded-2xl border border-[#e4e5e2] bg-[#fbfbfa] p-3">
                          <dt className="text-xs font-bold uppercase tracking-[0.08em] text-[#606861]">After</dt>
                          <dd className="mt-1 space-y-1 text-xs leading-5 text-[#606861]">{afterFields.map((field) => <div key={field.key}><span className="font-semibold text-[#27343d]">{field.key}:</span> {field.value}</div>)}</dd>
                        </div>
                      )}
                    </dl>
                  )}
                </li>
              );
            })}
          </ul>
        )}
        {activeData?.nextCursor && <div className="mt-5 flex justify-center"><button type="button" disabled={busy} onClick={() => void loadMore()} className={buttonSecondary}>{busy ? "Loading…" : "Load more events"}</button></div>}
      </section>
    </div>
  );
}
