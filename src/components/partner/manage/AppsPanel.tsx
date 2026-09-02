import {
  ArrowUpRight,
  CalendarDays,
  CircleAlert,
  CircleCheck,
  CircleHelp,
  CircleX,
  DoorOpen,
  LockKeyhole,
  RefreshCw,
  ShieldCheck,
  type LucideIcon,
} from "lucide-react";

export type AppId = "account-access" | "worship-duty" | "study-rooms" | "preaching";
export type AppStatus = "current" | "stale" | "unknown" | "unavailable" | "not-configured" | "coming-soon";

/**
 * Safe, display-only data for one member-facing app. The panel never turns
 * `onOpen` or `onActivate` into authority. The parent owns those actions and
 * may omit them for a read-only view.
 */
export interface AppStatusRecord {
  id: AppId;
  name?: string;
  description?: string;
  status?: AppStatus;
  source?: string | null;
  lastUpdated?: string | null;
  registryCode?: string | null;
  onOpen?: () => void;
  onActivate?: () => void;
}

export interface AppsPanelProps {
  apps?: readonly AppStatusRecord[];
  loading?: boolean;
  error?: string | null;
  onRetry?: () => void;
  titleLevel?: "h1" | "h2";
}

type StatusTone = {
  label: string;
  description: string;
  icon: LucideIcon;
  iconClass: string;
  badgeClass: string;
};

const STATUS_TONES: Record<AppStatus, StatusTone> = {
  current: {
    label: "Current",
    description: "The latest known service state is available.",
    icon: CircleCheck,
    iconClass: "text-[#347e72]",
    badgeClass: "border-[#bcd8d1] bg-[#e5eee9] text-[#27665d]",
  },
  stale: {
    label: "Stale",
    description: "The last known state needs a fresh update.",
    icon: CircleAlert,
    iconClass: "text-[#8b6514]",
    badgeClass: "border-[#e6cf91] bg-[#fff8e4] text-[#73570f]",
  },
  unknown: {
    label: "Unknown",
    description: "No verified runtime state is available yet.",
    icon: CircleHelp,
    iconClass: "text-[#68727b]",
    badgeClass: "border-[#d7d0c5] bg-[#f4f1eb] text-[#606861]",
  },
  unavailable: {
    label: "Unavailable",
    description: "This operational view is not available here.",
    icon: CircleX,
    iconClass: "text-[#8f3526]",
    badgeClass: "border-[#e2bcb0] bg-[#fff1ed] text-[#8f3526]",
  },
  "not-configured": {
    label: "Not configured",
    description: "A matching operational configuration has not shipped.",
    icon: CircleHelp,
    iconClass: "text-[#68727b]",
    badgeClass: "border-[#d7d0c5] bg-[#f4f1eb] text-[#606861]",
  },
  "coming-soon": {
    label: "Coming soon",
    description: "This member app is closed until its release is ready.",
    icon: LockKeyhole,
    iconClass: "text-[#68727b]",
    badgeClass: "border-[#d7d0c5] bg-[#f4f1eb] text-[#606861]",
  },
};

const DEFAULT_APPS: readonly Required<Pick<AppStatusRecord, "id" | "name" | "description" | "status" | "source" | "lastUpdated">>[] = [
  {
    id: "account-access",
    name: "Account access",
    description: "Review account readiness and the access decisions made by the protected Administrator services.",
    status: "current",
    source: "LV Zion App server",
    lastUpdated: "Available from the protected session",
  },
  {
    id: "worship-duty",
    name: "Worship Duty",
    description: "The member schedule and duty service remain the transition source for Worship operations.",
    status: "unknown",
    source: "Worship operations provider",
    lastUpdated: "Not configured",
  },
  {
    id: "study-rooms",
    name: "Study Rooms",
    description: "The public member schedule remains read-only. Private operational status is separate.",
    status: "unavailable",
    source: "Study Rooms operations provider",
    lastUpdated: "Not configured",
  },
  {
    id: "preaching",
    name: "Preaching",
    description: "Preaching remains closed while its member app is prepared for a future release.",
    status: "coming-soon",
    source: "LV Zion App catalog",
    lastUpdated: "Not configured",
  },
];

const APP_ICONS: Record<AppId, LucideIcon> = {
  "account-access": ShieldCheck,
  "worship-duty": CalendarDays,
  "study-rooms": DoorOpen,
  preaching: LockKeyhole,
};

function mergeApps(apps: readonly AppStatusRecord[] | undefined): AppStatusRecord[] {
  return DEFAULT_APPS.map((defaultApp) => {
    const supplied = apps?.find((app) => app.id === defaultApp.id);
    return supplied ? { ...defaultApp, ...supplied } : defaultApp;
  });
}

