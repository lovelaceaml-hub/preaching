import {
  ArrowLeft,
  CalendarDays,
  CheckCircle2,
  Clock3,
  LockKeyhole,
  Settings2,
} from "lucide-react";
import { cookies } from "next/headers";
import Link from "next/link";
import { redirect } from "next/navigation";

import {
  PARTNER_LEGACY_SESSION_COOKIE,
  PARTNER_SESSION_COOKIE,
} from "@/lib/partner/http";
import { actorFromSessionToken } from "@/lib/partner/service";
import { getWorshipSnapshot } from "@/lib/worship/db";
import type {
  WorshipAppSnapshot,
  WorshipPublishedService,
} from "@/lib/worship/types";
import { MemberDutyActions } from "@/components/worship/MemberDutyActions";

export const dynamic = "force-dynamic";

function longDate(value: string): string {
  return new Intl.DateTimeFormat("en-US", {
    weekday: "long",
    month: "long",
    day: "numeric",
    timeZone: "America/Los_Angeles",
  }).format(new Date(`${value}T12:00:00-07:00`));
}

function displayTime(value: string): string {
  const [hours = "0", minutes = "00"] = value.split(":");
  const hour = Number(hours);
  return `${hour % 12 || 12}:${minutes} ${hour >= 12 ? "PM" : "AM"}`;
}

export default async function WorshipPage() {
  const cookieStore = await cookies();
  const token =
    cookieStore.get(PARTNER_SESSION_COOKIE)?.value ||
    cookieStore.get(PARTNER_LEGACY_SESSION_COOKIE)?.value;
  const actor = await actorFromSessionToken(token).catch(() => null);
  if (!actor) redirect("/partner/access?returnTo=/worship");

  let snapshot: WorshipAppSnapshot | null = null;
  let unavailable = false;
  try {
    snapshot = await getWorshipSnapshot(actor.user.id);
  } catch {
    unavailable = true;
  }

  return (
    <main className="min-h-screen bg-[#f4f1eb] text-[#27343d]">
      <a
        href="#schedule-heading"
        className="fixed left-3 top-3 z-50 -translate-y-24 rounded-xl bg-[#27343d] px-4 py-3 font-semibold text-white transition-transform focus:translate-y-0"
      >
        Skip to schedule
      </a>
      <div className="mx-auto min-h-screen max-w-6xl px-4 py-5 sm:px-8 sm:py-8">
        <header className="flex flex-wrap items-center justify-between gap-4 border-b border-[#d7d0c5] pb-5">
          <div className="flex min-w-0 items-center gap-3">
            <Link
              href="/"
              aria-label="Back to LV Zion"
              className="grid size-11 shrink-0 place-items-center rounded-xl border border-[#c9c1b7] bg-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#7f3929]"
            >
              <ArrowLeft className="size-5" aria-hidden="true" />
            </Link>
            <div className="min-w-0">
              <p className="truncate text-sm font-medium text-[#74756f]">
                LV Zion
              </p>
              <h1 className="truncate text-xl font-semibold tracking-[-0.025em]">
                Worship Duty
              </h1>
            </div>
          </div>
          <Link
            href="/partner/me"
            className="min-h-11 rounded-xl border border-[#c9c1b7] bg-white px-4 py-2.5 text-sm font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#7f3929]"
          >
            {actor.user.displayName}
          </Link>
        </header>

        <div className="grid gap-8 py-8 lg:grid-cols-[minmax(0,1fr)_18rem]">
          <section aria-labelledby="schedule-heading">
            <p className="text-sm font-semibold uppercase tracking-[0.14em] text-[#8c4a37]">
              Published schedule
            </p>
            <h2
              id="schedule-heading"
              className="mt-2 text-3xl font-semibold tracking-[-0.04em] sm:text-4xl"
            >
              Your upcoming services
            </h2>

            {unavailable || !snapshot || snapshot.services.length === 0 ? (
              <EmptySchedule unavailable={unavailable} />
            ) : (
              <div className="mt-7 grid gap-4">
                {snapshot.services.map((service) => (
                  <ServiceCard key={service.id} service={service} />
                ))}
              </div>
            )}
          </section>

          <aside className="space-y-4" aria-label="Worship Duty status">
            <section className="rounded-2xl border border-[#d7d0c5] bg-[#fffdf9] p-5">
              <div className="flex items-center gap-3">
                <span className="grid size-10 place-items-center rounded-xl bg-[#e6eee9] text-[#315b48]">
                  <LockKeyhole className="size-5" aria-hidden="true" />
                </span>
                <div>
                  <h2 className="font-semibold">Private schedule</h2>
                  <p className="text-sm text-[#6d716c]">
                    Visible only after sign-in
                  </p>
                </div>
              </div>
            </section>

            {snapshot?.capabilities.accountRole !== "member" ? (
              <section className="rounded-2xl border border-[#d7d0c5] bg-[#fffdf9] p-5">
                <Settings2 className="size-5 text-[#8c4a37]" aria-hidden="true" />
                <h2 className="mt-4 font-semibold">Coordinator workspace</h2>
                <p className="mt-2 text-sm leading-6 text-[#6d716c]">
                  The operating layout is waiting for the approved design
                  direction before final styling.
                </p>
                <Link
                  href="/worship-directions"
                  className="mt-4 inline-flex min-h-11 items-center rounded-xl bg-[#27343d] px-4 py-2.5 text-sm font-semibold text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#7f3929]"
                >
                  Compare directions
                </Link>
              </section>
            ) : null}
          </aside>
        </div>
      </div>
    </main>
  );
}

