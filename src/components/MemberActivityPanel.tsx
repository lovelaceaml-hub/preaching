"use client";

import { ArrowLeft, Clock3, History, LoaderCircle, ShieldCheck } from "lucide-react";
import { useCallback, useEffect, useId, useState } from "react";
import { buttonSecondary, EmptyState, Feedback, StatusBadge } from "./partner/manage/ui";
import {
  fetchSupportMemberActivity,
  fetchSupportModuleAccess,
  type SupportModuleAccessItem,
} from "@/lib/partner/support-mode-client";
import type { SupportTimestamp } from "./partner/manage/SupportModePanel";

export type MemberActivityStatus = "active" | "ended" | "expired" | "revoked";

export interface MemberActivityEntry {
  administratorDisplayName: string;
  reason: string;
  startedAt: SupportTimestamp;
  endedAt?: SupportTimestamp | null;
  expiresAt?: SupportTimestamp | null;
  status: MemberActivityStatus;
}

export interface MemberActivityPanelProps {
  entries: readonly MemberActivityEntry[];
  memberDisplayName?: string;
  loading?: boolean;
  error?: string | null;
  onRetry?: () => void | Promise<void>;
  titleLevel?: "h1" | "h2";
}

function initialsFor(name: string) {
  return name.trim().split(/\s+/).filter(Boolean).slice(0, 2).map((part) => part[0]).join("").toUpperCase() || "A";
}

function formatSupportDateTime(timestamp: SupportTimestamp) {
  const date = new Date(timestamp.iso);
  if (Number.isNaN(date.getTime())) return `${timestamp.iso} (${timestamp.timeZone})`;

  try {
    return `${new Intl.DateTimeFormat("en-US", {
      year: "numeric",
      month: "short",
      day: "numeric",
      hour: "numeric",
      minute: "2-digit",
      timeZone: timestamp.timeZone,
      timeZoneName: "short",
    }).format(date)} (${timestamp.timeZone})`;
  } catch {
    return `${timestamp.iso} (${timestamp.timeZone})`;
  }
}

function DateField({ label, value }: { label: string; value: SupportTimestamp }) {
  return <div className="min-w-0"><dt className="text-xs font-bold uppercase tracking-[0.08em] text-[#606861]">{label}</dt><dd className="mt-1 break-words text-sm leading-6 text-[#27343d] tabular-nums">{formatSupportDateTime(value)}</dd></div>;
}

function ActivityList({ entries }: { entries: readonly MemberActivityEntry[] }) {
  return (
    <ol className="divide-y divide-[#e6ebf0]" aria-label="Support activity records">
      {entries.map((entry, index) => {
        const titleId = `support-activity-${index}-title`;
        const hasEndBoundary = Boolean(entry.endedAt || entry.expiresAt);
        return (
          <li key={`${entry.administratorDisplayName}-${entry.startedAt.iso}-${index}`} className="py-5 first:pt-0 last:pb-0">
            <article aria-labelledby={titleId} className="space-y-4">
              <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                <div className="flex min-w-0 items-start gap-3">
                  <span className="grid size-11 shrink-0 place-items-center rounded-2xl bg-[#f3e3dc] text-sm font-extrabold text-[#7f3929]" aria-hidden="true">{initialsFor(entry.administratorDisplayName)}</span>
                  <div className="min-w-0">
                    <p className="text-xs font-bold uppercase tracking-[0.08em] text-[#606861]">Administrator support</p>
                    <h2 id={titleId} className="mt-1 break-words text-base font-bold text-[#27343d]">{entry.administratorDisplayName}</h2>
                  </div>
                </div>
                <StatusBadge status={entry.status} />
              </div>

              <dl className="grid gap-4 rounded-2xl border border-[#e6ebf0] bg-[#fbfbfa] p-4 sm:grid-cols-2">
                <DateField label="Started" value={entry.startedAt} />
                {entry.endedAt ? <DateField label="Ended" value={entry.endedAt} /> : entry.expiresAt ? <DateField label="Expires" value={entry.expiresAt} /> : <div className="min-w-0"><dt className="text-xs font-bold uppercase tracking-[0.08em] text-[#606861]">End or expiry</dt><dd className="mt-1 text-sm leading-6 text-[#606861]">Not available</dd></div>}
                {entry.endedAt && entry.expiresAt && <DateField label="Expiry boundary" value={entry.expiresAt} />}
                <div className="min-w-0 sm:col-span-2"><dt className="text-xs font-bold uppercase tracking-[0.08em] text-[#606861]">Reason</dt><dd className="mt-1 whitespace-pre-wrap break-words text-sm leading-6 text-[#27343d]">{entry.reason.trim() || "No reason recorded"}</dd></div>
              </dl>
              {!hasEndBoundary && <p className="text-sm leading-6 text-[#606861]">The server did not return an end or expiry boundary for this record.</p>}
            </article>
          </li>
        );
      })}
    </ol>
  );
}

