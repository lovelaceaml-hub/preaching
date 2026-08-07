import Link from "next/link";
import { ArrowRight, CalendarDays, DoorOpen, LockKeyhole, MapPinned, UserRoundPlus } from "lucide-react";
import { cookies } from "next/headers";
import {
  PARTNER_LEGACY_SESSION_COOKIE,
  PARTNER_SESSION_COOKIE,
} from "@/lib/partner/http";
import { actorFromSessionToken } from "@/lib/partner/service";
import { isCompanionConfinedToPilot } from "@/lib/partner/companion-access";
import { isPublicDemoMode } from "@/lib/public-demo";
import { isTemporaryPublicWorshipAccessEnabled } from "@/lib/worship/flags";

export const dynamic = "force-dynamic";

export default async function HomePage() {
  const publicDemo = isPublicDemoMode();
  const cookieStore = publicDemo ? null : await cookies();
  const token = cookieStore
    ? cookieStore.get(PARTNER_SESSION_COOKIE)?.value ||
      cookieStore.get(PARTNER_LEGACY_SESSION_COOKIE)?.value
    : undefined;
  const actor = publicDemo ? null : await actorFromSessionToken(token).catch(() => null);
  const preachingEnabled = publicDemo || process.env.PREACHING_COMPANION_ENABLED === "true";
  const preachingConfined = isCompanionConfinedToPilot();
  const roomsEnabled = process.env.STUDY_ROOMS_ENABLED === "true";
  const temporaryPublicWorshipAccess = isTemporaryPublicWorshipAccessEnabled();

  return (
    <main className="min-h-screen bg-[#f4f1eb] text-[#27343d]">
      <a
        href="#lv-zion-modules"
        className="fixed left-3 top-3 z-50 -translate-y-24 rounded-xl bg-[#27343d] px-4 py-3 font-semibold text-white transition-transform focus:translate-y-0"
      >
        Skip to apps
      </a>
      <div className="mx-auto flex min-h-screen max-w-6xl flex-col px-5 py-8 sm:px-8 lg:px-12">
        <header className="flex items-center justify-between border-b border-[#d7d0c5] pb-5">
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
          ) : publicDemo || temporaryPublicWorshipAccess ? null : (
            <div className="flex items-center gap-2">
              <Link
                href="/partner/request-access"
                className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-[#bdb4a8] bg-white px-4 py-2.5 text-sm font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#7f3929]"
              >
                <UserRoundPlus className="size-4" aria-hidden="true" />
                Request access
              </Link>
              <Link
                href="/partner/access?returnTo=/"
                className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-[#27343d] px-4 py-2.5 text-sm font-semibold text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#7f3929]"
              >
                <LockKeyhole className="size-4" aria-hidden="true" />
                Sign in
              </Link>
            </div>
          )}
        </header>

        <section className="grid flex-1 items-center gap-10 py-12 lg:grid-cols-[0.8fr_1.2fr]">
          <div>
            <p className="text-sm font-semibold uppercase tracking-[0.16em] text-[#8c4a37]">
              {publicDemo ? "Temporary public access" : "One private account"}
            </p>
            <h1 className="mt-4 max-w-xl text-4xl font-semibold leading-[1.04] tracking-[-0.045em] sm:text-6xl">
              Your service and ministry work, in one place.
            </h1>
            <p className="mt-5 max-w-lg text-base leading-7 text-[#606861]">
              {publicDemo
                ? "Worship Duty and Study Rooms show their current Firebase schedules. Preaching remains a sample-only preview while sign-in stays off."
                : temporaryPublicWorshipAccess
                ? "Worship Duty is open to view while member sign-in is being completed."
                : preachingEnabled && roomsEnabled
                  ? "Worship Duty, Preaching, and Study Rooms are open. One sign-in covers all three."
                  : preachingEnabled
                    ? "Worship Duty and Preaching are open. Study Rooms will appear here after its verified migration."
                    : roomsEnabled
                      ? "Worship Duty and Study Rooms are open. Preaching will appear here when its release is ready."
                      : "Worship Duty opens first. Preaching and Study Rooms will appear here when their releases are ready."}
            </p>
          </div>

          <div id="lv-zion-modules" className="grid gap-4" tabIndex={-1}>
            <ModuleCard
              href={publicDemo ? "/demo/worship" : actor || temporaryPublicWorshipAccess ? "/worship" : "/partner/access?returnTo=/worship"}
              icon={<CalendarDays className="size-6" aria-hidden="true" />}
              eyebrow={publicDemo ? "Live schedule" : "Available now"}
              title="Worship Duty"
              description={publicDemo ? "See the same current published schedule as the Worship Duty Firebase app." : "See the published schedule, review your duties, and coordinate your department."}
              action={publicDemo ? "Open live schedule" : actor || temporaryPublicWorshipAccess ? "Open Worship Duty" : "Sign in to open"}
            />
            <ModuleCard
              href={publicDemo ? "/demo/preaching" : actor && preachingEnabled ? "/partner" : undefined}
              icon={<MapPinned className="size-6" aria-hidden="true" />}
              eyebrow={
                publicDemo
                  ? "Not released yet · Demo view"
                  : preachingEnabled
                  ? preachingConfined
                    ? "Available to approved accounts"
                    : "Available now"
                  : "Preparing for release"
              }
              title="Preaching"
              description="Plan assignments, places, contacts, follow-ups, and Bible studies."
              action={publicDemo ? "Open demo" : preachingEnabled ? "Open Preaching" : "Not released yet"}
            />
            <ModuleCard
              href={
                publicDemo
                  ? "/demo/rooms"
                  : roomsEnabled
                  ? actor
                    ? "/rooms"
                    : "/partner/access?returnTo=/rooms"
                  : undefined
              }
              icon={<DoorOpen className="size-6" aria-hidden="true" />}
              eyebrow={publicDemo ? "Live schedule" : roomsEnabled ? "Available now" : "Preparing for release"}
              title="Study Rooms"
              description={publicDemo ? "See the same current room schedule as the public Firebase lobby display." : "Reserve a study room, whiteboard, or TV for Tuesday or Saturday."}
              action={publicDemo ? "Open live schedule" : roomsEnabled ? (actor ? "Open Study Rooms" : "Sign in to open") : "Not released yet"}
              tone="rooms"
            />
          </div>
        </section>

        <footer className="border-t border-[#d7d0c5] pt-5 text-sm text-[#6b716d]">
          {publicDemo
            ? "Worship Duty and Study Rooms use their established public Firebase schedules. Preaching is fictional; sign-in, private records, and reservation notes stay unavailable."
            : temporaryPublicWorshipAccess
            ? "The published Worship schedule is open to everyone during this temporary launch."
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
      <div className="flex items-start justify-between gap-5">
        <span className={`grid size-12 shrink-0 place-items-center rounded-2xl ${iconClass}`}>
          {icon}
        </span>
        <span className="text-xs font-semibold uppercase tracking-[0.12em] text-[#7a746c]">
          {eyebrow}
        </span>
      </div>
      <h2 className="mt-8 text-2xl font-semibold tracking-[-0.025em]">{title}</h2>
      <p className="mt-2 max-w-xl text-sm leading-6 text-[#656b66]">{description}</p>
      <span className={`mt-7 inline-flex min-h-11 items-center gap-2 text-sm font-semibold ${actionClass}`}>
        {action}
        {href ? <ArrowRight className="size-4" aria-hidden="true" /> : null}
      </span>
    </>
  );

  return href ? (
    <Link
      href={href}
      className={`rounded-[24px] border border-[#d7d0c5] bg-[#fffdf9] p-6 shadow-[0_12px_35px_rgba(71,61,48,0.06)] transition-transform hover:-translate-y-0.5 focus-visible:outline-2 focus-visible:outline-offset-4 sm:p-7 ${focusClass}`}
    >
      {content}
    </Link>
  ) : (
    <section
      className="rounded-[24px] border border-[#d7d0c5] bg-[#ebe8e2] p-6 text-[#5f6661] sm:p-7"
    >
      {content}
    </section>
  );
}
