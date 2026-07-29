"use client";

import {
  ArrowLeft,
  ArrowRight,
  BookOpenCheck,
  CalendarDays,
  Check,
  CircleAlert,
  Clock3,
  FileText,
  LoaderCircle,
  MapPin,
  NotebookPen,
  Phone,
  UserRoundPlus,
  UsersRound,
} from "lucide-react";
import Link from "next/link";
import { useMemo, useState } from "react";

type Direction = "companion-path" | "field-notes" | "ready-board";
type CompanionScreen =
  | "today"
  | "report"
  | "contact"
  | "follow-up"
  | "empty"
  | "loading"
  | "error"
  | "success";

const companionScreens: Array<{ id: CompanionScreen; label: string }> = [
  { id: "today", label: "Today" },
  { id: "report", label: "Report" },
  { id: "contact", label: "Contact" },
  { id: "follow-up", label: "Follow-up" },
];

function JourneyRail({ active }: { active: number }) {
  return (
    <ol className="grid grid-cols-4 gap-2" aria-label="Preaching Companion journey">
      {["Assignment", "Record result", "Contact saved", "Follow up"].map((step, index) => (
        <li key={step} className="min-w-0">
          <div className="mb-2 h-1.5 rounded-full bg-[#ded6cc]">
            <div
              className={`h-full rounded-full bg-[#a8563e] transition-[width] motion-reduce:transition-none ${
                index <= active ? "w-full" : "w-1/3 opacity-40"
              }`}
            />
          </div>
          <p className="truncate text-[10px] font-black uppercase tracking-[0.08em] text-[#615e59]">
            {step}
          </p>
        </li>
      ))}
    </ol>
  );
}

function StateMoment({
  screen,
  onRetry,
}: {
  screen: Extract<CompanionScreen, "empty" | "loading" | "error" | "success">;
  onRetry: () => void;
}) {
  const states = {
    empty: {
      icon: CalendarDays,
      eyebrow: "Clear day",
      title: "No assignment today",
      description: "Your next published assignment will appear here with its partner and place.",
      action: "View this week",
    },
    loading: {
      icon: LoaderCircle,
      eyebrow: "Loading",
      title: "Preparing your day",
      description: "Checking your assignment, shared follow-ups, and study plans.",
      action: "",
    },
    error: {
      icon: CircleAlert,
      eyebrow: "Could not load",
      title: "Today needs another try",
      description: "Nothing was changed. Retry when your connection is ready.",
      action: "Try again",
    },
    success: {
      icon: BookOpenCheck,
      eyebrow: "Report complete",
      title: "Jordan’s follow-up is ready",
      description: "The shared result is saved. Mateo can now see the next action.",
      action: "Open contact",
    },
  } as const;
  const state = states[screen];
  const Icon = state.icon;

  return (
    <section
      data-design-ready
      data-prototype-screen={screen}
      className="mx-auto grid min-h-[430px] max-w-2xl place-items-center px-6 py-12 text-center"
      aria-live={screen === "loading" ? "polite" : undefined}
    >
      <div>
        <Icon
          className={`mx-auto size-10 text-[#a8563e] ${screen === "loading" ? "animate-spin motion-reduce:animate-none" : ""}`}
          aria-hidden="true"
        />
        <p className="mt-5 text-xs font-black uppercase tracking-[0.14em] text-[#a8563e]">
          {state.eyebrow}
        </p>
        <h2 className="mt-3 text-3xl font-bold tracking-[-0.04em] text-[#2c3440]">
          {state.title}
        </h2>
        <p className="mx-auto mt-4 max-w-md leading-7 text-[#656b72]">
          {state.description}
        </p>
        {state.action && (
          <button
            type="button"
            onClick={onRetry}
            className="mt-7 min-h-12 rounded-2xl bg-[#a8563e] px-6 font-bold text-white focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#2c3440]"
          >
            {state.action}
          </button>
        )}
      </div>
    </section>
  );
}