function AppStatusBadge({ status }: { status: AppStatus }) {
  const tone = STATUS_TONES[status];
  const Icon = tone.icon;
  return (
    <span className={`inline-flex min-h-8 items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-bold ${tone.badgeClass}`}>
      <Icon className="size-4" aria-hidden="true" />
      <span>{tone.label}</span>
    </span>
  );
}

function AppsLoadingState({ titleLevel }: { titleLevel: "h1" | "h2" }) {
  const PageTitle = titleLevel === "h1" ? "h1" : "h2";
  return (
    <section className="admin-card" aria-busy="true" aria-label="Loading app status">
      <PageTitle className="sr-only">Member apps</PageTitle>
      <div className="animate-pulse space-y-4">
        <div className="h-5 w-40 rounded-full bg-[#eeece5]" />
        <div className="h-9 w-64 rounded-xl bg-[#eeece5]" />
        <div className="h-4 max-w-xl rounded-full bg-[#eeece5]" />
        <div className="grid gap-4 pt-2 sm:grid-cols-2">
          {["one", "two", "three", "four"].map((item) => <div key={item} className="h-56 rounded-[20px] bg-[#f4f1eb]" />)}
        </div>
      </div>
      <span className="sr-only">Loading app status</span>
    </section>
  );
}

function AppsErrorState({ message, onRetry, titleLevel }: { message: string; onRetry?: () => void; titleLevel: "h1" | "h2" }) {
  const PageTitle = titleLevel === "h1" ? "h1" : "h2";
  return (
    <section className="admin-card border-[#e2bcb0] bg-[#fff8f4]" role="alert">
      <div className="flex items-start gap-3">
        <CircleX className="mt-0.5 size-5 shrink-0 text-[#8f3526]" aria-hidden="true" />
        <div className="min-w-0 flex-1">
          <PageTitle className="text-lg font-bold text-[#6f2f24]">App status could not be loaded</PageTitle>
          <p className="mt-2 text-sm leading-6 text-[#7f3929]">{message}</p>
          {onRetry ? (
            <button type="button" onClick={onRetry} className="mt-4 inline-flex min-h-11 items-center justify-center gap-2 rounded-2xl bg-[#7f3929] px-4 py-2.5 text-sm font-bold text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#7f3929] focus-visible:ring-offset-2">
              <RefreshCw className="size-4" aria-hidden="true" />
              Try again
            </button>
          ) : <p className="mt-3 text-sm font-semibold text-[#7f3929]">Retry is not available from this view.</p>}
        </div>
      </div>
    </section>
  );
}

function AppsEmptyState({ onRetry, titleLevel }: { onRetry?: () => void; titleLevel: "h1" | "h2" }) {
  const PageTitle = titleLevel === "h1" ? "h1" : "h2";
  return (
    <section className="admin-card text-center">
      <span className="mx-auto grid size-11 place-items-center rounded-2xl bg-[#f4f1eb] text-[#606861]"><CircleHelp className="size-5" aria-hidden="true" /></span>
      <PageTitle className="mt-4 text-xl font-bold text-[#27343d]">No app status records yet</PageTitle>
      <p className="mx-auto mt-2 max-w-xl text-sm leading-6 text-[#606861]">The directory is ready, but no app status snapshot was supplied. Try again when the protected source is available.</p>
      {onRetry && <button type="button" onClick={onRetry} className="mt-5 inline-flex min-h-11 items-center justify-center gap-2 rounded-2xl border border-[#dedfdc] bg-white px-4 py-2.5 text-sm font-bold text-[#444c57] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#8f5844] focus-visible:ring-offset-2"><RefreshCw className="size-4" aria-hidden="true" />Try again</button>}
    </section>
  );
}

function ActivationPlaceholder({ app }: { app: AppStatusRecord }) {
  if (app.id === "preaching") return null;
  const hasRegistryCode = Boolean(app.registryCode?.trim());
  if (hasRegistryCode && app.onActivate) {
    return (
      <button type="button" onClick={app.onActivate} className="inline-flex min-h-11 items-center justify-center gap-2 rounded-2xl border border-[#c9856b] bg-white px-3.5 py-2.5 text-sm font-bold text-[#7f3929] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#7f3929] focus-visible:ring-offset-2">
        Activate app
        <ArrowUpRight className="size-4" aria-hidden="true" />
      </button>
    );
  }
  return (
    <div>
      <button type="button" disabled className="inline-flex min-h-11 items-center justify-center gap-2 rounded-2xl border border-[#dedfdc] bg-[#f4f1eb] px-3.5 py-2.5 text-sm font-bold text-[#5d6671] disabled:cursor-not-allowed disabled:opacity-100">
        Activation unavailable
      </button>
      <p className="mt-2 text-xs leading-5 text-[#5d6671]">Activation is disabled until a matching code registry entry exists.</p>
    </div>
  );
}

