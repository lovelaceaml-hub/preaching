import Link from "next/link";
import {
  ArrowRight,
  CalendarDays,
  DoorOpen,
  LockKeyhole,
  ShieldCheck,
  UserRoundPlus,
} from "lucide-react";

import { LvZionHomeStatus } from "@/components/LvZionHomeStatus";
import type {
  MemberHomeModel,
  MemberHomeModule,
} from "@/lib/lv-zion-member-home";
import { memberHomeAccountLabel } from "@/lib/lv-zion-member-home";

function ModuleIcon({ module }: { module: MemberHomeModule }) {
  if (module.key === "worship") return <CalendarDays className="size-[22px] sm:size-6" aria-hidden="true" />;
  if (module.key === "rooms") return <DoorOpen className="size-[22px] sm:size-6" aria-hidden="true" />;
  return <LockKeyhole className="size-[22px] sm:size-6" aria-hidden="true" />;
}

function toneFor(module: MemberHomeModule): "worship" | "rooms" | "muted" {
  if (module.key === "worship") return "worship";
  if (module.key === "rooms") return "rooms";
  return "muted";
}

function moduleCardClasses(module: MemberHomeModule): {
  card: string;
  icon: string;
  action: string;
  focus: string;
} {
  const tone = toneFor(module);
  if (tone === "rooms") {
    return {
      card: "border-[#d7d0c5] bg-[#fffdf9]",
      icon: "bg-[#e4efea] text-[#347e72]",
      action: "bg-[#347e72] text-white",
      focus: "focus-visible:outline-[#347e72]",
    };
  }
  if (tone === "worship") {
    return {
      card: "border-[#d7d0c5] bg-[#fffdf9]",
      icon: "bg-[#ebe3d8] text-[#7f3929]",
      action: "bg-[#8f3c28] text-white",
      focus: "focus-visible:outline-[#7f3929]",
    };
  }
  return {
    card: "border-[#d7d0c5] bg-[#fffdf9]",
    icon: "bg-[#eee9e2] text-[#6e746f]",
    action: "bg-transparent text-[#6e746f]",
    focus: "focus-visible:outline-[#6e746f]",
  };
}

function ModuleCard({
  module,
  supportMode = false,
}: {
  module: MemberHomeModule;
  supportMode?: boolean;
}) {
  const classes = moduleCardClasses(module);
  const isMuted = module.accessState === "coming-soon"
    || module.accessState === "archived"
    || module.accessState === "unavailable"
    || module.accessState === "denied"
    || module.accessState === "informational-request";
  const actionTarget = supportMode ? "/?view=module-access" : module.actionHref;
  const content = (
    <>
      <div className="flex items-start gap-3.5 sm:gap-5">
        <span className={`grid size-11 shrink-0 place-items-center rounded-2xl sm:size-12 ${classes.icon}`}>
          <ModuleIcon module={module} />
        </span>
        <div className="min-w-0 flex-1">
          <h2 className="text-xl font-bold leading-[1.15] tracking-[-0.02em] sm:text-2xl sm:tracking-[-0.025em]">{module.displayName}</h2>
          <p className="mt-[14px] text-sm font-bold uppercase leading-[1.55] tracking-[0.12em] text-[#7a746c] sm:mt-[5px] sm:text-xs sm:leading-[1.45]">
            {module.eyebrow}
          </p>
        </div>
      </div>
      <p className="mt-[14px] max-w-[540px] text-sm leading-[1.55] text-[#606861] sm:mt-4">
        {module.description}
      </p>
      {actionTarget ? (
        <Link
          href={actionTarget}
          className={`mt-4 inline-flex min-h-11 items-center justify-center gap-2 rounded-xl px-4 text-sm font-bold sm:mt-[18px] sm:px-[18px] ${classes.action} ${classes.focus} focus-visible:outline-2 focus-visible:outline-offset-3`}
          data-module-action={module.key}
        >
          {module.action}
          <ArrowRight className="size-4" aria-hidden="true" />
        </Link>
      ) : (
        <span
          className={`mt-4 inline-flex min-h-11 items-center gap-2 text-sm font-bold sm:mt-[18px] ${isMuted ? "text-[#6e746f]" : classes.action}`}
          aria-disabled="true"
          data-module-action={module.key}
        >
          {module.action}
        </span>
      )}
    </>
  );

  return (
    <article
      className={`rounded-[24px] border p-[18px] shadow-[0_12px_35px_rgba(71,61,48,0.06)] sm:p-[22px] ${classes.card} ${isMuted ? "text-[#5f6661]" : ""}`}
      data-module-key={module.key}
      data-module-state={module.accessState}
    >
      {content}
    </article>
  );
}

