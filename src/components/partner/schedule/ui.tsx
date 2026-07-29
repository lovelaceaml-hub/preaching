import Link from "next/link";
import type { ReactNode } from "react";
import type { ConfirmationStatus, PartnerAssignment, PlanningDay } from "./types";

export type IconName = "arrow" | "calendar" | "check" | "clock" | "location" | "people" | "plus" | "refresh" | "warning";
export type Notice = { tone: "success" | "error" | "info"; text: string };

export function Icon({ name, className = "h-5 w-5" }: { name: IconName; className?: string }) {
  const paths: Record<IconName, ReactNode> = {
    arrow: <><path d="M5 12h14"/><path d="m13 6 6 6-6 6"/></>,
    calendar: <><path d="M8 2v4M16 2v4M3 9h18"/><rect x="3" y="4" width="18" height="18" rx="2"/></>,
    check: <path d="m5 12 4 4L19 6"/>,
    clock: <><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></>,
    location: <><path d="M20 10c0 5-8 12-8 12S4 15 4 10a8 8 0 1 1 16 0Z"/><circle cx="12" cy="10" r="2.5"/></>,
    people: <><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75"/></>,
    plus: <path d="M12 5v14M5 12h14"/>,
    refresh: <><path d="M20 6v5h-5"/><path d="M4 18v-5h5"/><path d="M18.5 9A7 7 0 0 0 6.2 6.2L4 8M5.5 15A7 7 0 0 0 17.8 17.8L20 16"/></>,
    warning: <><path d="M10.3 3.6 2.4 17.4A2 2 0 0 0 4.1 20h15.8a2 2 0 0 0 1.7-2.6L13.7 3.6a2 2 0 0 0-3.4 0Z"/><path d="M12 9v4M12 17h.01"/></>,
  };
  return <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className={className}>{paths[name]}</svg>;
}

export function PartnerPageShell({ children, eyebrow, title, description, action }: { children: ReactNode; eyebrow: string; title: string; description: string; action?: ReactNode }) {
  return (
    <div data-design-ready className="-mx-4 -mt-4 min-h-[calc(100vh-8rem)] bg-[var(--pp-canvas)] px-4 pb-12 pt-6 text-[var(--pp-ink)] sm:mx-0 sm:mt-0 sm:min-h-0 sm:rounded-[2rem] sm:px-7 sm:pt-7">
      <header className="mx-auto mb-6 flex max-w-6xl flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div className="max-w-2xl">
          <p className="mb-2 text-[0.7rem] font-bold uppercase tracking-[0.2em] text-[var(--pp-accent-deep)]">{eyebrow}</p>
          <h1 className="text-pretty text-3xl font-bold tracking-[-0.035em] text-[var(--pp-ink)] sm:text-4xl">{title}</h1>
          <p className="mt-2 max-w-xl text-sm leading-6 text-[var(--pp-ink-soft)] sm:text-base">{description}</p>
        </div>
        {action}
      </header>
      <div className="mx-auto max-w-6xl">{children}</div>
    </div>
  );
}

export function Surface({ children, className = "", as: Tag = "section" }: { children: ReactNode; className?: string; as?: "section" | "article" | "div" }) {
  return <Tag className={`rounded-[1.4rem] border border-[var(--pp-line)] bg-[var(--pp-surface)] shadow-[0_1px_3px_rgba(44,52,64,0.04)] ${className}`}>{children}</Tag>;
}

export function StatusBadge({ status }: { status: ConfirmationStatus | PartnerAssignment["status"] | "partner-needed" | "review-pending" | "changes-requested" | "conflict" | "ready" | "proposed" | "approved" | "rejected" | "locked" | "applied" }) {
  const labels: Record<string, string> = {
    awaiting: "Awaiting response",
    confirmed: "Confirmed",
    changed: "Plans changed",
    draft: "Draft",
    published: "Published",
    cancelled: "Cancelled",
    "partner-needed": "Partner needed",
    "review-pending": "Leader review",
    "changes-requested": "Change requested",
    conflict: "Conflict",
    ready: "Ready",
    proposed: "Suggested",
    approved: "Approved",
    locked: "Locked",
    applied: "Applied",
  };
  const style = status === "confirmed" || status === "ready"
    ? "border-[#b9d4c5] bg-[#eef7f1] text-[#2e6647]"
    : status === "changed" || status === "conflict" || status === "changes-requested"
      ? "border-[#e2bcb0] bg-[#fff1ed] text-[#9d432f]"
      : status === "awaiting" || status === "partner-needed" || status === "review-pending"
        ? "border-[#e9d39b] bg-[#fff8e4] text-[#7d5b0b]"
        : "border-[#d8d2ca] bg-[#f5f1eb] text-[#625e58]";
  return <span className={`inline-flex min-h-7 items-center rounded-full border px-2.5 py-1 text-[0.68rem] font-bold uppercase tracking-[0.08em] ${style}`}>{labels[status]}</span>;
}