function CompanionPathPrototype({
  initialScreen = "today",
}: {
  initialScreen?: CompanionScreen;
}) {
  const [screen, setScreen] = useState<CompanionScreen>(initialScreen);
  const [noteSaved, setNoteSaved] = useState(false);
  const active = companionScreens.findIndex((item) => item.id === screen);
  const showState = ["empty", "loading", "error", "success"].includes(screen);

  return (
    <div className="min-h-dvh bg-[#f6f3ef] text-[#2c3440]">
      <header className="border-b border-[#ddd6cc] bg-[#fbfbfa]">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-4 px-5 py-4 sm:px-8">
          <div>
            <p className="text-xs font-black uppercase tracking-[0.13em] text-[#a8563e]">
              Clickable approved direction · fictional data
            </p>
            <h1 className="mt-1 text-xl font-bold">Companion Path</h1>
          </div>
          <Link
            href="/companion-directions"
            className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-[#cfc7bd] bg-white px-4 text-sm font-bold"
          >
            <ArrowLeft className="size-4" /> Directions
          </Link>
        </div>
      </header>

      <div className="mx-auto grid max-w-7xl lg:grid-cols-[210px_1fr_285px]">
        <aside className="hidden border-r border-[#ddd6cc] bg-[#fbfbfa] p-5 lg:block">
          <p className="text-sm font-black">Preaching Companion</p>
          <nav className="mt-8 space-y-2" aria-label="Prototype journey">
            {companionScreens.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => setScreen(item.id)}
                aria-current={screen === item.id ? "page" : undefined}
                className={`min-h-11 w-full rounded-xl px-3 text-left text-sm font-bold ${
                  screen === item.id ? "bg-[#f5e6df] text-[#803e2d]" : "text-[#656b72]"
                }`}
              >
                {item.label}
              </button>
            ))}
          </nav>
          <p className="mt-8 text-[11px] font-black uppercase tracking-[0.12em] text-[#77736d]">
            Important states
          </p>
          <div className="mt-3 grid grid-cols-2 gap-2">
            {(["empty", "loading", "error", "success"] as CompanionScreen[]).map((item) => (
              <button
                key={item}
                type="button"
                onClick={() => setScreen(item)}
                className="min-h-10 rounded-lg border border-[#ddd6cc] bg-white px-2 text-xs font-bold capitalize"
              >
                {item}
              </button>
            ))}
          </div>
        </aside>

        <main className="min-w-0 px-5 py-6 sm:px-8 lg:px-10">
          <div className="lg:hidden">
            <label className="text-xs font-black uppercase tracking-[0.12em] text-[#77736d]">
              Prototype screen
              <select
                value={screen}
                onChange={(event) => setScreen(event.target.value as CompanionScreen)}
                className="mt-2 min-h-12 w-full rounded-xl border border-[#cfc7bd] bg-white px-3 text-base font-bold"
              >
                {[...companionScreens, ...(["empty", "loading", "error", "success"] as CompanionScreen[]).map((id) => ({ id, label: id[0].toUpperCase() + id.slice(1) }))].map((item) => (
                  <option key={item.id} value={item.id}>{item.label}</option>
                ))}
              </select>
            </label>
          </div>

          <div className="mt-6 lg:mt-0">
            <JourneyRail active={active < 0 ? 0 : active} />
          </div>

          {showState ? (
            <StateMoment
              screen={screen as Extract<CompanionScreen, "empty" | "loading" | "error" | "success">}
              onRetry={() => setScreen(screen === "success" ? "contact" : "today")}
            />
          ) : (
            <section data-design-ready data-prototype-screen={screen} className="mt-8">
              {screen === "today" && (
                <>
                  <p className="text-xs font-black uppercase tracking-[0.13em] text-[#a8563e]">
                    Monday · Member view
                  </p>
                  <h2 className="mt-2 text-4xl font-bold tracking-[-0.05em]">One clear next step</h2>
                  <p className="mt-3 max-w-xl leading-7 text-[#656b72]">
                    Preach with Mateo at Boca Park, then leave one shared result.
                  </p>
                  <article className="mt-7 bg-[#2c3440] p-6 text-white shadow-[0_22px_55px_rgba(44,52,64,.18)] sm:rounded-[28px]">
                    <p className="text-xs font-black uppercase tracking-[0.12em] text-[#f1b89f]">Your assignment</p>
                    <h3 className="mt-2 text-3xl font-bold">Today · 5:30 PM</h3>
                    <div className="mt-5 grid gap-3 text-sm sm:grid-cols-2">
                      <p className="flex items-center gap-2"><UsersRound className="size-4 text-[#f1b89f]" /> Samuel + Mateo</p>
                      <p className="flex items-center gap-2"><MapPin className="size-4 text-[#f1b89f]" /> Boca Park</p>
                    </div>
                    <button data-prototype-primary-action type="button" onClick={() => setScreen("report")} className="mt-7 inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-2xl bg-[#c9856b] px-5 font-bold sm:w-auto">
                      Record results <ArrowRight className="size-4" />
                    </button>
                  </article>
                </>
              )}

              {screen === "report" && (
                <>
                  <p className="text-xs font-black uppercase tracking-[0.13em] text-[#a8563e]">Shared report · Boca Park</p>
                  <h2 className="mt-2 text-4xl font-bold tracking-[-0.05em]">What happened today?</h2>
                  <p className="mt-3 text-[#656b72]">Both partners contribute to one report. Private contact details stay with their authorized people.</p>
                  <div className="mt-8 grid gap-4 sm:grid-cols-2">
                    <button data-prototype-primary-action type="button" onClick={() => setScreen("contact")} className="min-h-32 border-2 border-[#a8563e] bg-[#fff9f6] p-5 text-left sm:rounded-[22px]">
                      <UserRoundPlus className="size-6 text-[#a8563e]" />
                      <span className="mt-4 block text-lg font-bold">We met Jordan</span>
                      <span className="mt-1 block text-sm text-[#656b72]">Add a private contact and the next action.</span>
                    </button>
                    <button type="button" onClick={() => setScreen("success")} className="min-h-32 border border-[#d8d0c6] bg-white p-5 text-left sm:rounded-[22px]">
                      <FileText className="size-6 text-[#656b72]" />
                      <span className="mt-4 block text-lg font-bold">No new contact</span>
                      <span className="mt-1 block text-sm text-[#656b72]">Close the report with team totals only.</span>
                    </button>
                  </div>
                  <button type="button" onClick={() => setScreen("contact")} className="mt-7 inline-flex min-h-12 items-center gap-2 rounded-2xl bg-[#a8563e] px-6 font-bold text-white">
                    Continue with Jordan <ArrowRight className="size-4" />
                  </button>
                </>
              )}

              {screen === "contact" && (
                <>
                  <p className="text-xs font-black uppercase tracking-[0.13em] text-[#a8563e]">Private contact · shared with Mateo</p>
                  <h2 className="mt-2 text-4xl font-bold tracking-[-0.05em]">Jordan</h2>
                  <div className="mt-7 border-l-2 border-[#c9856b] pl-6">
                    <p className="text-sm font-bold text-[#a8563e]">Met today · Boca Park</p>
                    <p className="mt-3 text-xl font-bold">Interested in the Staff of Moses study.</p>
                    <p className="mt-3 max-w-xl leading-7 text-[#656b72]">Response was positive. Samuel owns this private record; Mateo can contribute because he preached on the assignment.</p>
                  </div>
                  <div className="mt-8 flex flex-wrap gap-3">
                    <button data-prototype-primary-action type="button" onClick={() => setScreen("follow-up")} className="inline-flex min-h-12 items-center gap-2 rounded-2xl bg-[#a8563e] px-6 font-bold text-white">
                      Plan follow-up <ArrowRight className="size-4" />
                    </button>
                    <button type="button" onClick={() => setNoteSaved(true)} className="inline-flex min-h-12 items-center gap-2 rounded-2xl border border-[#cfc7bd] bg-white px-6 font-bold">
                      <NotebookPen className="size-4" /> {noteSaved ? "Note saved" : "Add note"}
                    </button>
                  </div>
                </>
              )}

              {screen === "follow-up" && (
                <>
                  <p className="text-xs font-black uppercase tracking-[0.13em] text-[#a8563e]">Next accountable action</p>
                  <h2 className="mt-2 text-4xl font-bold tracking-[-0.05em]">Call Jordan Thursday</h2>
                  <div className="mt-8 grid gap-5 border-y border-[#d8d0c6] py-7 sm:grid-cols-[1fr_auto] sm:items-center">
                    <div>
                      <p className="flex items-center gap-2 font-bold"><Clock3 className="size-5 text-[#a8563e]" /> Seven-day follow-up</p>
                      <p className="mt-2 text-[#656b72]">Ask whether Jordan is ready to schedule Staff of Moses · Subject 1.</p>
                    </div>
                    <button data-prototype-primary-action type="button" onClick={() => setScreen("success")} className="inline-flex min-h-12 items-center justify-center gap-2 rounded-2xl bg-[#2c3440] px-6 font-bold text-white">
                      <Phone className="size-4" /> Mark planned
                    </button>
                  </div>
                </>
              )}
            </section>
          )}
        </main>

        <aside className="hidden border-l border-[#ddd6cc] bg-[#fbfbfa] p-6 lg:block">
          <p className="text-xs font-black uppercase tracking-[0.12em] text-[#77736d]">Prototype guide</p>
          <h2 className="mt-3 text-xl font-bold">Try the whole journey</h2>
          <p className="mt-3 text-sm leading-6 text-[#656b72]">Use the left rail or the main actions. Every name, phone number, place, and result is fictional.</p>
          <div className="mt-6 border-l-2 border-[#c9856b] pl-4 text-sm">
            <p className="font-bold">Selected character</p>
            <p className="mt-2 leading-6 text-[#656b72]">Connected, composed, encouraging. The journey line is the signature element.</p>
          </div>
        </aside>
      </div>
    </div>
  );
}

