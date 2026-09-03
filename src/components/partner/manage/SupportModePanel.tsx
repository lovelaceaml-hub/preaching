"use client";

import { Clock3, Info, LoaderCircle, ShieldCheck, UserRound } from "lucide-react";
import { useId, useState, type FormEvent } from "react";
import { buttonPrimary, buttonSecondary, Feedback, fieldClass } from "./ui";
import type { SupportReasonCategory } from "./types";

export type { SupportReasonCategory };

/**
 * A timestamp carries its source timezone so the component never silently
 * converts a support-session boundary to the browser's local timezone.
 */
export interface SupportTimestamp {
  iso: string;
  timeZone: string;
}

export interface SupportMemberSummary {
  displayName: string;
  initials?: string;
  placementLabel?: string;
  accountStatusLabel?: string;
}

export interface SupportReasonOption {
  value: SupportReasonCategory;
  label: string;
}

export interface SupportModeStartInput {
  category: SupportReasonCategory;
  reason: string;
  accountId?: string;
  expectedTargetRevision?: number;
}

export interface DirectoryAccountOption {
  id: string;
  displayName: string;
  placementLabel?: string;
  accountStatusLabel?: string;
  accountRevision: number;
}

export interface SupportModePanelProps {
  member?: SupportMemberSummary | null;
  accountId?: string;
  expectedTargetRevision?: number;
  scope?: readonly string[];
  categories?: readonly SupportReasonOption[];
  initialCategory?: SupportReasonCategory;
  initialReason?: string;
  disabled?: boolean;
  busy?: boolean;
  error?: string | null;
  onStart: (input: SupportModeStartInput) => void | Promise<void>;
  onSearchAccount?: (query: string) => Promise<readonly DirectoryAccountOption[]>;
  titleLevel?: "h1" | "h2";
}

export interface SupportModeActiveBannerProps {
  actorDisplayName: string;
  subjectDisplayName: string;
  reason: string;
  expiresAt: SupportTimestamp;
  onExit: () => void | Promise<void>;
}

export const SUPPORT_REASON_MAX_LENGTH = 500;
export const SUPPORT_REASON_MIN_LENGTH = 2;

const DEFAULT_CATEGORIES: readonly SupportReasonOption[] = [
  { value: "account_access", label: "Account access" },
  { value: "module_access", label: "Module access" },
  { value: "member_journey", label: "Member journey" },
  { value: "other", label: "Other" },
];

const DEFAULT_SCOPE = [
  "Member home",
  "Worship member view",
  "Study Rooms member view",
  "Module access explanation",
] as const;

function initialsFor(name: string, supplied?: string) {
  if (supplied?.trim()) return supplied.trim().slice(0, 3).toUpperCase();
  return name
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0])
    .join("")
    .toUpperCase() || "M";
}

export function calculateSupportTimeRemaining(expiresAtIso: string, nowMs: number = Date.now()): {
  secondsRemaining: number;
  minutesRemaining: number;
  isExpired: boolean;
  label: string;
} {
  const expiryMs = new Date(expiresAtIso).getTime();
  if (Number.isNaN(expiryMs)) {
    return { secondsRemaining: 0, minutesRemaining: 0, isExpired: true, label: "Session expired" };
  }
  const diffMs = expiryMs - nowMs;
  if (diffMs <= 0) {
    return { secondsRemaining: 0, minutesRemaining: 0, isExpired: true, label: "Session expired" };
  }
  const secondsRemaining = Math.floor(diffMs / 1000);
  const minutesRemaining = Math.ceil(secondsRemaining / 60);
  const label = minutesRemaining <= 1
    ? "Less than 1 minute remaining"
    : `${minutesRemaining} minutes remaining`;
  return { secondsRemaining, minutesRemaining, isExpired: false, label };
}