export function Initials({ value, tone = "clay" }: { value: string; tone?: "clay" | "sage" | "stone" }) {
  const styles = tone === "sage" ? "bg-[#dfe9df] text-[#405c49]" : tone === "stone" ? "bg-[#ece7df] text-[#666057]" : "bg-[#f0d8cf] text-[#804432]";
  return <span aria-hidden="true" className={`grid h-10 w-10 shrink-0 place-items-center rounded-full text-xs font-bold ${styles}`}>{value}</span>;
}

export function AssignmentCard({ assignment, currentUserId, compact = false, actions }: { assignment: PartnerAssignment; currentUserId?: string; compact?: boolean; actions?: ReactNode }) {
  const crossGroup = new Set(assignment.members.map((member) => member.groupId)).size > 1;
  const visibleStatus = assignment.members.length < 2
    ? "partner-needed"
    : assignment.origin === "member" && assignment.leaderReviewStatus === "pending"
      ? "review-pending"
      : assignment.origin === "member" && assignment.leaderReviewStatus === "changes_requested"
        ? "changes-requested"
        : assignment.status;
  return (
    <Surface as="article" className={`overflow-hidden ${assignment.status === "changed" ? "border-[#d9a99a]" : ""}`}>
      <div className={`border-l-4 ${assignment.status === "changed" ? "border-l-[#b9563d]" : assignment.status === "draft" ? "border-l-[#9d9488]" : "border-l-[#bd694f]"} ${compact ? "p-4" : "p-5"}`}>
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <p className="font-semibold tracking-[-0.01em] text-[#292d32]">{assignment.time}</p>
            <p className="mt-1 text-sm text-[#6c6c68]">{assignment.location}{assignment.locationDetail ? ` · ${assignment.locationDetail}` : ""}</p>
          </div>
          <StatusBadge status={visibleStatus} />
        </div>
        {assignment.origin === "member" && <p className="mt-2 text-xs font-semibold text-[#87513f]">Member-created · active immediately</p>}
        <div className="mt-4 space-y-2.5">
          {assignment.members.map((member, index) => (
            <div key={`${assignment.id}-${member.id}`} className="flex items-center gap-3">
              <Initials value={member.initials} tone={index ? "sage" : "clay"} />
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-semibold">{member.id === currentUserId ? "You" : member.name}</p>
                <p className="truncate text-xs text-[#74746f]">{member.groupName}{member.unitName ? ` · ${member.unitName}` : ""}</p>
              </div>
              {member.confirmation && <StatusBadge status={member.confirmation} />}
            </div>
          ))}
        </div>
        {crossGroup && <p className="mt-3 border-t border-[#ebe5dc] pt-3 text-xs font-medium text-[#7b665e]">Cross-group pair within {"the same age group"}</p>}
        {assignment.conflict && <p className="mt-3 flex gap-2 rounded-xl bg-[#fff1ed] p-3 text-sm leading-5 text-[#8d402f]"><Icon name="warning" className="mt-0.5 h-4 w-4 shrink-0" />{assignment.conflict}</p>}
        {actions && <div className="mt-4 flex flex-wrap gap-2">{actions}</div>}
      </div>
    </Surface>
  );
}