export function MemberActivityPanel({
  entries,
  memberDisplayName,
  loading = false,
  error = null,
  onRetry,
  titleLevel = "h2",
}: MemberActivityPanelProps) {
  const titleId = useId();
  const descriptionId = useId();
  const PageTitle = titleLevel === "h1" ? "h1" : "h2";

  return (
    <section className="admin-card" aria-labelledby={titleId} aria-describedby={descriptionId}>
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0">
          <p className="admin-eyebrow">Account history</p>
          <PageTitle id={titleId} className="mt-2 flex items-center gap-2 text-2xl font-bold tracking-[-0.03em] text-[#27343d]"><History className="size-6 shrink-0 text-[#8f5844]" aria-hidden="true" />Support activity</PageTitle>
          <p id={descriptionId} className="mt-2 max-w-2xl text-base leading-7 text-[#606861]">{memberDisplayName ? `Read-only support records for ${memberDisplayName}.` : "Read-only support records for this account."} Administrator identity, reason, timing, and status are shown. Credentials, tokens, internal identifiers, and network details are never shown.</p>
        </div>
        <span className="inline-flex min-h-11 shrink-0 items-center gap-2 rounded-2xl border border-[#bcd8d1] bg-[#e5eee9] px-3.5 py-2.5 text-sm font-bold text-[#27665d]"><ShieldCheck className="size-4" aria-hidden="true" />Read only</span>
      </div>

      <div className="mt-5">
        {loading ? (
          <div role="status" aria-live="polite" className="flex items-center gap-3 rounded-2xl border border-[#e6ebf0] bg-white p-5 text-sm font-semibold text-[#536173]"><LoaderCircle className="size-5 animate-spin" aria-hidden="true" />Loading support activity</div>
        ) : error ? (
          <div className="space-y-3"><Feedback kind="error">{error}</Feedback>{onRetry && <button type="button" onClick={() => void onRetry()} className={buttonSecondary}>Try again</button>}</div>
        ) : entries.length === 0 ? (
          <EmptyState title="No support activity yet" body="When an Administrator starts a read-only support session, its reason and timing will appear here. No support session is active now." />
        ) : (
          <ActivityList entries={entries} />
        )}
      </div>

      {!loading && !error && entries.length > 0 && <p className="mt-5 flex items-start gap-2 border-t border-[#e6ebf0] pt-4 text-sm leading-6 text-[#606861]"><Clock3 className="mt-0.5 size-4 shrink-0 text-[#8f5844]" aria-hidden="true" />Times include the source timezone so the session boundary stays clear.</p>}
    </section>
  );
}