export function AppsPanel({ apps, loading = false, error, onRetry, titleLevel = "h2" }: AppsPanelProps) {
  const PageTitle = titleLevel === "h1" ? "h1" : "h2";
  if (loading) return <AppsLoadingState titleLevel={titleLevel} />;
  if (error) return <AppsErrorState message={error} onRetry={onRetry} titleLevel={titleLevel} />;
  if (apps && apps.length === 0) return <AppsEmptyState onRetry={onRetry} titleLevel={titleLevel} />;

  const resolvedApps = mergeApps(apps);
  return (
    <div className="space-y-5">
      <section className="admin-hero">
        <p className="admin-eyebrow">Platform directory</p>
        <div className="mt-2 flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
          <div>
            <PageTitle className="text-3xl font-bold tracking-[-0.04em] text-[#27343d]">Member apps</PageTitle>
            <p className="mt-3 max-w-2xl text-base leading-7 text-[#606861]">See which LV Zion member apps are available, what their status means, and where the latest state came from.</p>
          </div>
          <div className="inline-flex min-h-11 items-center gap-2 rounded-2xl border border-[#d7d0c5] bg-[#f4f1eb] px-3.5 py-2.5 text-sm font-semibold text-[#606861]">
            <ShieldCheck className="size-4" aria-hidden="true" />
            <span>Display only</span>
          </div>
        </div>
      </section>

      <section aria-label="LV Zion member apps" className="grid gap-4 sm:grid-cols-2">
        {resolvedApps.map((app) => {
          const status = app.status ?? "unknown";
          const tone = STATUS_TONES[status];
          const StatusIcon = tone.icon;
          const AppIcon = APP_ICONS[app.id];
          const openHandler = app.id !== "preaching" ? app.onOpen : undefined;
          return (
            <article key={app.id} className="admin-card flex min-h-[17rem] flex-col" data-app-id={app.id}>
              <div className="flex items-start justify-between gap-3">
                <span className="grid size-11 shrink-0 place-items-center rounded-2xl bg-[#f3e3dc] text-[#7f3929]"><AppIcon className="size-5" aria-hidden="true" /></span>
                <div className={`flex items-center gap-1.5 text-xs font-bold ${tone.iconClass}`}>
                  <StatusIcon className="size-4" aria-hidden="true" />
                  <span>{tone.label}</span>
                </div>
              </div>
              <div className="mt-5 flex items-start justify-between gap-3">
                <div>
                  <h3 className="text-xl font-bold text-[#27343d]">{app.name ?? app.id}</h3>
                  <p className="mt-2 text-sm leading-6 text-[#606861]">{app.description ?? tone.description}</p>
                </div>
                <AppStatusBadge status={status} />
              </div>
              <dl className="mt-5 grid gap-3 border-t border-[#e5dfd5] pt-4 text-sm sm:grid-cols-2">
                <div className="min-w-0">
                  <dt className="font-bold text-[#606861]">Source</dt>
                  <dd className="mt-1 break-words text-[#27343d]">{app.source || "Not configured"}</dd>
                </div>
                <div className="min-w-0">
                  <dt className="font-bold text-[#606861]">Last update</dt>
                  <dd className="mt-1 break-words text-[#27343d]">{app.lastUpdated || "Not configured"}</dd>
                </div>
              </dl>
              <div className="mt-auto flex flex-col gap-3 pt-5">
                {openHandler ? <button type="button" onClick={openHandler} className="inline-flex min-h-11 items-center justify-center gap-2 rounded-2xl bg-[#7f3929] px-4 py-2.5 text-sm font-bold text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#7f3929] focus-visible:ring-offset-2">Open {app.name ?? "app"}<ArrowUpRight className="size-4" aria-hidden="true" /></button> : app.id !== "preaching" ? <ActivationPlaceholder app={app} /> : <p className="rounded-2xl border border-[#d7d0c5] bg-[#f4f1eb] px-3.5 py-3 text-sm font-semibold text-[#606861]">No member entry is available while this app is coming soon.</p>}
                {app.id === "preaching" && <p className="text-xs leading-5 text-[#5d6671]">Preaching has no open route or activation control.</p>}
              </div>
            </article>
          );
        })}
      </section>

      <section className="flex items-start gap-3 rounded-[20px] border border-[#d7d0c5] bg-[#f4f1eb] p-4 text-sm leading-6 text-[#606861]">
        <CircleHelp className="mt-0.5 size-5 shrink-0" aria-hidden="true" />
        <p><strong className="text-[#27343d]">Read the words with the icon.</strong> Current, stale, unknown, and unavailable are separate states. A status color never carries the meaning by itself.</p>
      </section>
    </div>
  );
}