export function WeekStrip({ days, selectedId, onSelect }: { days: PlanningDay[]; selectedId: string; onSelect: (id: string) => void }) {
  return (
    <div className="grid grid-cols-4 gap-2" role="group" aria-label="Days next week">
      {days.map((day) => {
        const attention = day.missingAvailability + day.needsPartner + day.needsLocation + day.conflicts;
        const active = day.id === selectedId;
        return (
          <button key={day.id} type="button" aria-pressed={active} onClick={() => onSelect(day.id)} className={`min-h-16 rounded-2xl border px-2 py-2 text-left transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#9e4f39] focus-visible:ring-offset-2 ${active ? "border-[#a9543d] bg-[#a9543d] text-white" : "border-[#dcd5cb] bg-[#fffdf9] text-[#5f615f] hover:border-[#bc806f]"}`}>
            <span className="block text-xs font-bold uppercase tracking-[0.08em]">{day.shortLabel}</span>
            <span className={`mt-1 block text-xs ${active ? "text-white/80" : "text-[#8a8882]"}`}>{attention ? `${attention} to review` : "Ready"}</span>
          </button>
        );
      })}
    </div>
  );
}

export function StatePanel({ state, title, description, action }: { state: "loading" | "error" | "empty" | "success"; title: string; description: string; action?: ReactNode }) {
  const icon = state === "error" ? "warning" : state === "loading" ? "refresh" : state === "success" ? "check" : "calendar";
  return (
    <Surface className="p-7 text-center" as="div">
      <span className={`mx-auto grid h-12 w-12 place-items-center rounded-full ${state === "error" ? "bg-[#fff0ec] text-[#9b422e]" : "bg-[#f1e3dc] text-[#97513d]"}`}><Icon name={icon} /></span>
      <h2 className="mt-4 text-lg font-semibold">{title}</h2>
      <p className="mx-auto mt-2 max-w-md text-sm leading-6 text-[#6d6e6a]">{description}</p>
      {action && <div className="mt-5">{action}</div>}
    </Surface>
  );
}

export function StatusMessage({ notice }: { notice: Notice }) {
  const error = notice.tone === "error";
  const info = notice.tone === "info";
  return (
    <div
      role={error ? "alert" : "status"}
      className={`mb-5 flex items-start gap-3 rounded-2xl border p-4 text-sm font-medium ${
        error
          ? "border-[var(--pp-danger-line)] bg-[var(--pp-danger-bg)] text-[var(--pp-danger)]"
          : info
            ? "border-[var(--pp-warning-line)] bg-[var(--pp-warning-bg)] text-[var(--pp-warning)]"
            : "border-[var(--pp-success-line)] bg-[var(--pp-success-bg)] text-[var(--pp-success)]"
      }`}
    >
      <Icon name={error ? "warning" : info ? "clock" : "check"} className="mt-0.5 h-5 w-5 shrink-0" />
      <span>{notice.text}</span>
    </div>
  );
}

export function PartnerSubnav({ active }: { active: "today" | "schedule" | "availability" }) {
  const items = [
    { id: "today", label: "Today", href: "/partner" },
    { id: "schedule", label: "Schedule", href: "/partner/schedule" },
    { id: "availability", label: "Availability", href: "/partner/availability" },
  ] as const;
  return (
    <nav aria-label="Partner scheduling" className="partner-subnav mb-6 flex w-full gap-1 rounded-2xl border border-[#ddd6cc] bg-[#ede8e1] p-1 sm:w-fit">
      {items.map((item) => <Link key={item.id} href={item.href} aria-current={active === item.id ? "page" : undefined} className={`flex min-h-10 flex-1 items-center justify-center rounded-xl px-4 text-sm font-semibold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#9e4f39] ${active === item.id ? "bg-[#fffdf9] text-[#8d4634] shadow-sm" : "text-[#66635e] hover:text-[#393a38]"}`}>{item.label}</Link>)}
    </nav>
  );
}

export const primaryButton = "inline-flex min-h-12 items-center justify-center gap-2 rounded-2xl bg-[var(--pp-accent-strong)] px-4 py-2.5 text-sm font-bold text-white shadow-[0_5px_14px_rgba(122,61,44,0.18)] transition hover:bg-[var(--pp-accent-deep)] disabled:cursor-not-allowed disabled:opacity-55";
export const secondaryButton = "inline-flex min-h-12 items-center justify-center gap-2 rounded-2xl border border-[var(--pp-line)] bg-[var(--pp-surface)] px-4 py-2.5 text-sm font-bold text-[#4e504e] transition hover:border-[var(--pp-accent)] hover:bg-[var(--pp-accent-tint)] disabled:cursor-not-allowed disabled:opacity-55";