function EmptySchedule({ unavailable }: { unavailable: boolean }) {
  return (
    <section className="mt-7 rounded-3xl border border-dashed border-[#c9c1b7] bg-[#fffdf9] px-5 py-12 text-center sm:px-10">
      <CalendarDays className="mx-auto size-7 text-[#8c4a37]" aria-hidden="true" />
      <h3 className="mt-4 text-xl font-semibold">Not published yet</h3>
      <p className="mx-auto mt-2 max-w-md text-sm leading-6 text-[#6d716c]">
        {unavailable
          ? "Worship Duty is being prepared. The existing schedule remains unchanged while the secure version is tested."
          : "When a coordinator publishes the next schedule, it will appear here automatically."}
      </p>
    </section>
  );
}

function ServiceCard({ service }: { service: WorshipPublishedService }) {
  const ownAssignments = service.assignments.filter(
    (assignment) => assignment.isOwnDuty,
  );
  return (
    <article
      className={[
        "rounded-3xl border p-5 sm:p-6",
        ownAssignments.length > 0
          ? "border-[#a7634d] bg-[#fffaf4] shadow-[0_10px_30px_rgba(100,70,47,0.08)]"
          : "border-[#d7d0c5] bg-[#fffdf9]",
      ].join(" ")}
    >
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="text-sm font-semibold text-[#8c4a37]">
            {longDate(service.serviceDate)}
          </p>
          <h3 className="mt-1 text-xl font-semibold">{service.name}</h3>
        </div>
        <span className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-[#ebe7df] px-3 py-2 text-sm font-semibold">
          <Clock3 className="size-4" aria-hidden="true" />
          {displayTime(service.localStartTime)}
        </span>
      </div>

      {ownAssignments.length > 0 ? (
        <div className="mt-5 rounded-2xl bg-[#f2e2d6] p-4">
          <p className="flex items-center gap-2 text-sm font-semibold text-[#713827]">
            <CheckCircle2 className="size-4" aria-hidden="true" />
            Your {ownAssignments.length === 1 ? "duty" : "duties"}
          </p>
          <ul className="mt-2 space-y-1 text-sm">
            {ownAssignments.map((assignment) => (
              <li key={assignment.id}>
                {assignment.departmentName} · {assignment.roleName}
                <MemberDutyActions
                  assignmentId={assignment.id}
                  acknowledgedAt={assignment.acknowledgedAt}
                  state={assignment.state}
                />
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      <div className="mt-5 grid gap-3 sm:grid-cols-2">
        {service.assignments.map((assignment) => (
          <div
            key={assignment.id}
            className="rounded-xl border border-[#e1dbd2] bg-white px-4 py-3"
          >
            <p className="text-xs font-semibold uppercase tracking-[0.1em] text-[#77766f]">
              {assignment.roleName}
            </p>
            <p className="mt-1 text-sm font-medium">
              {assignment.memberDisplayName}
            </p>
          </div>
        ))}
      </div>
    </article>
  );
}