export function formatSupportDateTime(timestamp: SupportTimestamp) {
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

export function SupportModePanel({
  member = null,
  accountId = undefined,
  expectedTargetRevision = undefined,
  scope = DEFAULT_SCOPE,
  categories = DEFAULT_CATEGORIES,
  initialCategory = categories[0]?.value ?? "other",
  initialReason = "",
  disabled = false,
  busy = false,
  error = null,
  onStart,
  onSearchAccount,
  titleLevel = "h2",
}: SupportModePanelProps) {
  const categoryId = useId();
  const reasonId = useId();
  const helpId = useId();
  const errorId = useId();
  const searchId = useId();
  const startingCategory = categories.some((option) => option.value === initialCategory)
    ? initialCategory
    : categories[0]?.value ?? "other";
  const [category, setCategory] = useState<SupportReasonCategory>(startingCategory);
  const [reason, setReason] = useState(initialReason.slice(0, SUPPORT_REASON_MAX_LENGTH));
  const [selectedMember, setSelectedMember] = useState<SupportMemberSummary | null>(null);
  const [selectedAccountId, setSelectedAccountId] = useState<string | undefined>(undefined);
  const [selectedRevision, setSelectedRevision] = useState<number | undefined>(undefined);
  const [searchQuery, setSearchQuery] = useState("");
  const [searchResults, setSearchResults] = useState<readonly DirectoryAccountOption[]>([]);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState("");

  const activeMember = selectedMember ?? member;
  const activeAccountId = selectedAccountId ?? accountId;
  const activeRevision = selectedRevision ?? expectedTargetRevision;
  const hasMember = Boolean(activeMember?.displayName && activeMember.displayName !== "No member selected")
    || Boolean(activeAccountId);
  const trimmedReason = reason.trim();
  const reasonTooShort = trimmedReason.length < SUPPORT_REASON_MIN_LENGTH;
  const actionDisabled = disabled || busy || reasonTooShort || !hasMember;
  const PageTitle = titleLevel === "h1" ? "h1" : "h2";

  async function handleSearch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!searchQuery.trim() || !onSearchAccount || searching) return;
    setSearching(true);
    setSearchError("");
    try {
      const results = await onSearchAccount(searchQuery.trim());
      setSearchResults(results);
      if (results.length === 0) {
        setSearchError("No matching accounts found.");
      }
    } catch (err) {
      setSearchError(err instanceof Error ? err.message : "Account search failed.");
    } finally {
      setSearching(false);
    }
  }

  function handleSelectAccount(account: DirectoryAccountOption) {
    setSelectedMember({
      displayName: account.displayName,
      placementLabel: account.placementLabel,
      accountStatusLabel: account.accountStatusLabel,
    });
    setSelectedAccountId(account.id);
    setSelectedRevision(account.accountRevision);
    setSearchResults([]);
    setSearchQuery("");
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (actionDisabled) return;
    void onStart({
      category,
      reason: trimmedReason,
      accountId: activeAccountId,
      expectedTargetRevision: activeRevision,
    });
  }

  return (
    <section className="admin-card" aria-labelledby={`${categoryId}-title`}>
      <div className="flex flex-col gap-5 sm:flex-row sm:items-start sm:justify-between">
        <div className="max-w-2xl">
          <p className="admin-eyebrow">Administrator support</p>
          <PageTitle id={`${categoryId}-title`} className="mt-2 text-2xl font-bold tracking-[-0.03em] text-[#27343d]">Support Mode</PageTitle>
          <p className="mt-2 text-base leading-7 text-[#606861]">
            Open a short support session for this member. The member remains the subject, and no account, credential, or schedule change is available.
          </p>
        </div>
        <span className="inline-flex min-h-11 shrink-0 items-center gap-2 rounded-2xl border border-[#bcd8d1] bg-[#e5eee9] px-3.5 py-2.5 text-sm font-bold text-[#27665d]">
          <ShieldCheck className="size-4" aria-hidden="true" />
          Read only
        </span>
      </div>

      {hasMember && activeMember ? (
        <div className="mt-5 rounded-[20px] border border-[#d7d0c5] bg-[#f4f1eb] p-4" aria-label="Member identity summary">
          <div className="flex min-w-0 items-start gap-3">
            <span aria-hidden="true" className="grid size-11 shrink-0 place-items-center rounded-2xl bg-[#f3e3dc] text-sm font-extrabold text-[#7f3929]">
              {initialsFor(activeMember.displayName, activeMember.initials)}
            </span>
            <div className="min-w-0 flex-1">
              <p className="text-xs font-bold uppercase tracking-[0.08em] text-[#606861]">Member</p>
              <p className="mt-1 break-words text-base font-bold text-[#27343d]">{activeMember.displayName}</p>
              {activeMember.placementLabel && <p className="mt-1 break-words text-sm leading-6 text-[#606861]">{activeMember.placementLabel}</p>}
              {activeMember.accountStatusLabel && <p className="mt-1 break-words text-sm leading-6 text-[#606861]">{activeMember.accountStatusLabel}</p>}
            </div>
            {onSearchAccount && (
              <button
                type="button"
                onClick={() => {
                  setSelectedMember(null);
                  setSelectedAccountId(undefined);
                  setSelectedRevision(undefined);
                }}
                className="text-xs font-bold text-[#7f3929] underline underline-offset-4"
              >
                Change member
              </button>
            )}
          </div>
        </div>
      ) : onSearchAccount ? (
        <div className="mt-5 rounded-[20px] border border-[#d7d0c5] bg-[#f4f1eb] p-4">
          <form onSubmit={handleSearch} className="space-y-3">
            <label htmlFor={searchId} className="block text-sm font-bold text-[#374558]">
              Choose member from directory
            </label>
            <div className="flex gap-2">
              <input
                id={searchId}
                type="search"
                value={searchQuery}
                onChange={(event) => setSearchQuery(event.target.value)}
                placeholder="Search by display name or email"
                className={`${fieldClass} min-h-11 flex-1 text-base`}
              />
              <button
                type="submit"
                disabled={searching || !searchQuery.trim()}
                className={`${buttonSecondary} shrink-0`}
              >
                {searching ? "Searching..." : "Search"}
              </button>
            </div>
            {searchError && <p role="alert" className="text-sm font-semibold text-[#862f22]">{searchError}</p>}
          </form>
          {searchResults.length > 0 && (
            <ul className="mt-3 divide-y divide-[#d7d0c5] rounded-xl border border-[#d7d0c5] bg-white" aria-label="Directory search results">
              {searchResults.map((account) => (
                <li key={account.id} className="p-3">
                  <div className="flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <p className="font-bold text-[#27343d]">{account.displayName}</p>
                      {account.placementLabel && <p className="text-xs text-[#606861]">{account.placementLabel}</p>}
                    </div>
                    <button
                      type="button"
                      onClick={() => handleSelectAccount(account)}
                      className={`${buttonPrimary} text-xs`}
                    >
                      Select
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      ) : (
        <div className="mt-5 rounded-[20px] border border-[#d7d0c5] bg-[#f4f1eb] p-4">
          <p className="text-sm font-semibold text-[#606861]">No member selected for support mode.</p>
        </div>
      )}

      <div className="mt-5 rounded-[20px] border border-[#e2c8bd] bg-[#fff8f4] p-4" aria-labelledby={`${categoryId}-scope-title`}>
        <div className="flex items-start gap-3">
          <Info className="mt-0.5 size-5 shrink-0 text-[#8f5844]" aria-hidden="true" />
          <div className="min-w-0">
            <h3 id={`${categoryId}-scope-title`} className="text-sm font-bold text-[#7f3929]">Exact support scope</h3>
            <p className="mt-1 text-sm leading-6 text-[#606861]">This session is read only and expires after 15 minutes. It cannot open credentials, make changes, export data, or open Administrator tools.</p>
            <ul className="mt-3 grid gap-2 text-sm leading-6 text-[#4f5961] sm:grid-cols-2">
              {scope.map((item) => <li key={item} className="flex min-w-0 items-start gap-2"><span aria-hidden="true" className="mt-2 size-1.5 shrink-0 rounded-full bg-[#c9856b]" /><span className="break-words">{item}</span></li>)}
            </ul>
          </div>
        </div>
      </div>

      <form className="mt-5 space-y-4" onSubmit={submit} aria-busy={busy || undefined}>
        {error && <div id={errorId}><Feedback kind="error">{error}</Feedback></div>}
        {disabled && !busy && !error && <p role="status" className="rounded-2xl border border-[#d7d0c5] bg-[#f4f1eb] px-4 py-3 text-sm font-semibold leading-6 text-[#606861]">Support mode is unavailable for this account.</p>}

        <div className="grid gap-4 sm:grid-cols-[minmax(0,0.8fr)_minmax(0,1.2fr)]">
          <label className="block text-sm font-bold text-[#374558]" htmlFor={categoryId}>
            Reason category
            <select id={categoryId} value={category} onChange={(event) => setCategory(event.target.value as SupportReasonCategory)} disabled={disabled || busy} className={`${fieldClass} mt-2 min-h-12 text-base`}>
              {categories.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
            </select>
          </label>

          <label className="block text-sm font-bold text-[#374558]" htmlFor={reasonId}>
            Reason for support
            <textarea
              id={reasonId}
              value={reason}
              onChange={(event) => setReason(event.target.value.slice(0, SUPPORT_REASON_MAX_LENGTH))}
              maxLength={SUPPORT_REASON_MAX_LENGTH}
              minLength={SUPPORT_REASON_MIN_LENGTH}
              disabled={disabled || busy}
              aria-describedby={`${helpId}${error ? ` ${errorId}` : ""}`}
              placeholder="Describe what the member needs help understanding"
              className={`${fieldClass} mt-2 min-h-28 resize-y py-3 text-base`}
            />
            <span id={helpId} className="mt-1 flex justify-between gap-3 text-xs font-normal leading-5 text-[#5d6671]">
              <span>{reasonTooShort ? "Enter at least 2 characters." : "Use a clear, specific reason."}</span>
              <span className="shrink-0 tabular-nums">{reason.length}/{SUPPORT_REASON_MAX_LENGTH}</span>
            </span>
          </label>
        </div>

        <div className="flex flex-col gap-3 rounded-2xl border border-[#e6ebf0] bg-white p-4 text-sm leading-6 text-[#606861] sm:flex-row sm:items-center sm:justify-between">
          <p className="flex items-start gap-2"><Clock3 className="mt-0.5 size-4 shrink-0 text-[#8f5844]" aria-hidden="true" /><span>The session ends automatically in 15 minutes. The member sees that support mode is active.</span></p>
          <button type="submit" disabled={actionDisabled} className={`${buttonPrimary} w-full shrink-0 sm:w-auto`}>
            {busy && <LoaderCircle className="size-4 animate-spin" aria-hidden="true" />}
            {busy ? "Starting support mode" : "Start support mode"}
          </button>
        </div>
      </form>
    </section>
  );
}

export function SupportModeActiveBanner({
  actorDisplayName,
  subjectDisplayName,
  reason,
  expiresAt,
  onExit,
}: SupportModeActiveBannerProps) {
  const titleId = useId();
  const detailId = useId();
  const expirationLabel = formatSupportDateTime(expiresAt);
  const remaining = calculateSupportTimeRemaining(expiresAt.iso);

  return (
    <aside className="w-full border-b border-[#d7d0c5] bg-[#fff8f4] px-4 py-3 text-[#27343d] shadow-[0_1px_4px_rgb(39_52_61_/_6%)] sm:px-6" role="region" aria-label="Support mode active" aria-describedby={detailId} data-support-mode-banner>
      <div className="mx-auto flex max-w-6xl flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex min-w-0 items-start gap-3">
          <span className="grid size-10 shrink-0 place-items-center rounded-2xl bg-[#f3e3dc] text-[#8f5844]" aria-hidden="true"><ShieldCheck className="size-5" /></span>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <h2 id={titleId} className="text-sm font-bold">Read-only support mode is active</h2>
              <span className="inline-flex items-center gap-1 rounded-full border border-[#bcd8d1] bg-[#e5eee9] px-2 py-0.5 text-xs font-bold text-[#27665d]"><ShieldCheck className="size-3" aria-hidden="true" />Read only</span>
            </div>
            <p id={detailId} className="mt-1 break-words text-sm leading-6 text-[#606861]">
              Administrator <strong className="font-bold text-[#27343d]">{actorDisplayName}</strong> is viewing member <strong className="font-bold text-[#27343d]">{subjectDisplayName}</strong>.
            </p>
            <dl className="mt-2 grid gap-x-5 gap-y-1 text-sm leading-6 sm:grid-cols-[minmax(0,1fr)_minmax(0,auto)]">
              <div className="min-w-0"><dt className="inline font-bold text-[#606861]">Reason: </dt><dd className="inline break-words">{reason.trim() || "No reason recorded"}</dd></div>
              <div className="min-w-0"><dt className="inline font-bold text-[#606861]">Expires: </dt><dd className="inline break-words tabular-nums">{expirationLabel}</dd></div>
              <div className="min-w-0"><dt className="inline font-bold text-[#606861]">Time remaining: </dt><dd className="inline break-words tabular-nums">{remaining.label}</dd></div>
            </dl>
          </div>
        </div>
        <button type="button" onClick={() => void onExit()} className={`${buttonSecondary} w-full shrink-0 lg:w-auto`}>
          Exit support mode
        </button>
      </div>
    </aside>
  );
}

export function SupportMemberIdentity({ member }: { member: SupportMemberSummary }) {
  return (
    <div className="flex min-w-0 items-center gap-3">
      <span className="grid size-10 shrink-0 place-items-center rounded-2xl bg-[#f3e3dc] text-sm font-extrabold text-[#7f3929]" aria-hidden="true">{initialsFor(member.displayName, member.initials)}</span>
      <div className="min-w-0"><p className="flex items-center gap-2 text-sm font-bold text-[#27343d]"><UserRound className="size-4 shrink-0 text-[#8f5844]" aria-hidden="true" /> <span className="break-words">{member.displayName}</span></p>{member.placementLabel && <p className="mt-1 break-words text-xs leading-5 text-[#606861]">{member.placementLabel}</p>}</div>
    </div>
  );
}
