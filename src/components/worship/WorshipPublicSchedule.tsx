"use client";

import { ArrowLeft, ArrowRight, CalendarDays, LockKeyhole } from "lucide-react";
import Link from "next/link";
import { useMemo, useState } from "react";

import {
  groupServicesByMonth,
  initialScheduleMonthKey,
} from "@/lib/worship/schedule-months";
import { worshipSlotLabel } from "@/lib/worship/types";
import type { WorshipPublicService } from "@/lib/worship/types";

function serviceDate(value: string): string {
  return new Intl.DateTimeFormat("en-US", {
    weekday: "long",
    month: "long",
    day: "numeric",
    year: "numeric",
    timeZone: "America/Los_Angeles",
  }).format(new Date(`${value}T12:00:00Z`));
}

function serviceTime(value: string): string {
  const [hours, minutes] = value.split(":").map(Number);
  const time = new Date(Date.UTC(2026, 0, 1, hours, minutes));
  return new Intl.DateTimeFormat("en-US", {
    hour: "numeric",
    minute: "2-digit",
    timeZone: "UTC",
  }).format(time);
}

export function WorshipPublicSchedule({
  services,
  unavailable = false,
  adminAccessAvailable = false,
}: {
  services: WorshipPublicService[];
  unavailable?: boolean;
  adminAccessAvailable?: boolean;
}) {
  const months = useMemo(() => groupServicesByMonth(services), [services]);
  const [selectedMonthKey, setSelectedMonthKey] = useState(() =>
    initialScheduleMonthKey(months.map((month) => month.key)),
  );
  const selectedMonth =
    months.find((month) => month.key === selectedMonthKey) ?? months[0];
  const selectedMonthIndex = selectedMonth
    ? months.findIndex((month) => month.key === selectedMonth.key)
    : -1;
  const previousMonth = months[selectedMonthIndex - 1];
  const nextMonth = months[selectedMonthIndex + 1];

  return (
    <main className="min-h-screen bg-[#f4f1eb] text-[#27343d]">
      <a
        href="#published-services"
        className="fixed left-3 top-3 z-50 -translate-y-24 rounded-xl bg-[#27343d] px-4 py-3 font-semibold text-white transition-transform focus:translate-y-0"
      >
        Skip to schedule
      </a>
      <div className="mx-auto max-w-4xl px-5 py-8 sm:px-8 lg:px-12">
        <header className="flex items-center justify-between border-b border-[#d7d0c5] pb-5">
          <Link href="/" className="text-lg font-semibold tracking-[-0.02em]">
            LV Zion
          </Link>
          <span className="inline-flex items-center gap-2 text-sm font-semibold text-[#6b716d]">
            <CalendarDays className="size-4" aria-hidden="true" />
            Worship Duty
          </span>
        </header>

        <section className="py-10 sm:py-14">
          <p className="text-sm font-semibold uppercase tracking-[0.16em] text-[#8c4a37]">
            Published schedule
          </p>
          <h1 className="mt-4 max-w-2xl text-4xl font-semibold tracking-[-0.045em] sm:text-5xl">
            Worship Duty
          </h1>
          <p className="mt-4 max-w-2xl text-base leading-7 text-[#606861]">
            The church&rsquo;s published duty schedule, open for anyone to read.
            Names are shortened here. Sign in to see your own duties in full, ask
            for a change, or book a study room.
          </p>
          <Link
            href="/partner/access?returnTo=/worship"
            className="mt-5 inline-flex min-h-11 items-center gap-2 rounded-xl bg-[#7f3929] px-4 py-2.5 text-sm font-semibold text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#7f3929]"
          >
            Sign in to LV Zion
            <ArrowRight className="size-4" aria-hidden="true" />
          </Link>
        </section>

        <section id="published-services" tabIndex={-1} className="space-y-4">
          {unavailable ? (
            <section className="rounded-[24px] border border-[#d7d0c5] bg-[#fffdf9] p-6 text-sm leading-6 text-[#606861]">
              The published schedule is temporarily unavailable. Please check back later.
            </section>
          ) : selectedMonth ? (
            <>
              <nav
                aria-label="Published schedule months"
                className="flex items-center justify-between gap-3 rounded-[24px] border border-[#d7d0c5] bg-[#ece6dd] p-3 sm:px-4"
              >
                <button
                  type="button"
                  disabled={!previousMonth}
                  onClick={() => previousMonth && setSelectedMonthKey(previousMonth.key)}
                  className="inline-flex min-h-11 items-center gap-1 rounded-xl px-3 text-sm font-semibold text-[#27343d] transition hover:bg-white disabled:cursor-not-allowed disabled:opacity-40 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#7f3929]"
                >
                  <ArrowLeft className="size-4" aria-hidden="true" />
                  <span className="hidden sm:inline">Previous</span>
                </button>
                <div className="min-w-0 text-center">
                  <p className="text-xs font-semibold uppercase tracking-[0.14em] text-[#6b716d]">
                    Schedule month
                  </p>
                  <h2 aria-live="polite" className="mt-1 text-lg font-semibold tracking-[-0.02em]">
                    {selectedMonth.label}
                  </h2>
                </div>
                <button
                  type="button"
                  disabled={!nextMonth}
                  onClick={() => nextMonth && setSelectedMonthKey(nextMonth.key)}
                  className="inline-flex min-h-11 items-center gap-1 rounded-xl px-3 text-sm font-semibold text-[#27343d] transition hover:bg-white disabled:cursor-not-allowed disabled:opacity-40 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#7f3929]"
                >
                  <span className="hidden sm:inline">Next</span>
                  <ArrowRight className="size-4" aria-hidden="true" />
                </button>
              </nav>

              {selectedMonth.services.map((service) => (
                <article
                  key={service.id}
                  className="rounded-[24px] border border-[#d7d0c5] bg-[#fffdf9] p-5 shadow-[0_12px_35px_rgba(71,61,48,0.06)] sm:p-6"
                >
                  <div className="flex flex-wrap items-baseline justify-between gap-3">
                    <div>
                      <p className="text-sm font-semibold text-[#8c4a37]">
                        {serviceDate(service.serviceDate)} · {serviceTime(service.localStartTime)}
                      </p>
                      <h3 className="mt-1 text-xl font-semibold tracking-[-0.02em]">
                        {service.name}
                      </h3>
                    </div>
                    <span className="rounded-full bg-[#ece6dd] px-3 py-1 text-xs font-semibold text-[#5f5a53]">
                      {worshipSlotLabel(service.slot)}
                    </span>
                  </div>
                  {service.assignments.length ? (
                    <dl className="mt-5 grid gap-x-8 gap-y-3 border-t border-[#e5ddd3] pt-5 sm:grid-cols-2">
                      {service.assignments.map((assignment) => (
                        <div key={assignment.id} className="flex items-baseline justify-between gap-3">
                          <dt className="text-sm text-[#6a706b]">{assignment.roleName}</dt>
                          <dd className="text-right text-sm font-semibold">{assignment.memberDisplayName}</dd>
                        </div>
                      ))}
                    </dl>
                  ) : (
                    <p className="mt-5 border-t border-[#e5ddd3] pt-5 text-sm text-[#6a706b]">
                      Duties will appear here after they are assigned and published.
                    </p>
                  )}
                </article>
              ))}
            </>
          ) : (
            <section className="rounded-[24px] border border-[#d7d0c5] bg-[#fffdf9] p-6 text-sm leading-6 text-[#606861]">
              No published services are scheduled yet.
            </section>
          )}
        </section>

        {/*
          The temporary admin PIN link is only drawn when a PIN is actually
          configured, and the server decides — `adminAccessAvailable` comes from
          `hasTemporaryAdminPin()`. Section 10 removes that PIN, so this footer
          disappears with it rather than pointing the congregation at a form that
          can only fail.
        */}
        {adminAccessAvailable ? (
          <footer className="mt-12 border-t border-[#d7d0c5] pt-6 text-center">
            <Link
              href="/worship/admin-access"
              className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-[#bdb4a8] bg-white px-4 py-2.5 text-sm font-semibold text-[#27343d] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#7f3929]"
            >
              <LockKeyhole className="size-4" aria-hidden="true" />
              Temporary Admin access
            </Link>
            <p className="mt-3 text-xs leading-5 text-[#6b716d]">
              Temporary launch access. Turn this off after the member sign-in rollout.
            </p>
          </footer>
        ) : null}
      </div>
    </main>
  );
}