export function MemberActivityFacadeView({
  backHref = "/",
  asMain = true,
}: {
  backHref?: string;
  /**
   * The home page ("/") has no other `<main id="main-content">` landmark
   * when this view is what renders, so it must supply one. The account page
   * ("/me") is already wrapped in the shell's own `<main id="main-content">`;
   * a second nested `<main>` there is an unlabeled duplicate landmark, an
   * accessibility violation. Pass `false` from any caller already inside a
   * main landmark.
   */
  asMain?: boolean;
}) {
  const [entries, setEntries] = useState<readonly MemberActivityEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadActivity = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const items = await fetchSupportMemberActivity();
      setEntries(items);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Support activity could not be loaded.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    fetchSupportMemberActivity()
      .then((items) => {
        if (active) setEntries(items);
      })
      .catch((err) => {
        if (active) setError(err instanceof Error ? err.message : "Support activity could not be loaded.");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const Landmark = asMain ? "main" : "div";
  return (
    <Landmark
      id={asMain ? "main-content" : undefined}
      className="min-h-screen bg-[#f4f1eb] px-5 py-8 text-[#27343d]"
    >
      <div className="mx-auto max-w-3xl space-y-6">
        <a
          href={backHref}
          onClick={(event) => {
            event.preventDefault();
            window.location.href = backHref;
          }}
          className="inline-flex min-h-11 items-center gap-2 text-sm font-bold text-[#8f3c28] hover:underline"
        >
          <ArrowLeft className="size-4" aria-hidden="true" />
          Back
        </a>
        <MemberActivityPanel
          entries={entries}
          loading={loading}
          error={error}
          onRetry={loadActivity}
          titleLevel="h1"
        />
      </div>
    </Landmark>
  );
}

export function MemberModuleAccessFacadeView({
  backHref = "/",
  asMain = true,
}: {
  backHref?: string;
  /** See the matching note on `MemberActivityFacadeView`. */
  asMain?: boolean;
}) {
  const [modules, setModules] = useState<readonly SupportModuleAccessItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadModules = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const list = await fetchSupportModuleAccess();
      setModules(list);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Module access could not be loaded.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    fetchSupportModuleAccess()
      .then((list) => {
        if (active) setModules(list);
      })
      .catch((err) => {
        if (active) setError(err instanceof Error ? err.message : "Module access could not be loaded.");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const Landmark = asMain ? "main" : "div";
  return (
    <Landmark
      id={asMain ? "main-content" : undefined}
      className="min-h-screen bg-[#f4f1eb] px-5 py-8 text-[#27343d]"
    >
      <div className="mx-auto max-w-3xl space-y-6">
        <a
          href={backHref}
          onClick={(event) => {
            event.preventDefault();
            window.location.href = backHref;
          }}
          className="inline-flex min-h-11 items-center gap-2 text-sm font-bold text-[#8f3c28] hover:underline"
        >
          <ArrowLeft className="size-4" aria-hidden="true" />
          Back
        </a>
        <section className="rounded-[24px] border border-[#d7d0c5] bg-white p-6 shadow-sm sm:p-8" aria-labelledby="module-access-title">
          <p className="text-xs font-bold uppercase tracking-[0.14em] text-[#8f5844]">Access policy</p>
          <h1 id="module-access-title" className="mt-2 text-2xl font-bold tracking-tight text-[#27343d]">Module access explanation</h1>
          <p className="mt-2 text-sm leading-6 text-[#606861]">
            Module access is governed by your congregation placement, active role, and system feature flags. In support mode, module links direct here so you can review access criteria without performing unintended changes.
          </p>
          <div className="mt-6">
            {loading ? (
              <div role="status" className="flex items-center gap-3 rounded-2xl border border-[#e6ebf0] bg-[#faf8f4] p-5 text-sm font-semibold text-[#536173]">
                <LoaderCircle className="size-5 animate-spin" aria-hidden="true" />
                Loading module access policy
              </div>
            ) : error ? (
              <div className="rounded-2xl border border-[#e5b8ae] bg-[#fff1ee] p-4 text-sm text-[#862f22]">
                <p>{error}</p>
                <button type="button" onClick={() => void loadModules()} className="mt-3 rounded-xl bg-[#862f22] px-4 py-2 font-bold text-white">Try again</button>
              </div>
            ) : modules.length === 0 ? (
              <p className="text-sm text-[#606861]">No module access records found.</p>
            ) : (
              <ul className="divide-y divide-[#eee9e2] rounded-2xl border border-[#eee9e2]">
                {modules.map((item) => (
                  <li key={item.moduleKey} className="p-4 sm:p-5">
                    <div className="flex items-center justify-between gap-4">
                      <h2 className="text-base font-bold text-[#27343d]">{item.displayName}</h2>
                      <span className={`inline-flex items-center rounded-xl px-2.5 py-1 text-xs font-bold ${item.available ? "bg-[#e4efea] text-[#27665d]" : "bg-[#f4ebe8] text-[#8f3c28]"}`}>
                        {item.available ? "Accessible" : "Restricted or pending"}
                      </span>
                    </div>
                    <p className="mt-2 text-sm leading-6 text-[#606861]">{item.explanation}</p>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </section>
      </div>
    </Landmark>
  );
}