function AlternatePrototype({ direction }: { direction: Exclude<Direction, "companion-path"> }) {
  const isNotes = direction === "field-notes";
  const moments = useMemo(
    () => isNotes
      ? [
          { title: "Assignment bookmark", detail: "Boca Park · 5:30 PM", icon: MapPin },
          { title: "Write the result", detail: "Jordan is interested in Staff of Moses.", icon: NotebookPen },
          { title: "Follow up Thursday", detail: "Shared with Mateo", icon: Phone },
        ]
      : [
          { title: "Report lane", detail: "Boca Park result is due.", icon: FileText },
          { title: "Contact saved", detail: "Jordan · shared with Mateo", icon: Check },
          { title: "Follow-up lane", detail: "Call Jordan today.", icon: Phone },
        ],
    [isNotes],
  );
  const [moment, setMoment] = useState(0);
  const current = moments[moment];
  const Icon = current.icon;

  return (
    <main className={`min-h-dvh px-5 py-8 sm:px-8 ${isNotes ? "bg-[#fbf6e9] text-[#362d26]" : "bg-[#eef2f5] text-[#1d2b36]"}`}>
      <div className="mx-auto max-w-5xl">
        <Link href="/companion-directions" className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-current/20 bg-white/70 px-4 text-sm font-bold">
          <ArrowLeft className="size-4" /> Directions
        </Link>
        <p className="mt-10 text-xs font-black uppercase tracking-[0.14em] opacity-65">Clickable direction · fictional data</p>
        <h1 className={`mt-2 text-4xl font-bold tracking-[-0.05em] ${isNotes ? "font-serif" : ""}`}>{isNotes ? "Field Notes" : "Ready Board"}</h1>
        <div className="mt-8 grid gap-3 sm:grid-cols-3" role="tablist" aria-label="Key moments">
          {moments.map((item, index) => (
            <button
              key={item.title}
              type="button"
              role="tab"
              aria-selected={moment === index}
              onClick={() => setMoment(index)}
              className={`min-h-16 border px-4 text-left font-bold ${moment === index ? (isNotes ? "border-[#b36c4d] bg-white" : "border-[#d36c4b] bg-[#fff6f2]") : "border-current/15 bg-white/60"} sm:rounded-2xl`}
            >
              {index + 1}. {item.title}
            </button>
          ))}
        </div>
        <section data-design-ready data-prototype-screen={`moment-${moment + 1}`} className="mt-8 grid min-h-[430px] place-items-center border-y border-current/15 py-12 text-center">
          <div>
            <Icon className={`mx-auto size-12 ${isNotes ? "text-[#b36c4d]" : "text-[#d36c4b]"}`} />
            <p className="mt-6 text-xs font-black uppercase tracking-[0.12em] opacity-60">Moment {moment + 1} of 3</p>
            <h2 className={`mt-3 text-4xl font-bold tracking-[-0.04em] ${isNotes ? "font-serif" : ""}`}>{current.title}</h2>
            <p className="mt-4 text-lg opacity-70">{current.detail}</p>
            <button
              data-prototype-primary-action
              type="button"
              onClick={() => setMoment((value) => (value + 1) % moments.length)}
              className={`mt-8 inline-flex min-h-12 items-center gap-2 rounded-xl px-6 font-bold text-white ${isNotes ? "bg-[#b36c4d]" : "bg-[#163246]"}`}
            >
              Next moment <ArrowRight className="size-4" />
            </button>
          </div>
        </section>
        <p className="mt-6 max-w-2xl text-sm leading-6 opacity-70">
          This alternate direction is clickable enough to judge its hierarchy and interaction character. Companion Path is the selected direction and contains the complete journey and all important states.
        </p>
      </div>
    </main>
  );
}

export function DirectionPrototype({
  direction,
  initialScreen,
}: {
  direction: Direction;
  initialScreen?: CompanionScreen;
}) {
  if (direction === "companion-path") {
    return <CompanionPathPrototype initialScreen={initialScreen} />;
  }
  return <AlternatePrototype direction={direction} />;
}
