import Link from "next/link";
import { ArrowRight, CalendarDays, DoorOpen, LockKeyhole, UserRoundPlus } from "lucide-react";
import { cookies } from "next/headers";
import {
  PARTNER_LEGACY_SESSION_COOKIE,
  PARTNER_SESSION_COOKIE,
} from "@/lib/partner/http";
import { actorFromSessionToken } from "@/lib/partner/service";
import { isPublicDemoMode } from "@/lib/public-demo";

export const dynamic = "force-dynamic";

// Backstop only. Every database call carries its own client-side deadline
// (src/lib/db/connection.ts), so a render should never come near this — but the
// platform default is 300 seconds, which is a long time to hold a member.
export const maxDuration = 60;

export default async function HomePage() {
  const publicDemo = isPublicDemoMode();
  const cookieStore = publicDemo ? null : await cookies();
  const token = cookieStore
    ? cookieStore.get(PARTNER_SESSION_COOKIE)?.value ||
      cookieStore.get(PARTNER_LEGACY_SESSION_COOKIE)?.value
    : undefined;
  const actor = publicDemo ? null : await actorFromSessionToken(token).catch(() => null);
  const roomsEnabled = process.env.STUDY_ROOMS_ENABLED === "true";
  const worshipAccess = Boolean(actor?.modules.worship);
  const roomsAccess = roomsEnabled && Boolean(actor?.modules.rooms);
  const noAppsYet = Boolean(actor) && !worshipAccess && !roomsAccess;
  const accountDescription = publicDemo
    ? "Worship Duty and Study Rooms show the church’s current published schedules. Preaching will appear here when its release is ready."
    : noAppsYet
      ? "Your account is ready, but no apps have been added yet."
      : actor && worshipAccess && roomsAccess
        ? "Worship Duty and Study Rooms are open. Preaching will appear here when its release is ready."
        : actor && worshipAccess
          ? "Worship Duty is on your account. Study Rooms will appear here when their release is ready."
          : actor && roomsAccess
            ? "Study Rooms are on your account. Worship Duty will appear here when your coordinator adds it."
            : roomsEnabled
              ? "Worship Duty and Study Rooms are open. Preaching will appear here when its release is ready."
              : "Worship Duty opens first. Preaching and Study Rooms will appear here when their releases are ready.";

  return (
    <main className="min-h-screen bg-[#f4f1eb] text-[#27343d]">
      <a
        href="#lv-zion-modules"
        className="fixed left-3 top-3 z-50 -translate-y-24 rounded-xl bg-[#27343d] px-4 py-3 font-semibold text-white transition-transform focus:translate-y-0"
      >
        Skip to apps
      </a>
      <div className="mx-auto flex min-h-screen max-w-6xl flex-col px-5 py-6 sm:px-8 sm:py-8 lg:px-12">
        <header className="flex items-center justify-between border-b border-[#d7d0c5] pb-4 sm:pb-5">
          <Link href="/" className="text-lg font-semibold tracking-[-0.02em]">
            LV Zion
          </Link>
          {actor ? (
            <Link
              href="/partner/me"
              className="min-h-11 rounded-xl border border-[#bdb4a8] bg-white px-4 py-2.5 text-sm font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#7f3929]"
            >
              {actor.user.displayName}
            </Link>
          ) : publicDemo ? null : (
            <div className="flex items-center gap-2">
              <Link
                href="/signup"
                className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-[#bdb4a8] bg-white px-4 py-2.5 text-sm font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#7f3929]"
              >
                <UserRoundPlus className="size-4" aria-hidden="true" />
                Sign up
              </Link>
              <Link
                href="/signin"
                className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-[#27343d] px-4 py-2.5 text-sm font-semibold text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#7f3929]"
              >
                <LockKeyhole className="size-4" aria-hidden="true" />
                Sign in
              </Link>
            </div>
          )}
        </header>

        {/*
          The hero used to fill an entire phone screen on its own, so the first
          thing a visitor saw was a headline and the second thing was more
          headline. The three apps are the page; the words are the caption. On a
          390-tall phone the first card now begins above the fold.
        */}
        <section className="grid flex-1 items-center gap-8 py-7 sm:py-10 lg:grid-cols-[0.8fr_1.2fr] lg:gap-10 lg:py-12">
          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.16em] text-[#8c4a37] sm:text-sm">
              {publicDemo ? "Open to view" : "One private account"}
            </p>
            <h1 className="mt-3 max-w-xl text-[30px] font-semibold leading-[1.08] tracking-[-0.035em] sm:mt-4 sm:text-5xl sm:tracking-[-0.045em] lg:text-6xl">
              Your service and ministry work, in one place.
            </h1>
            <p className="mt-4 max-w-lg text-[15px] leading-6 text-[#606861] sm:mt-5 sm:text-base sm:leading-7">
              {accountDescription}
            </p>
            {publicDemo ? (
              <p className="mt-5 max-w-lg rounded-2xl border border-[#ddd6ca] bg-[#faf8f4] px-4 py-3 text-[13px] leading-5 text-[#5f6661] sm:text-sm">
                Member sign-in isn&rsquo;t open yet. You&rsquo;ll hear from the
                church when it is &mdash; nothing here needs an account today.
              </p>
            ) : null}
          </div>

          {noAppsYet ? (
            <p className="rounded-2xl border border-[#ddd6ca] bg-[#faf8f4] px-4 py-3 text-sm font-semibold leading-6 text-[#655f57]">
              No apps yet — ask your coordinator.
            </p>
          ) : null}

          <div id="lv-zion-modules" className="grid gap-3.5 sm:gap-4" tabIndex={-1}>
            <ModuleCard
              href={
                publicDemo
                  ? "/demo/worship"
                  : actor
                    ? worshipAccess
                      ? "/worship"
                      : undefined
                    : "/signin?returnTo=/worship"
              }
              icon={<CalendarDays className="size-6" aria-hidden="true" />}
              eyebrow={
                publicDemo
                  ? "Live schedule"
                  : actor && !worshipAccess
                    ? "Not on your account"
                    : "Available now"
              }
              title="Worship Duty"
              description={
                publicDemo
                  ? "The same published schedule the church posts for each service."
                  : actor && !worshipAccess
                    ? "Ask your coordinator to add Worship Duty to your account."
                    : "See the published schedule, review your duties, and coordinate your department."
              }
              action={
                publicDemo
                  ? "See the schedule"
                  : actor
                    ? worshipAccess
                      ? "Open Worship Duty"
                      : "Ask your coordinator"
                    : "Sign in to open"
              }
            />
            <ModuleCard
              icon={<LockKeyhole className="size-6" aria-hidden="true" />}
              eyebrow="Coming soon"
              title="Preaching"
              description="Preaching will appear here when its release is ready."
              action="Coming soon"
            />
            <ModuleCard
              href={
                publicDemo
                  ? "/demo/rooms"
                  : roomsEnabled
                  ? actor
                    ? roomsAccess
                      ? "/rooms"
                      : undefined
                    : "/signin?returnTo=/rooms"
                  : undefined
              }
              icon={<DoorOpen className="size-6" aria-hidden="true" />}
              eyebrow={
                publicDemo
                  ? "Live schedule"
                  : !roomsEnabled
                    ? "Preparing for release"
                    : actor && !roomsAccess
                      ? "Not on your account"
                      : "Available now"
              }
              title="Study Rooms"
              description={
                publicDemo
                  ? "The same room schedule shown on the display in the lobby."
                  : !roomsEnabled
                    ? "Reserve a study room, whiteboard, or TV for Tuesday or Saturday."
                    : actor && !roomsAccess
                      ? "Ask your coordinator to add Study Rooms to your account."
                      : "Reserve a study room, whiteboard, or TV for Tuesday or Saturday."
              }
              action={
                publicDemo
                  ? "See the schedule"
                  : !roomsEnabled
                    ? "Not released yet"
                    : actor
                      ? roomsAccess
                        ? "Open Study Rooms"
                        : "Ask your coordinator"
                      : "Sign in to open"
              }
              tone="rooms"
            />
          </div>
        </section>

        {/*
          #6b716d on this warm paper measures 4.42:1 — just under the 4.5:1 that
          WCAG 2.2 AA requires, and axe flags it as serious. #656b67 is the same
          grey a shade deeper and measures 4.83:1.
        */}
        <footer className="border-t border-[#d7d0c5] pt-4 text-[13px] leading-5 text-[#656b67] sm:pt-5 sm:text-sm">
          {publicDemo
            ? "Worship Duty and Study Rooms show published schedules only. Preaching is not available yet. Personal records, reservation notes, and sign-in stay closed."
            : actor
            ? "Private to signed-in LV Zion members."
            : (
              <>
                Private to signed-in LV Zion members. New here?{" "}
                <Link
                  href="/partner/request-access"
                  className="font-semibold text-[#7f3929] underline underline-offset-4"
                >
                  Ask for an account
                </Link>
                .
              </>
            )}
        </footer>
      </div>
    </main>
  );
}

function ModuleCard({
  href,
  icon,
  eyebrow,
  title,
  description,
  action,
  tone = "warm",
}: {
  href?: string;
  icon: React.ReactNode;
  eyebrow: string;
  title: string;
  description: string;
  action: string;
  tone?: "warm" | "rooms";
}) {
  const iconClass = tone === "rooms"
    ? "bg-[#e4efea] text-[#347e72]"
    : "bg-[#ebe3d8] text-[#7f3929]";
  const actionClass = tone === "rooms" ? "text-[#2f756a]" : "text-[#7f3929]";
  const focusClass = tone === "rooms"
    ? "focus-visible:outline-[#347e72]"
    : "focus-visible:outline-[#7f3929]";
  const content = (
    <>
      {/*
        Phone puts the icon beside the name so the card leads with what it is;
        the eyebrow sits under the name where it has a full line and stops
        wrapping mid-phrase. Desktop keeps the original airy two-corner header.
      */}
      <div className="flex items-start gap-3.5 sm:justify-between sm:gap-5">
        <span className={`grid size-11 shrink-0 place-items-center rounded-2xl sm:size-12 ${iconClass}`}>
          {icon}
        </span>
        <div className="min-w-0 flex-1 sm:hidden">
          <h2 className="text-xl font-semibold tracking-[-0.02em]">{title}</h2>
          <p className="mt-0.5 text-[11px] font-semibold uppercase tracking-[0.12em] text-[#7a746c]">
            {eyebrow}
          </p>
        </div>
        <span className="hidden text-xs font-semibold uppercase tracking-[0.12em] text-[#7a746c] sm:inline">
          {eyebrow}
        </span>
      </div>
      <h2 className="mt-8 hidden text-2xl font-semibold tracking-[-0.025em] sm:block">{title}</h2>
      <p className="mt-3 max-w-xl text-sm leading-6 text-[#656b66] sm:mt-2">{description}</p>
      <span className={`mt-4 inline-flex min-h-11 items-center gap-2 text-sm font-semibold sm:mt-7 ${actionClass}`}>
        {action}
        {href ? <ArrowRight className="size-4" aria-hidden="true" /> : null}
      </span>
    </>
  );

  return href ? (
    <Link
      href={href}
      className={`rounded-[24px] border border-[#d7d0c5] bg-[#fffdf9] p-5 shadow-[0_12px_35px_rgba(71,61,48,0.06)] transition-transform hover:-translate-y-0.5 focus-visible:outline-2 focus-visible:outline-offset-4 sm:p-7 ${focusClass}`}
    >
      {content}
    </Link>
  ) : (
    <section
      className="rounded-[24px] border border-[#d7d0c5] bg-[#ebe8e2] p-5 text-[#5f6661] sm:p-7"
    >
      {content}
    </section>
  );
}
