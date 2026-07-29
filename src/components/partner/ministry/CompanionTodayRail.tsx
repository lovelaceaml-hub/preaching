"use client";

import {
  BookOpen,
  CalendarClock,
  Check,
  ChevronRight,
  PhoneCall,
} from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import { partnerFetch } from "@/lib/partner/client-http";
import type { MinistryContact } from "@/lib/partner/types";
import { Surface } from "../schedule/ui";

type Dashboard = {
  overdueFollowUps: MinistryContact[];
  upcomingStudies: Array<{
    eventId: string;
    contactId: string;
    contactName: string;
    scheduledFor: string;
    meetingDetails: string;
  }>;
};

function format(value: string): string {
  return new Intl.DateTimeFormat("en", {
    weekday: "short",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }).format(new Date(value));
}

export function CompanionTodayRail() {
  const [dashboard, setDashboard] = useState<Dashboard | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    partnerFetch<Dashboard>(
      "/api/partner/ministry/dashboard",
      { signal: controller.signal },
      {
        fallbackMessage: "Follow-ups could not be loaded.",
        redirectForStepUp: false,
      },
    )
      .then(setDashboard)
      .catch((reason: unknown) => {
        if (!controller.signal.aborted) {
          setError(reason instanceof Error ? reason.message : "Follow-ups could not be loaded.");
        }
      });
    return () => controller.abort();
  }, []);

  return (
    <Surface className="h-fit overflow-hidden">
      <div className="border-b border-[var(--pp-line)] p-5">
        <p className="text-xs font-bold uppercase tracking-[0.1em] text-[var(--pp-accent-deep)]">
          Coming up
        </p>
        <h2 className="mt-1 text-xl font-bold">Follow-up path</h2>
        <p className="mt-2 text-sm leading-6 text-[var(--pp-ink-soft)]">
          Studies and overdue contact care, visible only to their private teams.
        </p>
      </div>

      {!dashboard && !error && (
        <div className="p-5" role="status">
          <div className="h-4 w-32 animate-pulse rounded bg-[var(--pp-surface-muted)]" />
          <div className="mt-4 h-20 animate-pulse rounded-2xl bg-[var(--pp-surface-muted)]" />
        </div>
      )}

      {error && (
        <div className="p-5 text-sm leading-6 text-[var(--pp-ink-soft)]">
          <p>{error}</p>
          <Link
            href="/partner/contacts"
            className="mt-3 inline-flex min-h-11 items-center font-bold text-[var(--pp-accent-deep)] underline underline-offset-4"
          >
            Open Contacts
          </Link>
        </div>
      )}

      {dashboard && (
        <div className="space-y-5 p-5">
          <section aria-labelledby="overdue-follow-ups">
            <div className="flex items-center justify-between gap-3">
              <h3 id="overdue-follow-ups" className="flex items-center gap-2 text-sm font-bold">
                <PhoneCall className="size-4 text-[var(--pp-accent-deep)]" />
                Overdue follow-ups
              </h3>
              <span className="text-xs font-bold text-[var(--pp-ink-muted)]">
                {dashboard.overdueFollowUps.length}
              </span>
            </div>
            {dashboard.overdueFollowUps.length ? (
              <ul className="mt-3 space-y-2">
                {dashboard.overdueFollowUps.map((contact) => (
                  <li key={contact.id}>
                    <Link
                      href={`/partner/contacts/${encodeURIComponent(contact.id)}`}
                      className="flex min-h-14 items-center justify-between gap-3 rounded-2xl border border-[var(--pp-danger-line)] bg-[var(--pp-danger-bg)] px-4 text-sm font-bold text-[var(--pp-danger)]"
                    >
                      <span className="min-w-0">
                        <span className="block truncate">{contact.name}</span>
                        <span className="mt-0.5 block text-xs font-medium">
                          Due {contact.followUpDueAt ? format(contact.followUpDueAt) : "now"}
                        </span>
                      </span>
                      <ChevronRight className="size-4 shrink-0" />
                    </Link>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="mt-3 flex items-center gap-2 rounded-2xl bg-[var(--pp-success-bg)] p-3 text-sm font-bold text-[var(--pp-success)]">
                <Check className="size-4" />
                You are caught up
              </p>
            )}
          </section>

          <section aria-labelledby="upcoming-studies" className="border-t border-[var(--pp-line)] pt-5">
            <div className="flex items-center justify-between gap-3">
              <h3 id="upcoming-studies" className="flex items-center gap-2 text-sm font-bold">
                <BookOpen className="size-4 text-[var(--pp-accent-deep)]" />
                Upcoming studies
              </h3>
              <span className="text-xs font-bold text-[var(--pp-ink-muted)]">
                {dashboard.upcomingStudies.length}
              </span>
            </div>
            {dashboard.upcomingStudies.length ? (
              <ul className="mt-3 space-y-2">
                {dashboard.upcomingStudies.map((study) => (
                  <li key={study.eventId}>
                    <Link
                      href={`/partner/contacts/${encodeURIComponent(study.contactId)}`}
                      className="block rounded-2xl border border-[var(--pp-line)] bg-white p-4 hover:border-[var(--pp-accent)]"
                    >
                      <span className="font-bold">{study.contactName}</span>
                      <span className="mt-1 flex items-center gap-2 text-xs font-semibold text-[var(--pp-ink-soft)]">
                        <CalendarClock className="size-3.5" />
                        {format(study.scheduledFor)}
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="mt-3 text-sm leading-6 text-[var(--pp-ink-soft)]">
                Scheduled Bible studies will appear here.
              </p>
            )}
          </section>

          <Link
            href="/partner/contacts"
            className="flex min-h-11 items-center justify-center gap-2 rounded-xl font-bold text-[var(--pp-accent-deep)] hover:bg-[var(--pp-accent-tint)]"
          >
            Open all contacts
            <ChevronRight className="size-4" />
          </Link>
        </div>
      )}
    </Surface>
  );
}
