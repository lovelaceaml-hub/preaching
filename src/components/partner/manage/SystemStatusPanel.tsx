import {
  Activity,
  CircleAlert,
  CircleCheck,
  CircleHelp,
  CircleX,
  Clock3,
  Database,
  RefreshCw,
  TriangleAlert,
  type LucideIcon,
} from "lucide-react";
import type {
  ActionableSystemError,
  FlagStatus,
  SafeCount,
  ScheduleAuthority,
  SystemStatusData,
  SystemStatusFreshness,
  SystemStatusPhase,
} from "./types";

export type {
  ActionableSystemError,
  FlagStatus,
  SafeCount,
  ScheduleAuthority,
  SystemStatusData,
  SystemStatusFreshness,
  SystemStatusPhase,
};

export interface SystemStatusPanelProps {
  status?: SystemStatusData | null;
  phase?: SystemStatusPhase;
  loading?: boolean;
  error?: string | null;
  onRetry?: () => void;
  titleLevel?: "h1" | "h2";
}

type FreshnessTone = {
  label: string;
  description: string;
  icon: LucideIcon;
  iconClass: string;
  surfaceClass: string;
};

const FRESHNESS_TONES: Record<SystemStatusFreshness, FreshnessTone> = {
  current: {
    label: "Current",
    description: "The latest accepted operations state is available.",
    icon: CircleCheck,
    iconClass: "text-[#347e72]",
    surfaceClass: "border-[#bcd8d1] bg-[#e5eee9] text-[#27665d]",
  },
  stale: {
    label: "Stale",
    description: "The last accepted state needs a fresh update.",
    icon: CircleAlert,
    iconClass: "text-[#8b6514]",
    surfaceClass: "border-[#e6cf91] bg-[#fff8e4] text-[#73570f]",
  },
  unknown: {
    label: "Unknown",
    description: "No verified runtime state is available yet.",
    icon: CircleHelp,
    iconClass: "text-[#68727b]",
    surfaceClass: "border-[#d7d0c5] bg-[#f4f1eb] text-[#606861]",
  },
  unavailable: {
    label: "Unavailable",
    description: "This source is not available to the operations view.",
    icon: CircleX,
    iconClass: "text-[#8f3526]",
    surfaceClass: "border-[#e2bcb0] bg-[#fff1ed] text-[#8f3526]",
  },
  "not-configured": {
    label: "Not configured",
    description: "A matching operations configuration has not shipped.",
    icon: CircleHelp,
    iconClass: "text-[#68727b]",
    surfaceClass: "border-[#d7d0c5] bg-[#f4f1eb] text-[#606861]",
  },
};

function formatFreshness(value: SystemStatusFreshness | undefined, fallback: SystemStatusFreshness): FreshnessTone {
  return FRESHNESS_TONES[value ?? fallback];
}

function safeDisplay(value: string | null | undefined, fallback: string): string {
  return value?.trim() || fallback;
}

function countDisplay(value: SafeCount | null | undefined): string {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? String(value) : "Not measured";
}

function formatAuthority(authority?: ScheduleAuthority): string {
  if (authority === "firebase") return "Firebase Firestore";
  if (authority === "vercel") return "LV Zion server";
  return "Unknown";
}

function formatFlagStatus(status?: FlagStatus): { label: string; toneClass: string } {
  if (status === "on") return { label: "On", toneClass: "text-[#27665d]" };
  if (status === "off") return { label: "Off", toneClass: "text-[#606861]" };
  return { label: "Not configured", toneClass: "text-[#73570f]" };
}

function FreshnessBadge({ freshness, fallback = "unknown" }: { freshness?: SystemStatusFreshness; fallback?: SystemStatusFreshness }) {
  const tone = formatFreshness(freshness, fallback);
  const Icon = tone.icon;
  return (
    <span className={`inline-flex min-h-8 items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-bold ${tone.surfaceClass}`}>
      <Icon className="size-4" aria-hidden="true" />
      <span>{tone.label}</span>
    </span>
  );
}