export function LvZionMemberHome({
  model,
  publicDemo = false,
  supportMode = false,
}: {
  model: MemberHomeModel;
  publicDemo?: boolean;
  supportMode?: boolean;
}) {
  return (
    <main
      id="main-content"
      className="min-h-screen bg-[#f4f1eb] text-[#27343d]"
      style={{ fontFamily: "system-ui, var(--font-instrument-sans), sans-serif", lineHeight: 1.45 }}
      data-home-state={model.state}
      data-design-ready
    >
      <a
        href="#lv-zion-modules"
        className="fixed left-3 top-3 z-50 -translate-y-24 rounded-xl bg-[#27343d] px-4 py-3 font-semibold text-white transition-transform focus:translate-y-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#7f3929]"
      >
        Skip to apps
      </a>
      <div className="mx-auto flex min-h-screen w-full max-w-[1152px] flex-col px-5 pt-6 pb-5 sm:px-8 sm:pt-6 sm:pb-5 lg:px-0 lg:pt-8 lg:pb-7">
        <header className="flex items-center justify-between border-b border-[#d7d0c5] pb-4 sm:pb-5 lg:pb-[18px]">
          <Link
            href="/"
            className="rounded-lg text-lg font-bold tracking-[-0.02em] focus-visible:outline-2 focus-visible:outline-offset-3 focus-visible:outline-[#7f3929]"
          >
            LV Zion
          </Link>
          {model.signedIn ? (
            <Link
              href="/me"
              className="min-h-11 rounded-xl border border-[#bdb4a8] bg-white px-3.5 py-2.5 text-sm font-bold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#7f3929] sm:px-4"
            >
              {memberHomeAccountLabel(model.displayName)}
            </Link>
          ) : publicDemo || model.state === "error" ? null : (
            <div className="flex items-center gap-2">
              <Link
                href="/signup"
                className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-[#bdb4a8] bg-white px-3.5 py-2.5 text-sm font-bold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#7f3929] sm:px-4"
              >
                <UserRoundPlus className="size-4" aria-hidden="true" />
                Sign up
              </Link>
              <Link
                href="/signin"
                className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-[#27343d] px-3.5 py-2.5 text-sm font-bold text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#7f3929] sm:px-4"
              >
                <LockKeyhole className="size-4" aria-hidden="true" />
                Sign in
              </Link>
            </div>
          )}
        </header>

        <section className="grid items-center gap-6 py-7 pb-[26px] sm:py-10 lg:grid-cols-[0.8fr_1.2fr] lg:gap-12 lg:py-0 lg:pt-14 lg:pb-12">
          <div className="member-home-hero">
            <p className="text-xs font-bold uppercase leading-[1.45] tracking-[0.16em] text-[#8c4a37] sm:text-sm lg:text-[13px]">
              {publicDemo ? "Open to view" : model.signedIn ? "One private account" : "One private account"}
            </p>
            <h1 className="mt-3 max-w-xl text-[30px] font-bold leading-[1.08] tracking-[-0.035em] sm:mt-4 sm:text-5xl sm:tracking-[-0.045em] lg:mt-4 lg:max-w-[510px] lg:text-[58px]">
              Your service and ministry work, in one place.
            </h1>
            <p className="mt-4 max-w-lg text-base leading-6 tracking-[-0.025em] text-[#606861] sm:mt-5 sm:leading-7 sm:tracking-normal lg:mt-5 lg:max-w-[470px] lg:leading-[1.7]">
              {model.heroDescription}
            </p>
            {model.signedIn ? (
              <p className="mt-[18px] max-w-lg rounded-2xl border border-[#ddd6ca] bg-[#faf8f4] px-[14px] py-3 text-[13px] leading-[1.55] text-[#5f6661] sm:text-sm lg:mt-6 lg:max-w-[500px] lg:px-4 lg:py-[14px]">
                Private to signed-in LV Zion members. Your access is managed by an administrator.
              </p>
            ) : publicDemo ? (
              <p className="mt-5 max-w-lg rounded-2xl border border-[#ddd6ca] bg-[#faf8f4] px-4 py-3 text-[13px] leading-5 text-[#5f6661] sm:text-sm">
                Member sign-in is not open yet. Nothing here needs an account today.
              </p>
            ) : null}
            <LvZionHomeStatus state={model.state} />
          </div>

          <div id="lv-zion-modules" className="grid gap-3.5 sm:gap-4" tabIndex={-1}>
            {model.noAppsYet ? (
              <p className="rounded-2xl border border-[#ddd6ca] bg-[#faf8f4] px-4 py-3 text-base font-semibold leading-6 text-[#655f57]">
                No apps yet. Ask your coordinator.
              </p>
            ) : null}
            {model.modules.map((module) => (
              <ModuleCard key={module.key} module={module} supportMode={supportMode} />
            ))}
            {supportMode ? (
              <Link
                href="/?view=activity"
                className="inline-flex min-h-11 items-center justify-between gap-3 rounded-2xl border border-[#d7d0c5] bg-[#faf8f4] px-4 py-3 text-sm font-bold text-[#27343d] focus-visible:outline-2 focus-visible:outline-offset-3 focus-visible:outline-[#7f3929]"
                data-activity-entry
              >
                <span className="inline-flex items-center gap-2">
                  <ShieldCheck className="size-4 text-[#347e72]" aria-hidden="true" />
                  View member activity
                </span>
                <ArrowRight className="size-4" aria-hidden="true" />
              </Link>
            ) : null}
            {model.isAppAdmin ? (
              <Link
                href="/manage"
                className="inline-flex min-h-11 items-center justify-between gap-3 rounded-2xl border border-[#d7d0c5] bg-[#faf8f4] px-4 py-3 text-sm font-bold text-[#27343d] focus-visible:outline-2 focus-visible:outline-offset-3 focus-visible:outline-[#7f3929]"
                data-admin-entry
              >
                <span className="inline-flex items-center gap-2">
                  <ShieldCheck className="size-4 text-[#347e72]" aria-hidden="true" />
                  Administrator
                </span>
                <ArrowRight className="size-4" aria-hidden="true" />
              </Link>
            ) : null}
          </div>
        </section>

        <footer className="border-t border-[#d7d0c5] pt-4 text-[13px] leading-[1.55] text-[#656b67] sm:pt-5 sm:text-sm lg:pt-[18px] lg:text-sm">
          {publicDemo
            ? "Worship Duty and Study Rooms show published schedules only. Preaching is not available yet. Personal records, reservation notes, and sign-in stay closed."
            : model.signedIn
              ? "Private to signed-in LV Zion members. Your account stays private."
              : model.state === "error"
                ? "The member view is temporarily unavailable. Try again later."
              : (
                <>
                  Private to signed-in LV Zion members. New here?{" "}
                  <Link
                    href="/signup"
                    className="font-semibold text-[#7f3929] underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#7f3929]"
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