function FreshnessRow({ label, freshness, fallback }: { label: string; freshness?: SystemStatusFreshness; fallback: SystemStatusFreshness }) {
  const tone = formatFreshness(freshness, fallback);
  const Icon = tone.icon;
  return (
    <div role="listitem" className="flex min-w-0 items-start gap-3 rounded-2xl border border-[#e5dfd5] bg-[#fffdf9] p-3.5">
      <Icon className={`mt-0.5 size-5 shrink-0 ${tone.iconClass}`} aria-hidden="true" />
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-sm font-bold text-[#27343d]">{label}</p>
          <p className={`text-sm font-bold ${tone.iconClass}`}>{tone.label}</p>
        </div>
        <p className="mt-1 text-xs leading-5 text-[#606861]">{tone.description}</p>
      </div>
    </div>
  );
}

function StatusLoadingState({ titleLevel }: { titleLevel: "h1" | "h2" }) {
  const PageTitle = titleLevel === "h1" ? "h1" : "h2";
  return (
    <section className="admin-card" aria-busy="true" aria-label="Loading system status">
      <PageTitle className="sr-only">System status</PageTitle>
      <div className="animate-pulse space-y-4">
        <div className="h-5 w-32 rounded-full bg-[#eeece5]" />
        <div className="h-9 w-56 rounded-xl bg-[#eeece5]" />
        <div className="h-4 max-w-xl rounded-full bg-[#eeece5]" />
        <div className="grid gap-3 pt-2 sm:grid-cols-2">
          {["source", "freshness", "mapping", "correction"].map((item) => <div key={item} className="h-24 rounded-2xl bg-[#f4f1eb]" />)}
        </div>
      </div>
      <span className="sr-only">Loading system status</span>
    </section>
  );
}

function StatusErrorState({ message, onRetry, titleLevel }: { message: string; onRetry?: () => void; titleLevel: "h1" | "h2" }) {
  const PageTitle = titleLevel === "h1" ? "h1" : "h2";
  return (
    <section className="admin-card border-[#e2bcb0] bg-[#fff8f4]" role="alert">
      <div className="flex items-start gap-3">
        <TriangleAlert className="mt-0.5 size-5 shrink-0 text-[#8f3526]" aria-hidden="true" />
        <div className="min-w-0 flex-1">
          <PageTitle className="text-lg font-bold text-[#6f2f24]">System status needs attention</PageTitle>
          <p className="mt-2 text-sm leading-6 text-[#7f3929]">{message}</p>
          {onRetry ? (
            <button type="button" onClick={onRetry} className="mt-4 inline-flex min-h-11 items-center justify-center gap-2 rounded-2xl bg-[#7f3929] px-4 py-2.5 text-sm font-bold text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#7f3929] focus-visible:ring-offset-2">
              <RefreshCw className="size-4" aria-hidden="true" />
              Retry status
            </button>
          ) : <p className="mt-3 text-sm font-semibold text-[#7f3929]">Retry is not available from this view.</p>}
        </div>
      </div>
    </section>
  );
}

function StatusEmptyState({ onRetry, titleLevel }: { onRetry?: () => void; titleLevel: "h1" | "h2" }) {
  const PageTitle = titleLevel === "h1" ? "h1" : "h2";
  return (
    <section className="admin-card text-center">
      <span className="mx-auto grid size-11 place-items-center rounded-2xl bg-[#f4f1eb] text-[#606861]"><Database className="size-5" aria-hidden="true" /></span>
      <PageTitle className="mt-4 text-xl font-bold text-[#27343d]">System status is not configured</PageTitle>
      <p className="mx-auto mt-2 max-w-xl text-sm leading-6 text-[#606861]">There is no verified operations snapshot to display yet. The safe Administrator shell remains available.</p>
      {onRetry && <button type="button" onClick={onRetry} className="mt-5 inline-flex min-h-11 items-center justify-center gap-2 rounded-2xl border border-[#dedfdc] bg-white px-4 py-2.5 text-sm font-bold text-[#444c57] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#8f5844] focus-visible:ring-offset-2"><RefreshCw className="size-4" aria-hidden="true" />Try again</button>}
    </section>
  );
}

export function SystemStatusPanel({ status, phase = "pre-sync", loading = false, error, onRetry, titleLevel = "h2" }: SystemStatusPanelProps) {
  if (loading) return <StatusLoadingState titleLevel={titleLevel} />;
  if (error) return <StatusErrorState message={error} onRetry={onRetry} titleLevel={titleLevel} />;
  if (!status) return <StatusEmptyState onRetry={onRetry} titleLevel={titleLevel} />;

  const PageTitle = titleLevel === "h1" ? "h1" : "h2";

  const isPreSync = phase === "pre-sync";
  const overallValue: SystemStatusFreshness = isPreSync ? "unknown" : status.freshness ?? "unknown";
  const syncValue: SystemStatusFreshness = isPreSync ? "unknown" : status.syncFreshness ?? "unknown";
  const mappingValue: SystemStatusFreshness = isPreSync ? "not-configured" : status.mappingFreshness ?? "not-configured";
  const correctionValue: SystemStatusFreshness = isPreSync ? "not-configured" : status.correctionFreshness ?? "not-configured";

  const actionableErrors: readonly ActionableSystemError[] =
    status.actionableErrors && status.actionableErrors.length > 0
      ? status.actionableErrors
      : status.error
        ? [{ message: status.error, nextStep: "Review operations documentation and retry." }]
        : [];

  return (
    <div className="space-y-5">
      <section className="admin-hero">
        <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-start">
          <div>
            <p className="admin-eyebrow">Operations ledger</p>
            <PageTitle className="mt-2 text-3xl font-bold tracking-[-0.04em] text-[#27343d]">System status</PageTitle>
            <p className="mt-3 max-w-2xl text-base leading-7 text-[#606861]">A safe summary of schedule operations, mapping work, and field-level corrections. This view contains aggregate status only.</p>
          </div>
          <div className="flex items-center gap-2 rounded-2xl border border-[#d7d0c5] bg-[#f4f1eb] px-3.5 py-2.5 text-sm font-semibold text-[#606861]">
            <Activity className="size-4" aria-hidden="true" />
            <span>Display only</span>
          </div>
        </div>
      </section>

      <section aria-label="Operations source summary" className="grid gap-4 lg:grid-cols-[minmax(0,1.35fr)_minmax(220px,0.65fr)]">
        <div className="admin-card">
          <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-start">
            <div className="min-w-0">
              <p className="admin-eyebrow">Source</p>
              <p className="mt-2 break-words text-lg font-bold text-[#27343d]">{safeDisplay(status.source, "Not configured")}</p>
              <p className="mt-2 text-sm leading-6 text-[#606861]">Last update: <strong className="text-[#27343d]">{isPreSync ? "Not configured" : safeDisplay(status.lastUpdated, "Not configured")}</strong></p>
            </div>
            <FreshnessBadge freshness={overallValue} />
          </div>
          {isPreSync && <p className="mt-4 rounded-2xl border border-[#d7d0c5] bg-[#f4f1eb] p-3.5 text-sm leading-6 text-[#606861]">Worship sync has not been configured in this pre-sync view. Freshness is <strong>Unknown</strong>, and mapping plus correction freshness are <strong>Not configured</strong>.</p>}
        </div>
        <div className="admin-card">
          <p className="admin-eyebrow">Aggregate review</p>
          <div role="list" className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-1">
            <div role="listitem" className="rounded-2xl bg-[#f4f1eb] p-3.5"><p className="text-sm font-semibold text-[#606861]">Unresolved mappings</p><p className="mt-1 text-2xl font-bold text-[#27343d]">{countDisplay(status.unresolvedMappings)}</p></div>
            <div role="listitem" className="rounded-2xl bg-[#f4f1eb] p-3.5"><p className="text-sm font-semibold text-[#606861]">Field-level corrections</p><p className="mt-1 text-2xl font-bold text-[#27343d]">{countDisplay(status.fieldCorrections)}</p></div>
          </div>
        </div>
      </section>

      <section className="admin-card" aria-labelledby="status-freshness-title">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <p className="admin-eyebrow">Freshness by operation</p>
            <h3 id="status-freshness-title" className="mt-2 text-xl font-bold text-[#27343d]">Read the state before acting</h3>
          </div>
          <Clock3 className="size-5 text-[#606861]" aria-hidden="true" />
        </div>
        <div role="list" className="mt-4 grid gap-3 sm:grid-cols-2">
          <FreshnessRow label="Overall operations" freshness={overallValue} fallback="unknown" />
          <FreshnessRow label="Worship sync" freshness={syncValue} fallback="unknown" />
          <FreshnessRow label="Mapping freshness" freshness={mappingValue} fallback="not-configured" />
          <FreshnessRow label="Correction freshness" freshness={correctionValue} fallback="not-configured" />
        </div>
      </section>

      <section className="admin-card" aria-labelledby="platform-details-title">
        <h3 id="platform-details-title" className="text-xl font-bold text-[#27343d]">Platform details</h3>
        <div role="list" className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div role="listitem" className="rounded-2xl bg-[#f4f1eb] p-3.5">
            <p className="text-xs font-bold uppercase tracking-wider text-[#606861]">Schedule authority</p>
            <p className="mt-1 text-base font-bold text-[#27343d]">{formatAuthority(status.scheduleAuthority)}</p>
          </div>
          <div role="listitem" className="rounded-2xl bg-[#f4f1eb] p-3.5">
            <p className="text-xs font-bold uppercase tracking-wider text-[#606861]">Database schema version</p>
            <p className="mt-1 text-base font-bold text-[#27343d]">{status.schemaVersion ?? "Not configured"}</p>
          </div>
          <div role="listitem" className="rounded-2xl bg-[#f4f1eb] p-3.5">
            <p className="text-xs font-bold uppercase tracking-wider text-[#606861]">Migration count</p>
            <p className="mt-1 text-base font-bold text-[#27343d]">
              {status.migrationCount !== undefined && status.migrationCount !== null
                ? `${status.migrationCount} migrations`
                : "Not configured"}
            </p>
          </div>
          <div role="listitem" className="rounded-2xl bg-[#f4f1eb] p-3.5">
            <p className="text-xs font-bold uppercase tracking-wider text-[#606861]">Inventory digest</p>
            <p className="mt-1 break-all font-mono text-xs text-[#27343d]">
              {status.inventoryDigest ? `${status.inventoryDigest.slice(0, 16)}...` : "Not configured"}
            </p>
          </div>
        </div>
        {status.featureFlags && Object.keys(status.featureFlags).length > 0 && (
          <div className="mt-5 border-t border-[#e5dfd5] pt-4">
            <h4 className="text-sm font-bold text-[#27343d]">Feature flags</h4>
            <div role="list" className="mt-3 grid gap-2 sm:grid-cols-2">
              {Object.entries(status.featureFlags).map(([flag, flagStatus]) => {
                const { label, toneClass } = formatFlagStatus(flagStatus);
                return (
                  <div
                    key={flag}
                    role="listitem"
                    className="flex items-center justify-between rounded-xl bg-[#f4f1eb] px-3.5 py-2 text-xs"
                  >
                    <span className="font-mono text-[#444c57]">{flag}</span>
                    <span className={`font-bold ${toneClass}`}>{label}</span>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </section>

      {actionableErrors.length > 0 && (
        <section aria-labelledby="actionable-errors-title" className="admin-card border-[#e2bcb0] bg-[#fff8f4]" role="alert">
          <div className="flex items-start gap-3">
            <TriangleAlert className="mt-0.5 size-5 shrink-0 text-[#8f3526]" aria-hidden="true" />
            <div className="min-w-0 flex-1">
              <h3 id="actionable-errors-title" className="text-lg font-bold text-[#6f2f24]">Actionable errors</h3>
              <p className="mt-1 text-sm text-[#7f3929]">The following operational items require attention:</p>
              <ul role="list" className="mt-3 space-y-3">
                {actionableErrors.map((errItem, index) => (
                  <li key={index} className="rounded-xl border border-[#ecd5cb] bg-white p-3.5">
                    <p className="text-sm font-bold text-[#6f2f24]">{errItem.message}</p>
                    <p className="mt-1 text-xs leading-5 text-[#606861]">
                      <strong className="text-[#27343d]">Next step:</strong> {errItem.nextStep || "Review operations documentation and retry."}
                    </p>
                  </li>
                ))}
              </ul>
              {onRetry ? (
                <button
                  type="button"
                  onClick={onRetry}
                  className="mt-4 inline-flex min-h-11 items-center justify-center gap-2 rounded-2xl bg-[#7f3929] px-4 py-2.5 text-sm font-bold text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#7f3929] focus-visible:ring-offset-2"
                >
                  <RefreshCw className="size-4" aria-hidden="true" />
                  Retry status
                </button>
              ) : (
                <p className="mt-3 text-sm font-semibold text-[#7f3929]">Retry is not available from this view.</p>
              )}
            </div>
          </div>
        </section>
      )}

      <section className="flex items-start gap-3 rounded-[20px] border border-[#d7d0c5] bg-[#f4f1eb] p-4 text-sm leading-6 text-[#606861]">
        <CircleHelp className="mt-0.5 size-5 shrink-0" aria-hidden="true" />
        <p><strong className="text-[#27343d]">No automatic correction happens here.</strong> Mapping and field-level correction counts identify work for the protected operations flow. They do not grant access or change schedule data.</p>
      </section>
    </div>
  );
}
