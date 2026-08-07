"use client";

import {
  ArrowRight,
  CalendarCheck2,
  CalendarDays,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  CircleUserRound,
  ClipboardCheck,
  Info,
  LockKeyhole,
  MapPin,
  MoreHorizontal,
  RefreshCcw,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  UserRoundCheck,
  UsersRound,
  X,
} from "lucide-react";
import { createContext, useContext, useEffect, useMemo, useState } from "react";

import type { SampleWeek } from "@/lib/partner/preview/sample-week";
import {
  ageGroups,
  ageGroupWeekSchedules,
  days,
  defaultPreviewState,
  members,
  roles,
  suggestions,
  weekSchedule,
  type AvailabilityStatus,
  type PreviewRole,
  type PreviewState,
  type SampleScheduleTeam,
} from "./sample-data";

const STORAGE_KEY = "preaching-partner-sample-preview-v1";

const navItems = [
  { id: "today", label: "Today", shortLabel: "Today", icon: ClipboardCheck },
  { id: "prepare", label: "Weekly Preparation", shortLabel: "Prepare", icon: CalendarCheck2 },
  { id: "schedule", label: "Schedule", shortLabel: "Schedule", icon: CalendarDays },
  { id: "people", label: "People", shortLabel: "People", icon: UsersRound },
  { id: "places", label: "Places", shortLabel: "Places", icon: MapPin },
  { id: "me", label: "Me", shortLabel: "Me", icon: CircleUserRound },
] as const;

const stageLabels = ["Availability", "Coverage", "Team suggestions", "Review week"];

const canEnterForOthers = (role: PreviewRole) => role !== "member";
const canPrepareTeams = (role: PreviewRole) => ["unit-leader", "group-leader", "overseer", "assistant-overseer"].includes(role);
const canPublishWeek = (role: PreviewRole) => ["group-leader", "overseer", "assistant-overseer"].includes(role);

/**
 * The sample week reaches three views that sit at different depths of this
 * file, so it travels by context rather than through four intermediate
 * components that have no use for it. The fallback keeps the type honest; the
 * provider below always supplies the server-derived value.
 */
const SampleWeekContext = createContext<SampleWeek>({
  range: "this week",
  publishedAt: "moments ago",
});

const useSampleWeek = () => useContext(SampleWeekContext);

export function PartnerPreviewApp({
  publicDemo = false,
  week,
}: {
  publicDemo?: boolean;
  /** Derived on the server so the demo never advertises a week that has passed. */
  week: SampleWeek;
}) {
  const [state, setState] = useState<PreviewState>(defaultPreviewState);
  const [hydrated, setHydrated] = useState(false);
  const [statusMessage, setStatusMessage] = useState("Sample workspace ready.");
  const [busyAction, setBusyAction] = useState<"generate" | "publish" | null>(null);
  const [confirmReset, setConfirmReset] = useState(false);

  useEffect(() => {
    let savedState: Partial<PreviewState> | null = null;
    let restoreMessage: string | null = null;
    try {
      const saved = window.localStorage.getItem(STORAGE_KEY);
      if (saved) savedState = JSON.parse(saved) as Partial<PreviewState>;
    } catch {
      restoreMessage = "The sample opened with fresh data because saved preview settings were unavailable.";
    }
    window.queueMicrotask(() => {
      if (savedState) setState({ ...defaultPreviewState, ...savedState });
      if (restoreMessage) setStatusMessage(restoreMessage);
      setHydrated(true);
    });
  }, []);

  useEffect(() => {
    if (!hydrated) return;
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  }, [hydrated, state]);

  const currentRole = roles.find((role) => role.value === state.role) ?? roles[0];

  function updateState(patch: Partial<PreviewState>) {
    setState((current) => ({ ...current, ...patch }));
  }

  function resetPreview() {
    setState(defaultPreviewState);
    window.localStorage.removeItem(STORAGE_KEY);
    setConfirmReset(false);
    setStatusMessage("Sample data reset to its original state.");
  }

  function navigate(view: string) {
    updateState({ activeView: view });
    setStatusMessage(`${navItems.find((item) => item.id === view)?.label ?? "Page"} opened.`);
    window.scrollTo({ top: 0, behavior: "auto" });
  }

  return (
    <SampleWeekContext.Provider value={week}>
    <div className="min-h-dvh bg-[#f4f1ec] text-[#28313d]">
      <div role="region" aria-label="Sample preview notice" className="sticky top-0 z-50 border-b border-[#d9c8a6] bg-[#fff6dc] text-[#664b18]">
        <div className="mx-auto flex min-h-12 max-w-[1600px] flex-wrap items-center justify-center gap-x-3 gap-y-1 px-4 py-2 text-center text-sm sm:justify-between sm:text-left">
          <p className="flex items-center gap-2 font-semibold">
            <Info className="size-4 shrink-0" aria-hidden="true" />
            {/*
              Shortened for the public page. "Not released yet — public demo
              view. Sample data only; …" ran to three lines on a phone, on top
              of the switcher and the sign-in notice, so a visitor met three
              stacked bands of chrome before any of the app. One sentence says
              the same thing.
            */}
            {publicDemo
              ? "Sample information only — nothing here is a real schedule."
              : "Sample data only — nothing here changes a real schedule."}
          </p>
          <button type="button" onClick={() => setConfirmReset(true)} className="inline-flex min-h-9 items-center gap-2 rounded-lg px-3 font-bold underline decoration-[#b99a55] underline-offset-4 hover:bg-[#f7e7bd] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#805d1f]">
            <RefreshCcw className="size-4" aria-hidden="true" /> Reset sample
          </button>
        </div>
      </div>

      {confirmReset && (
        <div className="border-b border-[#d9c8a6] bg-white" role="alert">
          <div className="mx-auto flex max-w-[1600px] flex-wrap items-center justify-center gap-3 px-4 py-3 text-sm sm:justify-end">
            <p className="mr-auto font-semibold">Reset every sample change and return to the starting view?</p>
            <button type="button" onClick={() => setConfirmReset(false)} className={secondaryButton}>Keep changes</button>
            <button type="button" onClick={resetPreview} className={primaryButton}>Reset sample</button>
          </div>
        </div>
      )}

      <header className="border-b border-[#d8d2ca] bg-[#fbfaf8]">
        <a href="#preview-main" className="fixed left-3 top-3 z-[70] -translate-y-24 rounded-lg bg-[#28313d] px-4 py-3 text-sm font-bold text-white focus:translate-y-0">
          Skip to main content
        </a>
        <div className="mx-auto flex max-w-[1600px] flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6 lg:h-[76px] lg:flex-nowrap lg:px-8 lg:py-0">
          <button type="button" onClick={() => navigate("today")} className="flex min-h-11 items-center gap-3 rounded-xl text-left focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#9f4a32]">
            <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-[#a84f35] text-sm font-black tracking-tight text-white">PP</span>
            <span>
              <span className="block text-sm font-bold leading-tight">Preaching Companion</span>
              <span className="block text-xs font-medium text-[#766f66]">Sample workspace</span>
            </span>
          </button>

          <label className="flex min-h-11 w-full items-center gap-2 rounded-xl border border-[#d7d0c7] bg-white px-3 text-sm sm:w-auto">
            <ShieldCheck className="size-4 shrink-0 text-[#9b472f]" aria-hidden="true" />
            <span className="font-semibold">View as</span>
            <select
              value={state.role}
              onChange={(event) => {
                const role = event.target.value as PreviewRole;
                updateState({ role, targetMemberId: "samuel" });
                setStatusMessage(`Role changed to ${roles.find((item) => item.value === role)?.label}.`);
              }}
              className="min-h-10 min-w-0 flex-1 rounded-lg bg-white px-2 font-bold text-[#713522] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#9f4a32]"
            >
              {roles.map((role) => <option key={role.value} value={role.value}>{role.label}</option>)}
            </select>
          </label>
        </div>
      </header>

      <div className="mx-auto flex max-w-[1600px]">
        <aside className="sticky top-[125px] hidden h-[calc(100dvh-125px)] w-64 shrink-0 border-r border-[#d8d2ca] bg-[#fbfaf8] px-4 py-6 lg:block">
          <nav aria-label="Sample preview primary navigation" className="space-y-1">
            {navItems.map((item) => {
              const Icon = item.icon;
              const active = state.activeView === item.id;
              return (
                <button key={item.id} type="button" aria-current={active ? "page" : undefined} onClick={() => navigate(item.id)} className={`${shellLink} ${active ? "bg-[#eee2da] text-[#843d29]" : "text-[#5e5a54] hover:bg-[#f0ece7]"}`}>
                  <Icon className="size-5" strokeWidth={active ? 2.5 : 2} aria-hidden="true" /> {item.label}
                </button>
              );
            })}
          </nav>
          <div className="absolute inset-x-4 bottom-5 rounded-2xl border border-[#ded7ce] bg-white p-4">
            <p className="text-xs font-bold uppercase tracking-[0.15em] text-[#9b472f]">Current scope</p>
            <p className="mt-2 text-sm font-bold">Male Young Adults</p>
            <p className="mt-1 text-xs leading-5 text-[#706a62]">{currentRole.scope}</p>
          </div>
        </aside>

        <main id="preview-main" tabIndex={-1} className="min-w-0 flex-1 px-4 pb-28 pt-6 sm:px-6 lg:px-8 lg:pb-12 lg:pt-8">
          <div className="sr-only" role="status" aria-live="polite">{statusMessage}</div>
          {state.activeView === "today" && <TodayView role={state.role} roleLabel={currentRole.label} onPrepare={() => navigate("prepare")} />}
          {state.activeView === "prepare" && (
            <PreparationView state={state} updateState={updateState} setStatusMessage={setStatusMessage} busyAction={busyAction} setBusyAction={setBusyAction} />
          )}
          {state.activeView === "schedule" && <ScheduleView role={state.role} published={Boolean(state.publishedAt)} publishedSuggestionIds={state.publishedSuggestionIds} includeOtherGroups={state.includeOtherGroups} />}
          {state.activeView === "people" && <PeopleView role={state.role} />}
          {state.activeView === "places" && <PlacesView />}
          {state.activeView === "me" && <MeView role={currentRole.label} scope={currentRole.scope} />}
          {state.activeView === "more" && <MoreView onNavigate={navigate} />}
        </main>
      </div>

      <nav aria-label="Sample preview primary navigation" className="fixed inset-x-0 bottom-0 z-40 border-t border-[#d5cec5] bg-[#fbfaf8]/95 pb-[env(safe-area-inset-bottom)] backdrop-blur lg:hidden">
        <div className="mx-auto grid max-w-xl grid-cols-5">
          {navItems.slice(0, 4).map((item) => {
            const Icon = item.icon;
            const active = state.activeView === item.id;
            return (
              <button key={item.id} type="button" aria-current={active ? "page" : undefined} onClick={() => navigate(item.id)} className={`flex min-h-16 flex-col items-center justify-center gap-1 px-1 text-[11px] font-bold ${active ? "text-[#903f2a]" : "text-[#65605a]"}`}>
                <Icon className="size-5" strokeWidth={active ? 2.5 : 2} aria-hidden="true" /> {item.shortLabel}
              </button>
            );
          })}
          <button type="button" aria-current={["more", "places", "me"].includes(state.activeView) ? "page" : undefined} onClick={() => navigate("more")} className={`flex min-h-16 flex-col items-center justify-center gap-1 px-1 text-[11px] font-bold ${["more", "places", "me"].includes(state.activeView) ? "text-[#903f2a]" : "text-[#65605a]"}`}>
            <MoreHorizontal className="size-5" aria-hidden="true" /> More
          </button>
        </div>
      </nav>
    </div>
    </SampleWeekContext.Provider>
  );
}

function TodayView({ role, roleLabel, onPrepare }: { role: PreviewRole; roleLabel: string; onPrepare: () => void }) {
  const week = useSampleWeek();
  const memberView = role === "member";
  const adminView = role === "app-admin";
  const unitLeaderView = role === "unit-leader";
  return (
    <div className="mx-auto max-w-6xl">
      <PageHeading eyebrow={`${roleLabel} view`} title="Good Sabbath, Samuel" description="Your next assignment is ready. Weekly preparation has three items that need attention." />
      <AgeGroupVisibility role={role} />
      <div className="mt-7 grid gap-5 xl:grid-cols-[1.35fr_0.65fr]">
        <section className={panel} aria-labelledby="today-assignment">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <p className="text-xs font-bold uppercase tracking-[0.16em] text-[#9b472f]">Next assignment</p>
              <h2 id="today-assignment" className="mt-2 text-2xl font-bold tracking-[-0.03em]">Monday · 5:30–6:30 PM</h2>
            </div>
            <StatusPill label="Confirmed" tone="success" />
          </div>
          <div className="mt-6 grid gap-4 sm:grid-cols-2">
            <Detail icon={UsersRound} label="Team" value="Br. Samuel Brooks + Br. Mateo Rivera" />
            <Detail icon={MapPin} label="Place" value="Boca Park" />
          </div>
          <div className="mt-6 rounded-2xl bg-[#f7f3ee] p-4">
            <p className="text-sm font-bold">Both team members confirmed</p>
            <p className="mt-1 text-sm leading-6 text-[#6d675f]">If the schedule changes, each person will be asked to confirm again.</p>
          </div>
        </section>
        <section className="rounded-3xl bg-[#2f3b47] p-6 text-white shadow-[0_18px_55px_rgba(44,52,64,0.16)]" aria-labelledby="prepare-callout">
          <p className="text-xs font-bold uppercase tracking-[0.16em] text-[#efc0af]">Week of {week.range}</p>
          <h2 id="prepare-callout" className="mt-3 text-2xl font-bold tracking-[-0.03em]">{memberView ? "Your week is nearly ready" : adminView ? "Availability administration" : "3 things need attention"}</h2>
          <ul className="mt-5 space-y-3 text-sm text-[#eef1f3]">
            {memberView ? <><li>Answer your Monday–Thursday availability</li><li>View both groups in your age group</li><li>Your schedule stays read-only</li></> : adminView ? <><li>Enter proxy availability across age groups</li><li>Manage organization roles and access</li><li>Scheduling controls remain unavailable</li></> : <><li>2 brothers have not answered</li><li>1 coverage window is open</li><li>{unitLeaderView ? "3 suggestions can be prepared as drafts" : "3 team suggestions await review"}</li></>}
          </ul>
          <button type="button" onClick={onPrepare} className="mt-6 inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-xl bg-white px-4 text-sm font-bold text-[#2f3b47] hover:bg-[#f4e9e2] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white">
            {memberView ? "Enter my availability" : adminView ? "Review availability" : "Open Weekly Preparation"} <ArrowRight className="size-4" aria-hidden="true" />
          </button>
        </section>
      </div>
    </div>
  );
}

function AgeGroupVisibility({ role }: { role: PreviewRole }) {
  const crossAgeScheduler = ["overseer", "assistant-overseer"].includes(role);
  const organizationAdmin = role === "app-admin";
  const visibleAgeGroups = crossAgeScheduler || organizationAdmin ? ageGroups : ageGroups.slice(0, 1);

  return (
    <section className="mt-7 rounded-3xl border border-[#dcd5cd] bg-white p-5 sm:p-6" aria-labelledby="age-group-visibility-title">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-xs font-bold uppercase tracking-[0.15em] text-[#9b472f]">Visibility boundary</p>
          <h2 id="age-group-visibility-title" className="mt-2 text-xl font-bold">
            {crossAgeScheduler ? "All age groups available to schedule" : organizationAdmin ? "All age groups available for administration" : "Your age group only"}
          </h2>
          <p className="mt-2 max-w-3xl text-sm leading-6 text-[#706a62]">
            {crossAgeScheduler
              ? "Overseers and assistant overseers may open and schedule any age group. Each age group keeps its own flexible group structure."
              : organizationAdmin
                ? "App admins can manage organization access and enter proxy availability across age groups, but cannot generate or publish schedules."
                : "Members and scoped leaders can see both groups inside Male Young Adults, but no other age group."}
          </p>
        </div>
        <StatusPill label={crossAgeScheduler ? "Global scheduler" : organizationAdmin ? "Global admin" : "Same-age scope"} tone={crossAgeScheduler ? "info" : "neutral"} />
      </div>
      <div className={`mt-5 grid gap-3 ${visibleAgeGroups.length > 1 ? "sm:grid-cols-2 xl:grid-cols-4" : "max-w-md"}`}>
        {visibleAgeGroups.map((ageGroup, index) => (
          <article key={ageGroup.id} className={`rounded-2xl border p-4 ${index === 0 ? "border-[#cda491] bg-[#fbf1ec]" : "border-[#ded7cf] bg-[#fbfaf8]"}`}>
            <div className="flex items-start justify-between gap-2">
              <h3 className="font-bold leading-5">{ageGroup.label}</h3>
              {index === 0 && <span className="rounded-full bg-white px-2 py-1 text-[10px] font-bold text-[#8b402b]">Open</span>}
            </div>
            <p className="mt-2 text-xs text-[#746e66]">{ageGroup.groups}</p>
            <p className="mt-4 text-sm font-bold">{ageGroup.readiness}</p>
            <p className="mt-1 text-xs text-[#746e66]">{ageGroup.attention} need attention</p>
          </article>
        ))}
      </div>
    </section>
  );
}

type PreparationProps = {
  state: PreviewState;
  updateState: (patch: Partial<PreviewState>) => void;
  setStatusMessage: (message: string) => void;
  busyAction: "generate" | "publish" | null;
  setBusyAction: (action: "generate" | "publish" | null) => void;
};

function PreparationView({ state, updateState, setStatusMessage, busyAction, setBusyAction }: PreparationProps) {
  const week = useSampleWeek();
  const answeredCount = useMemo(() => Object.values(state.availability).filter((entry) => days.every((day) => entry[day].status !== "not-answered")).length, [state.availability]);
  const target = members.find((member) => member.id === state.targetMemberId) ?? members[0];
  const preparer = canPrepareTeams(state.role);
  const publisher = canPublishWeek(state.role);
  const proxy = state.targetMemberId !== "samuel";

  function chooseStage(index: number) {
    updateState({ prepStage: index });
    setStatusMessage(`${stageLabels[index]} stage opened.`);
  }

  function generateSuggestions() {
    setBusyAction("generate");
    setStatusMessage("Generating deterministic sample suggestions.");
    window.setTimeout(() => {
      updateState({
        suggestionsGenerated: true,
        prepStage: 2,
        approvedSuggestionIds: [],
        selectedSuggestionIds: [],
        rejectedSuggestionIds: [],
        lockedSuggestionIds: [],
        changedSuggestionIds: [],
        publishedAt: null,
      });
      setBusyAction(null);
      setStatusMessage(`${state.includeOtherGroups ? 3 : 2} sample team suggestions generated.`);
    }, 650);
  }

  function publishWeek() {
    setBusyAction("publish");
    setStatusMessage("Publishing this fictional sample week.");
    window.setTimeout(() => {
      updateState({ publishedAt: week.publishedAt, publishedSuggestionIds: [...state.approvedSuggestionIds] });
      setBusyAction(null);
      setStatusMessage("Sample week published. No real schedule was changed.");
    }, 650);
  }

  return (
    <div className="mx-auto max-w-7xl">
      <PageHeading eyebrow="Male Young Adults · Sabbath preparation" title={`Prepare the week of ${week.range}`} description="Collect availability, resolve coverage, review suggested teams, then publish one clear plan." />

      <ol aria-label="Weekly Preparation stages" className="mt-7 grid gap-2 rounded-2xl border border-[#d9d2ca] bg-white p-2 sm:grid-cols-4">
        {stageLabels.map((label, index) => (
          <li key={label}>
            <button type="button" aria-current={state.prepStage === index ? "step" : undefined} onClick={() => chooseStage(index)} className={`flex min-h-12 w-full items-center gap-3 rounded-xl px-3 text-left text-sm font-bold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#9f4a32] ${state.prepStage === index ? "bg-[#eee2da] text-[#843d29]" : "text-[#625d56] hover:bg-[#f5f2ee]"}`}>
              <span className={`grid size-7 shrink-0 place-items-center rounded-full text-xs ${state.prepStage === index ? "bg-[#a84f35] text-white" : "bg-[#eeeae5] text-[#625d56]"}`}>{index + 1}</span>
              <span>{label}</span>
            </button>
          </li>
        ))}
      </ol>

      <div className="mt-6">
        {state.prepStage === 0 && (
          <AvailabilityStage state={state} updateState={updateState} target={target} proxy={proxy} answeredCount={answeredCount} setStatusMessage={setStatusMessage} onContinue={() => chooseStage(1)} />
        )}
        {state.prepStage === 1 && (
          <CoverageStage state={state} updateState={updateState} preparer={preparer} busy={busyAction === "generate"} generateSuggestions={generateSuggestions} />
        )}
        {state.prepStage === 2 && (
          <SuggestionsStage state={state} updateState={updateState} preparer={preparer} setStatusMessage={setStatusMessage} onContinue={() => chooseStage(3)} />
        )}
        {state.prepStage === 3 && (
          <ReviewStage state={state} preparer={preparer} publisher={publisher} busy={busyAction === "publish"} publishWeek={publishWeek} setStatusMessage={setStatusMessage} onBack={() => chooseStage(2)} />
        )}
      </div>
    </div>
  );
}

function AvailabilityStage({ state, updateState, target, proxy, answeredCount, setStatusMessage, onContinue }: {
  state: PreviewState;
  updateState: (patch: Partial<PreviewState>) => void;
  target: (typeof members)[number];
  proxy: boolean;
  answeredCount: number;
  setStatusMessage: (message: string) => void;
  onContinue: () => void;
}) {
  const week = state.availability[target.id];

  function updateDay(day: (typeof days)[number], patch: { status?: AvailabilityStatus; from?: string; until?: string }) {
    updateState({ availability: { ...state.availability, [target.id]: { ...week, [day]: { ...week[day], ...patch } } } });
  }

  return (
    <div className="grid gap-5 xl:grid-cols-[0.68fr_1.32fr]">
      <aside className={panel} aria-labelledby="availability-roster">
        <div className="flex items-start justify-between gap-3">
          <div>
            <p className="text-xs font-bold uppercase tracking-[0.15em] text-[#9b472f]">Readiness</p>
            <h2 id="availability-roster" className="mt-2 text-xl font-bold">{answeredCount} of {members.length} answered</h2>
          </div>
          <span className="grid size-12 place-items-center rounded-2xl bg-[#f2e7e0] text-sm font-black text-[#8d402b]">{answeredCount}/{members.length}</span>
        </div>
        <div className="mt-5 h-2 overflow-hidden rounded-full bg-[#ece7e1]" aria-hidden="true"><div className="h-full rounded-full bg-[#aa5138]" style={{ width: `${(answeredCount / members.length) * 100}%` }} /></div>
        <label className="mt-6 block text-sm font-bold" htmlFor="availability-person">Availability for</label>
        <select id="availability-person" value={state.targetMemberId} disabled={!canEnterForOthers(state.role)} onChange={(event) => updateState({ targetMemberId: event.target.value })} className="mt-2 min-h-12 w-full rounded-xl border border-[#cbc3ba] bg-white px-3 text-sm font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#9f4a32] disabled:bg-[#f1eee9] disabled:text-[#756f68]">
          {members.map((member) => <option key={member.id} value={member.id}>{member.name}</option>)}
        </select>
        <p className="mt-2 text-xs leading-5 text-[#756f68]">{canEnterForOthers(state.role) ? "Authorized leaders can enter a response received in person, by phone, or by text." : "Members can update only their own availability."}</p>
        <div className="mt-6 space-y-2">
          {members.slice(0, 5).map((member) => {
            const complete = days.every((day) => state.availability[member.id][day].status !== "not-answered");
            return <div key={member.id} className="flex items-center justify-between gap-3 rounded-xl bg-[#f7f4f0] px-3 py-2.5 text-sm"><span className="min-w-0 font-semibold">{member.name}</span><StatusPill label={complete ? "Answered" : "Needs reply"} tone={complete ? "success" : "warning"} /></div>;
          })}
        </div>
      </aside>

      <section className={panel} aria-labelledby="availability-title">
        {proxy && (
          <div className="mb-5 flex flex-wrap items-center gap-3 rounded-2xl border border-[#d9bda9] bg-[#fbefe8] p-4 text-sm">
            <ShieldCheck className="size-5 shrink-0 text-[#9b472f]" aria-hidden="true" />
            <div className="min-w-0 flex-1"><p className="font-bold">Entering availability for {target.name}</p><p className="mt-1 text-[#6f625a]">Your name, role, time, and changes will appear in the sample history.</p></div>
            <button type="button" onClick={() => updateState({ targetMemberId: "samuel" })} className="min-h-11 rounded-xl px-3 text-sm font-bold text-[#843d29] underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#9f4a32]">Return to mine</button>
          </div>
        )}
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div><p className="text-xs font-bold uppercase tracking-[0.15em] text-[#9b472f]">Monday–Thursday</p><h2 id="availability-title" className="mt-2 text-2xl font-bold tracking-[-0.03em]">{proxy ? target.name : "My availability"}</h2></div>
          {proxy && <span className="rounded-full bg-[#eef1f3] px-3 py-1.5 text-xs font-bold text-[#52606b]">Proxy entry</span>}
        </div>

        <div className="mt-6 grid gap-4 md:grid-cols-2">
          {days.map((day) => {
            const value = week[day];
            return (
              <fieldset key={day} className="rounded-2xl border border-[#ddd6ce] p-4">
                <legend className="px-1 text-base font-bold">{day}</legend>
                <div className="mt-2 grid grid-cols-2 gap-2">
                  {(["available", "not-sure", "unavailable", "not-answered"] as AvailabilityStatus[]).map((option) => (
                    <label key={option} className={`flex min-h-11 cursor-pointer items-center gap-2 rounded-xl border px-3 text-xs font-bold ${value.status === option ? "border-[#a84f35] bg-[#f3e6df] text-[#7d3825]" : "border-[#ddd6ce] bg-white text-[#625d56]"}`}>
                      <input type="radio" name={`${target.id}-${day}`} value={option} checked={value.status === option} onChange={() => updateDay(day, { status: option })} className="size-4 accent-[#a84f35]" /> {statusLabel(option)}
                    </label>
                  ))}
                </div>
                {(value.status === "available" || value.status === "not-sure") && (
                  <div className="mt-4 grid grid-cols-2 gap-3">
                    <label className="text-xs font-bold text-[#625d56]">From<select aria-label={`${day} available from`} value={value.from} onChange={(event) => updateDay(day, { from: event.target.value })} className={timeSelect}>{timeOptions.map((time) => <option key={time}>{time}</option>)}</select></label>
                    <label className="text-xs font-bold text-[#625d56]">Until<select aria-label={`${day} available until`} value={value.until} onChange={(event) => updateDay(day, { until: event.target.value })} className={timeSelect}>{timeOptions.map((time) => <option key={time}>{time}</option>)}</select></label>
                  </div>
                )}
              </fieldset>
            );
          })}
        </div>

        <div className="mt-6 flex flex-wrap items-center justify-between gap-3 border-t border-[#e1dbd4] pt-5">
          <p className="text-xs leading-5 text-[#746e66]">Sample audit entry: changed by {proxy ? "current leader" : target.name}, just now.</p>
          <div className="flex flex-wrap gap-2">
            <button type="button" onClick={() => { setStatusMessage(`${target.name}'s sample availability was saved.`); }} className={secondaryButton}>Save {proxy ? `for ${target.name.replace(/^\S+\s/, "")}` : "my availability"}</button>
            <button type="button" onClick={onContinue} className={primaryButton}>Review coverage <ChevronRight className="size-4" aria-hidden="true" /></button>
          </div>
        </div>
      </section>
    </div>
  );
}

function CoverageStage({ state, updateState, preparer, busy, generateSuggestions }: { state: PreviewState; updateState: (patch: Partial<PreviewState>) => void; preparer: boolean; busy: boolean; generateSuggestions: () => void }) {
  return (
    <div className="grid gap-5 xl:grid-cols-[1fr_340px]">
      <section className={panel} aria-labelledby="coverage-title">
        <div className="flex flex-wrap items-start justify-between gap-3"><div><p className="text-xs font-bold uppercase tracking-[0.15em] text-[#9b472f]">Coverage map</p><h2 id="coverage-title" className="mt-2 text-2xl font-bold">Where the week needs attention</h2></div><StatusPill label="2 open items" tone="warning" /></div>
        <div className="mt-6 grid gap-3 md:grid-cols-2 xl:grid-cols-4">
          {[
            ["Monday", "6 available", "5:30–7:00 covered", "Ready"],
            ["Tuesday", "7 available", "6:00–7:00 needs review", "Review"],
            ["Wednesday", "5 available", "5:00–7:00 handoff", "Open"],
            ["Thursday", "4 available", "1 response missing", "Waiting"],
          ].map(([day, available, detail, status]) => (
            <article key={day} className="rounded-2xl border border-[#ded7cf] bg-[#fbfaf8] p-4">
              <div className="flex items-center justify-between gap-2"><h3 className="font-bold">{day}</h3><span className="text-xs font-bold text-[#8c422e]">{status}</span></div>
              <p className="mt-4 text-2xl font-black tracking-[-0.04em]">{available}</p><p className="mt-2 text-sm leading-5 text-[#706a62]">{detail}</p>
            </article>
          ))}
        </div>
        <div className="mt-6 rounded-2xl border border-[#dfd8d0]">
          {["Br. Jonah Williams · Thursday · Not answered", "Br. Nathan Kim · Monday · Not answered", "Wednesday 6:00 PM · No teammate available in this group"].map((item, index) => (
            <div key={item} className={`flex min-h-14 items-center gap-3 px-4 text-sm ${index ? "border-t border-[#e4ded7]" : ""}`}><span className="grid size-7 shrink-0 place-items-center rounded-full bg-[#fff1d8] text-xs font-black text-[#76531d]">{index + 1}</span><span className="font-semibold">{item}</span></div>
          ))}
        </div>
      </section>

      <aside className="rounded-3xl bg-[#2f3b47] p-6 text-white shadow-[0_18px_55px_rgba(44,52,64,0.15)]" aria-labelledby="suggestion-settings">
        <Sparkles className="size-7 text-[#efb9a4]" aria-hidden="true" />
        <h2 id="suggestion-settings" className="mt-4 text-xl font-bold">Suggestion settings</h2>
        <p className="mt-2 text-sm leading-6 text-[#dbe0e4]">Suggestions stay within Group One by default. Turn on Include other groups to consider members from other groups in Male Young Adults.</p>
        <label className="mt-6 flex cursor-pointer items-start gap-3 rounded-2xl border border-[#52606d] bg-[#394652] p-4">
          <input type="checkbox" checked={state.includeOtherGroups} disabled={!preparer} onChange={(event) => updateState({ includeOtherGroups: event.target.checked, suggestionsGenerated: false, approvedSuggestionIds: [], selectedSuggestionIds: [], rejectedSuggestionIds: [], lockedSuggestionIds: [], changedSuggestionIds: [], publishedAt: null })} className="mt-1 size-5 accent-[#d67e61] disabled:opacity-60" />
          <span><span className="block text-sm font-bold">Include other groups</span><span className="mt-1 block text-xs leading-5 text-[#d5dbe0]">Also include members from other groups in this age group. Another age group is never included.</span></span>
        </label>
        {!preparer && <p className="mt-3 text-xs leading-5 text-[#f2d6ca]">{state.role === "app-admin" ? "App admins can enter proxy availability but have no scheduling authority." : "Members can review their age-group coverage but cannot generate team suggestions."}</p>}
        <button type="button" disabled={!preparer || busy} onClick={generateSuggestions} className="mt-6 inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-xl bg-white px-4 text-sm font-bold text-[#2f3b47] hover:bg-[#f4e9e2] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white disabled:cursor-not-allowed disabled:opacity-55">
          <Sparkles className="size-4" aria-hidden="true" /> {busy ? "Generating suggestions…" : "Generate team suggestions"}
        </button>
        <p className="mt-3 text-center text-xs text-[#c9d0d5]">Creates sample drafts only. Nothing publishes automatically.</p>
      </aside>
    </div>
  );
}

function SuggestionsStage({ state, updateState, preparer, setStatusMessage, onContinue }: { state: PreviewState; updateState: (patch: Partial<PreviewState>) => void; preparer: boolean; setStatusMessage: (message: string) => void; onContinue: () => void }) {
  const visible = suggestions.filter((suggestion) => !suggestion.otherGroup || state.includeOtherGroups);

  if (!state.suggestionsGenerated) {
    return <EmptyState icon={Sparkles} title="Generate suggestions from Coverage" description="The sample generator explains every team and never publishes automatically." actionLabel="Return to Coverage" onAction={() => updateState({ prepStage: 1 })} />;
  }

  function toggleApproval(id: string) {
    const approved = state.approvedSuggestionIds.includes(id);
    updateState({
      approvedSuggestionIds: approved ? state.approvedSuggestionIds.filter((item) => item !== id) : [...state.approvedSuggestionIds, id],
      rejectedSuggestionIds: state.rejectedSuggestionIds.filter((item) => item !== id),
      publishedAt: null,
    });
    setStatusMessage(`${id === "bridge" ? "Bridge handoff" : id === "three-person" ? "Three-person team" : "Two-person team"} ${approved ? "returned to review" : "approved"}.`);
  }

  function toggleSelection(id: string) {
    const selected = state.selectedSuggestionIds.includes(id);
    updateState({ selectedSuggestionIds: selected ? state.selectedSuggestionIds.filter((item) => item !== id) : [...state.selectedSuggestionIds, id] });
  }

  function applySelected() {
    const eligible = state.selectedSuggestionIds.filter((id) => !state.rejectedSuggestionIds.includes(id));
    updateState({ approvedSuggestionIds: Array.from(new Set([...state.approvedSuggestionIds, ...eligible])), selectedSuggestionIds: [], publishedAt: null });
    setStatusMessage(`${eligible.length} selected ${eligible.length === 1 ? "suggestion" : "suggestions"} applied to the sample week.`);
  }

  function toggleRejected(id: string) {
    const rejected = state.rejectedSuggestionIds.includes(id);
    updateState({
      rejectedSuggestionIds: rejected ? state.rejectedSuggestionIds.filter((item) => item !== id) : [...state.rejectedSuggestionIds, id],
      approvedSuggestionIds: state.approvedSuggestionIds.filter((item) => item !== id),
      selectedSuggestionIds: state.selectedSuggestionIds.filter((item) => item !== id),
      publishedAt: null,
    });
    setStatusMessage(`Suggestion ${rejected ? "restored" : "rejected"}.`);
  }

  function toggleLocked(id: string) {
    const locked = state.lockedSuggestionIds.includes(id);
    updateState({ lockedSuggestionIds: locked ? state.lockedSuggestionIds.filter((item) => item !== id) : [...state.lockedSuggestionIds, id] });
    setStatusMessage(`Suggestion ${locked ? "unlocked" : "locked and protected from regeneration"}.`);
  }

  function changeTeammate(id: string) {
    const changed = state.changedSuggestionIds.includes(id);
    updateState({
      changedSuggestionIds: changed ? state.changedSuggestionIds.filter((item) => item !== id) : [...state.changedSuggestionIds, id],
      approvedSuggestionIds: state.approvedSuggestionIds.filter((item) => item !== id),
      publishedAt: null,
    });
    setStatusMessage(changed ? "Original teammate restored." : "A member was kept and the teammate changed to the next compatible sample member.");
  }

  function regenerateUnlocked() {
    const keepLocked = (ids: string[]) => ids.filter((id) => state.lockedSuggestionIds.includes(id));
    updateState({
      approvedSuggestionIds: keepLocked(state.approvedSuggestionIds),
      rejectedSuggestionIds: keepLocked(state.rejectedSuggestionIds),
      changedSuggestionIds: keepLocked(state.changedSuggestionIds),
      selectedSuggestionIds: [],
      publishedAt: null,
    });
    setStatusMessage(`${state.lockedSuggestionIds.length} locked ${state.lockedSuggestionIds.length === 1 ? "suggestion was" : "suggestions were"} preserved; unlocked suggestions regenerated.`);
  }

  return (
    <section aria-labelledby="suggestions-title">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div><p className="text-xs font-bold uppercase tracking-[0.15em] text-[#9b472f]">Explainable drafts</p><h2 id="suggestions-title" className="mt-2 text-2xl font-bold">{visible.length} team suggestions</h2><p className="mt-2 text-sm text-[#706a62]">Review each suggestion before it reaches the week plan.</p></div>
        <button type="button" onClick={onContinue} className={primaryButton}>Review week <ChevronRight className="size-4" aria-hidden="true" /></button>
      </div>
      <div className="mt-5 flex flex-wrap items-center gap-2 rounded-2xl border border-[#d9d2ca] bg-white p-3" aria-label="Suggestion batch actions">
        <p className="mr-auto px-2 text-sm font-semibold text-[#625d56]">{state.selectedSuggestionIds.length} selected · {state.lockedSuggestionIds.length} locked</p>
        <button type="button" disabled={!preparer || state.selectedSuggestionIds.length === 0} onClick={applySelected} className={secondaryButton}><UserRoundCheck className="size-4" aria-hidden="true" /> Apply selected</button>
        <button type="button" disabled={!preparer} onClick={regenerateUnlocked} className={secondaryButton}><RotateCcw className="size-4" aria-hidden="true" /> Regenerate unlocked</button>
      </div>
      <div className="mt-6 grid gap-5 xl:grid-cols-3">
        {visible.map((suggestion) => {
          const approved = state.approvedSuggestionIds.includes(suggestion.id);
          const selected = state.selectedSuggestionIds.includes(suggestion.id);
          const rejected = state.rejectedSuggestionIds.includes(suggestion.id);
          const locked = state.lockedSuggestionIds.includes(suggestion.id);
          const changed = state.changedSuggestionIds.includes(suggestion.id);
          const people = changed ? alternatePeople[suggestion.id] : suggestion.people;
          return (
            <article key={suggestion.id} className={`${panel} flex flex-col ${rejected ? "opacity-70" : ""}`}>
              <div className="flex items-start justify-between gap-3">
                <label className="flex min-h-11 cursor-pointer items-center gap-2 text-sm font-bold">
                  <input type="checkbox" checked={selected} disabled={!preparer || rejected} onChange={() => toggleSelection(suggestion.id)} className="size-5 accent-[#a84f35]" />
                  Select <span className="sr-only">{suggestion.day} {suggestion.type}</span>
                </label>
                <div className="flex flex-wrap justify-end gap-2">{locked && <StatusPill label="Locked" tone="info" />}{rejected ? <StatusPill label="Rejected" tone="warning" /> : approved ? <StatusPill label="Applied" tone="success" /> : <StatusPill label={suggestion.type} tone={suggestion.id === "bridge" ? "info" : "neutral"} />}</div>
              </div>
              <h3 className="mt-5 text-xl font-bold">{suggestion.day} · {suggestion.time}</h3>
              <p className="mt-2 flex items-center gap-2 text-sm font-semibold text-[#655f58]"><MapPin className="size-4" aria-hidden="true" /> {suggestion.place}</p>
              {suggestion.id === "bridge" ? (
                <div className="mt-5 space-y-2">
                  <div className="rounded-xl bg-[#f6f2ed] p-3 text-sm font-bold">5:00–6:00 · {people[0]}</div>
                  <div className="flex items-center gap-2 px-2 text-xs font-bold uppercase tracking-[0.1em] text-[#9b472f]"><span className="h-px flex-1 bg-[#d8b7aa]" /> Handoff through Nathan <span className="h-px flex-1 bg-[#d8b7aa]" /></div>
                  <div className="rounded-xl bg-[#f6f2ed] p-3 text-sm font-bold">6:00–7:00 · {people[1]}</div>
                </div>
              ) : (
                <ul className="mt-5 space-y-2">{people.map((person) => <li key={person} className="flex min-h-11 items-center gap-3 rounded-xl bg-[#f6f2ed] px-3 text-sm font-bold"><span className="grid size-7 shrink-0 place-items-center rounded-full bg-[#e7dcd3] text-[10px] text-[#7a3b29]">{initials(person)}</span><span>{person}</span></li>)}</ul>
              )}
              {changed && <p className="mt-3 rounded-xl bg-[#eaf1f5] px-3 py-2 text-xs font-bold text-[#3f6075]">Teammate changed · suggestion returned to review</p>}
              <div className="mt-5 rounded-xl border border-[#dcd5cd] p-3"><p className="text-xs font-bold uppercase tracking-[0.12em] text-[#8d432f]">Why this suggestion</p><p className="mt-2 text-sm leading-6 text-[#655f58]">{suggestion.reason}</p></div>
              <div className="mt-auto flex flex-wrap gap-2 pt-5">
                <button type="button" disabled={!preparer || rejected} onClick={() => toggleApproval(suggestion.id)} className={approved ? secondaryButton : primaryButton}>{approved ? "Return to review" : "Apply"}</button>
                <button type="button" disabled={!preparer} onClick={() => toggleLocked(suggestion.id)} className={secondaryButton}><LockKeyhole className="size-4" aria-hidden="true" /> {locked ? "Unlock" : "Lock"}</button>
                <button type="button" disabled={!preparer || locked || rejected} onClick={() => changeTeammate(suggestion.id)} className={textButton}>{changed ? "Restore teammate" : "Keep member, change teammate"}</button>
                <button type="button" disabled={!preparer || locked} onClick={() => toggleRejected(suggestion.id)} className={textButton}><X className="size-4" aria-hidden="true" /> {rejected ? "Restore" : "Reject"}</button>
              </div>
            </article>
          );
        })}
      </div>
      {!state.includeOtherGroups && (
        <div className="mt-5 flex items-start gap-3 rounded-2xl border border-[#d9d2ca] bg-white p-4 text-sm"><Info className="mt-0.5 size-5 shrink-0 text-[#9b472f]" aria-hidden="true" /><p><strong>Cross-group bridge held back.</strong> Turn on “Include other groups” to include members from other groups in this age group.</p></div>
      )}
    </section>
  );
}

function ReviewStage({ state, preparer, publisher, busy, publishWeek, setStatusMessage, onBack }: { state: PreviewState; preparer: boolean; publisher: boolean; busy: boolean; publishWeek: () => void; setStatusMessage: (message: string) => void; onBack: () => void }) {
  const week = useSampleWeek();
  const [confirmPublish, setConfirmPublish] = useState(false);
  const visible = suggestions.filter((suggestion) => !suggestion.otherGroup || state.includeOtherGroups);
  const approved = visible.filter((suggestion) => state.approvedSuggestionIds.includes(suggestion.id));
  const visibleSchedule = weekSchedule.filter((team) => team.sourceSuggestionId !== "bridge" || state.includeOtherGroups);
  const publishableSchedule = visibleSchedule.filter((team) => team.sourceSuggestionId === null || state.approvedSuggestionIds.includes(team.sourceSuggestionId));

  function reviewStatus(team: SampleScheduleTeam) {
    if (team.sourceSuggestionId === null) return "Locked";
    if (state.rejectedSuggestionIds.includes(team.sourceSuggestionId)) return "Rejected";
    if (state.approvedSuggestionIds.includes(team.sourceSuggestionId)) return "Applied";
    return "Needs review";
  }

  return (
    <div className="grid gap-5 xl:grid-cols-[1fr_360px]">
      <section className={panel} aria-labelledby="review-title">
        <div className="flex flex-wrap items-start justify-between gap-3"><div><p className="text-xs font-bold uppercase tracking-[0.15em] text-[#9b472f]">Final check</p><h2 id="review-title" className="mt-2 text-2xl font-bold">Review the week before publishing</h2></div><StatusPill label={`${approved.length} of ${visible.length} approved`} tone={approved.length === visible.length ? "success" : "warning"} /></div>
        <DayScheduleList
          teams={visibleSchedule}
          mode="review"
          defaultOpenDay="Monday"
          statusForTeam={reviewStatus}
          onChangeTeam={onBack}
          setStatusMessage={setStatusMessage}
        />
        {!state.suggestionsGenerated && <p className="mt-4 rounded-xl bg-[#fff1d8] p-4 text-sm font-semibold text-[#6f4b16]">Generate suggestions before publishing this sample week.</p>}
      </section>

      <aside className="space-y-5">
        {state.publishedAt ? (
          <section className="rounded-3xl border border-[#bad3c4] bg-[#edf6f1] p-6" aria-labelledby="receipt-title">
            <CheckCircle2 className="size-9 text-[#347154]" aria-hidden="true" />
            <p className="mt-5 text-xs font-bold uppercase tracking-[0.15em] text-[#347154]">Sample receipt</p>
            <h2 id="receipt-title" className="mt-2 text-xl font-bold">Week published</h2>
            <dl className="mt-5 space-y-3 text-sm"><ReceiptRow label="Week" value={week.range} /><ReceiptRow label="Scope" value="Male Young Adults" /><ReceiptRow label="Teams" value={`${publishableSchedule.length} published`} /><ReceiptRow label="Published" value={state.publishedAt} /><ReceiptRow label="Revision" value="Sample R1" /></dl>
            <p className="mt-5 border-t border-[#cbded3] pt-4 text-xs leading-5 text-[#53675b]">This receipt exists only in your browser preview. No real members were contacted.</p>
          </section>
        ) : confirmPublish ? (
          <section className="rounded-3xl border border-[#d9b5a5] bg-white p-6 shadow-[0_18px_55px_rgba(44,52,64,0.12)]" aria-labelledby="confirm-publish-title">
            <p className="text-xs font-bold uppercase tracking-[0.15em] text-[#9b472f]">Step 2 of 2 · Confirm publication</p>
            <h2 id="confirm-publish-title" className="mt-3 text-xl font-bold">Publish this sample week?</h2>
            <p className="mt-2 text-sm leading-6 text-[#68625b]">This will publish {publishableSchedule.length} Male Young Adults teams for {week.range}: {approved.length} newly applied {approved.length === 1 ? "suggestion" : "suggestions"} plus {publishableSchedule.length - approved.length} existing locked {publishableSchedule.length - approved.length === 1 ? "team" : "teams"}. Unapplied or rejected suggestions stay private.</p>
            <div className="mt-5 rounded-2xl bg-[#f7f3ee] p-4 text-sm">
              <p className="font-bold">No real schedule will change.</p>
              <p className="mt-1 leading-5 text-[#706a62]">The preview creates only a local sample receipt in this browser.</p>
            </div>
            <div className="mt-6 grid gap-2">
              <button type="button" disabled={busy} onClick={publishWeek} className={primaryButton}>{busy ? "Publishing sample…" : "Confirm and publish sample week"}</button>
              <button type="button" disabled={busy} onClick={() => { setConfirmPublish(false); setStatusMessage("Sample publication canceled; the approved teams remain available for review."); }} className={secondaryButton}>Cancel and keep reviewing</button>
            </div>
          </section>
        ) : (
          <section className="rounded-3xl bg-[#2f3b47] p-6 text-white" aria-labelledby="publish-title">
            <p className="text-xs font-bold uppercase tracking-[0.15em] text-[#efb9a4]">Step 1 of 2 · Review</p>
            <h2 id="publish-title" className="mt-3 text-xl font-bold">Ready to publish?</h2>
            <p className="mt-2 text-sm leading-6 text-[#d6dde1]">Continue to a final confirmation showing exactly what this fictional publication will include.</p>
            <button type="button" disabled={!publisher || busy || approved.length === 0} onClick={() => { setConfirmPublish(true); setStatusMessage("Final sample publication confirmation opened."); }} className="mt-6 inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-xl bg-white px-4 text-sm font-bold text-[#2f3b47] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white disabled:cursor-not-allowed disabled:opacity-55"><CalendarCheck2 className="size-4" aria-hidden="true" />Review publication</button>
            {!publisher && <p className="mt-3 text-xs leading-5 text-[#efc9ba]">{preparer ? "This role may prepare private drafts but cannot publish the week." : state.role === "app-admin" ? "App admins manage access and proxy availability but cannot prepare or publish schedules." : "Members may review schedules but cannot prepare or publish them."}</p>}
          </section>
        )}
        <button type="button" onClick={onBack} className={`${secondaryButton} w-full justify-center`}>Back to suggestions</button>
      </aside>
    </div>
  );
}

function DayScheduleList({
  teams,
  mode,
  defaultOpenDay,
  statusForTeam,
  onChangeTeam,
  setStatusMessage,
}: {
  teams: SampleScheduleTeam[];
  mode: "review" | "schedule";
  defaultOpenDay: (typeof days)[number];
  statusForTeam: (team: SampleScheduleTeam) => string;
  onChangeTeam?: () => void;
  setStatusMessage?: (message: string) => void;
}) {
  const [openDay, setOpenDay] = useState<(typeof days)[number] | null>(defaultOpenDay);

  function toggleDay(day: (typeof days)[number], dayTeams: SampleScheduleTeam[], peopleCount: number) {
    const opening = openDay !== day;
    setOpenDay(opening ? day : null);
    setStatusMessage?.(`${day} schedule ${opening ? "expanded" : "collapsed"}. ${dayTeams.length} ${dayTeams.length === 1 ? "team" : "teams"}, ${peopleCount} ${peopleCount === 1 ? "person" : "people"} preaching.`);
  }

  return (
    <section className="mt-6" aria-labelledby={`${mode}-day-schedule-title`}>
      <div className="mb-3 flex flex-wrap items-end justify-between gap-2 px-1">
        <div>
          <h2 id={`${mode}-day-schedule-title`} className="text-lg font-bold">Monday–Thursday overview</h2>
          <p className="mt-1 text-sm text-[#706a62]">Open any day for the complete chronological schedule.</p>
        </div>
        <p className="text-xs font-bold uppercase tracking-[0.12em] text-[#8c422e]">Counts use unique people</p>
      </div>

      <div className="space-y-3">
        {days.map((day) => {
          const dayTeams = teams.filter((team) => team.day === day).sort((left, right) => left.startMinutes - right.startMinutes || left.id.localeCompare(right.id));
          const uniquePeople = new Set(dayTeams.flatMap((team) => team.people));
          const expanded = openDay === day;
          const first = dayTeams[0];
          const last = dayTeams[dayTeams.length - 1];
          const timeSpan = first && last ? `${formatMinutes(first.startMinutes)}–${formatMinutes(last.endMinutes)}` : "No time scheduled";
          const detailsId = `${mode}-${day.toLowerCase()}-schedule`;
          const buttonId = `${detailsId}-button`;
          const summaryStatus = dayTeams.length === 0
            ? "No teams scheduled"
            : mode === "review" && dayTeams.some((team) => ["Needs review", "Rejected"].includes(statusForTeam(team)))
              ? "Needs attention"
              : mode === "review" ? "Ready to publish" : statusForTeam(dayTeams[0]);
          return (
            <article key={day} className="overflow-hidden rounded-2xl border border-[#dcd5cd] bg-white shadow-[0_8px_24px_rgba(44,52,64,0.05)]">
              <h3>
                <button
                  id={buttonId}
                  type="button"
                  aria-expanded={expanded}
                  aria-controls={detailsId}
                  aria-label={`${day}: ${dayTeams.length} ${dayTeams.length === 1 ? "team" : "teams"}, ${uniquePeople.size} ${uniquePeople.size === 1 ? "person" : "people"} preaching. ${expanded ? "Hide" : "Show"} ${day} schedule.`}
                  onClick={() => toggleDay(day, dayTeams, uniquePeople.size)}
                  className="flex min-h-20 w-full items-center gap-3 px-4 py-4 text-left hover:bg-[#fbf6f2] focus-visible:outline-2 focus-visible:outline-offset-[-3px] focus-visible:outline-[#9f4a32] sm:px-5"
                >
                  <span className="min-w-0 flex-1">
                    <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
                      <span className="text-lg font-black">{day}</span>
                      <span className="text-sm font-bold text-[#8a402d]">{dayTeams.length} {dayTeams.length === 1 ? "team" : "teams"} · {uniquePeople.size} {uniquePeople.size === 1 ? "person" : "people"} preaching</span>
                    </span>
                    <span className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-[#706a62]">
                      <span>{timeSpan}</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-semibold">{summaryStatus}</span>
                    </span>
                  </span>
                  <ChevronDown className={`size-5 shrink-0 text-[#7a7269] transition-transform motion-reduce:transition-none ${expanded ? "rotate-180" : ""}`} aria-hidden="true" />
                </button>
              </h3>

              {expanded && (
                <div id={detailsId} role="region" aria-labelledby={buttonId} className="border-t border-[#e2dcd5] bg-[#fbfaf8] px-4 py-4 sm:px-5">
                  <h4 className="sr-only">{day} complete schedule</h4>
                  {dayTeams.length === 0 ? (
                    <p className="rounded-xl border border-dashed border-[#d4ccc3] bg-white p-4 text-sm font-semibold text-[#706a62]">No preaching teams are scheduled for {day}.</p>
                  ) : (
                    <ol className="space-y-3">
                      {dayTeams.map((team) => {
                        const status = statusForTeam(team);
                        const tone = status === "Published" || status === "Applied" || status === "Locked" ? "success" : status === "Needs review" || status === "Rejected" ? "warning" : "neutral";
                        return (
                          <li key={team.id} className="rounded-2xl border border-[#ded7cf] bg-white p-4" data-testid={`${mode}-team-${team.id}`}>
                            <div className="flex flex-wrap items-start justify-between gap-3">
                              <div>
                                <p className="text-lg font-black tracking-[-0.02em]">{team.time}</p>
                                <p className="mt-1 text-xs font-bold uppercase tracking-[0.12em] text-[#8c422e]">{team.kind} · {team.people.length} people</p>
                              </div>
                              <StatusPill label={status} tone={tone} />
                            </div>

                            {team.segments ? (
                              <div className="mt-4 space-y-2">
                                {team.segments.map((segment, index) => (
                                  <div key={segment.time}>
                                    {index > 0 && <p className="mb-2 text-center text-xs font-bold text-[#91432e]">Handoff through {team.handoffThrough}</p>}
                                    <div className="rounded-xl bg-[#f6f2ed] px-3 py-3 text-sm">
                                      <p className="font-black">{segment.time}</p>
                                      <p className="mt-1 font-semibold leading-5">{segment.people.join(" + ")}</p>
                                    </div>
                                  </div>
                                ))}
                                <p className="rounded-xl border border-[#d8b7aa] bg-[#fbf1ec] px-3 py-2 text-sm font-bold text-[#7b3c2a]">{team.handoffThrough?.replace(/^Br\.\s/, "")}&apos;s continuous commitment: {team.time}</p>
                              </div>
                            ) : (
                              <ul className="mt-4 space-y-1.5">
                                {team.people.map((person) => <li key={person} className="font-bold leading-6">{person}</li>)}
                              </ul>
                            )}

                            <div className="mt-4 grid gap-2 border-t border-[#e6e0d9] pt-4 text-sm sm:grid-cols-3">
                              <p><span className="font-bold">Group:</span> {team.groupLabel}</p>
                              <p className="flex items-start gap-1.5"><MapPin className="mt-0.5 size-4 shrink-0 text-[#8b4430]" aria-hidden="true" /><span>{team.place}</span></p>
                              <p><span className="font-bold">Confirmation:</span> {team.confirmation}</p>
                            </div>

                            {mode === "review" && onChangeTeam && team.sourceSuggestionId !== null && (
                              <button type="button" onClick={onChangeTeam} className={`${textButton} mt-3`}>Change {day} team<span className="sr-only"> at {team.time}</span></button>
                            )}
                          </li>
                        );
                      })}
                    </ol>
                  )}
                </div>
              )}
            </article>
          );
        })}
      </div>
    </section>
  );
}

function formatMinutes(totalMinutes: number) {
  const hour24 = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  const hour12 = hour24 % 12 || 12;
  return `${hour12}:${minutes.toString().padStart(2, "0")} ${hour24 >= 12 ? "PM" : "AM"}`;
}

function ScheduleView({ role, published, publishedSuggestionIds, includeOtherGroups }: { role: PreviewRole; published: boolean; publishedSuggestionIds: string[]; includeOtherGroups: boolean }) {
  const globalScheduler = ["overseer", "assistant-overseer"].includes(role);
  const maySeeDrafts = canPrepareTeams(role);
  const [selectedAgeGroupId, setSelectedAgeGroupId] = useState("male-young-adults");
  const selectedAgeGroup = ageGroups.find((group) => group.id === selectedAgeGroupId) ?? ageGroups[0];
  const selectedAgeGroupTeams = ageGroupWeekSchedules[selectedAgeGroupId] ?? [];
  const visibleTeams = selectedAgeGroupTeams.filter((team) => {
    if (team.sourceSuggestionId === null) return true;
    if (published) return publishedSuggestionIds.includes(team.sourceSuggestionId);
    if (!maySeeDrafts) return false;
    return team.sourceSuggestionId !== "bridge" || includeOtherGroups;
  });

  return (
    <div className="mx-auto max-w-6xl">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <PageHeading eyebrow={`${selectedAgeGroup.label} · All groups`} title="Week schedule" description="Choose a day to see every published team, time, place, and confirmation." />
        {globalScheduler && (
          <label className="w-full rounded-2xl border border-[#d7d0c7] bg-white p-3 text-sm sm:w-72">
            <span className="block text-xs font-bold uppercase tracking-[0.12em] text-[#8c422e]">Age group</span>
            <select value={selectedAgeGroupId} onChange={(event) => setSelectedAgeGroupId(event.target.value)} aria-label="Schedule age group" className="mt-1 min-h-11 w-full rounded-xl bg-white px-2 font-bold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#9f4a32]">
              {ageGroups.map((group) => <option key={group.id} value={group.id}>{group.label}</option>)}
            </select>
          </label>
        )}
      </div>
      <DayScheduleList
        key={selectedAgeGroupId}
        teams={visibleTeams}
        mode="schedule"
        defaultOpenDay="Monday"
        statusForTeam={(team) => published || team.sourceSuggestionId === null ? "Published" : "Draft sample"}
      />
    </div>
  );
}

function PeopleView({ role }: { role: PreviewRole }) {
  const proxy = canEnterForOthers(role);
  return <div className="mx-auto max-w-6xl"><PageHeading eyebrow="Male Young Adults" title="People" description="Both groups are visible inside this sample age group." /><div className="mt-7 grid gap-4 sm:grid-cols-2 xl:grid-cols-3">{members.map((member) => <article key={member.id} className={panel}><div className="flex items-start gap-3"><span className="grid size-11 shrink-0 place-items-center rounded-full bg-[#eadfd7] text-xs font-black text-[#813c29]">{member.initials}</span><div className="min-w-0"><h2 className="font-bold leading-6">{member.name}</h2><p className="mt-1 text-sm text-[#706a62]">{member.group} · {member.unit}</p></div></div><div className="mt-5 flex items-center justify-between gap-3 border-t border-[#e2dcd5] pt-4"><span className="text-xs font-bold text-[#706a62]">{member.role}</span>{proxy && <button type="button" className={textButton}>Enter availability<span className="sr-only"> for {member.name}</span></button>}</div></article>)}</div></div>;
}

function PlacesView() {
  const places = [["Boca Park", "Group One · Active"], ["Downtown Summerlin", "Both groups · Active"], ["Centennial Center", "Group Two · Active"]];
  return <div className="mx-auto max-w-5xl"><PageHeading eyebrow="Sample directory" title="Places" description="Fictional locations available to this sample schedule." /><div className="mt-7 space-y-3">{places.map(([name, detail]) => <article key={name} className={`${panel} flex flex-wrap items-center gap-4`}><span className="grid size-11 place-items-center rounded-2xl bg-[#eee3dc] text-[#91432e]"><MapPin className="size-5" aria-hidden="true" /></span><div className="min-w-0 flex-1"><h2 className="font-bold">{name}</h2><p className="mt-1 text-sm text-[#706a62]">{detail}</p></div><StatusPill label="Available" tone="success" /></article>)}</div></div>;
}

function MeView({ role, scope }: { role: string; scope: string }) {
  return <div className="mx-auto max-w-4xl"><PageHeading eyebrow="Sample profile" title="Br. Samuel Brooks" description="Review the role and visibility boundary currently selected in the preview." /><section className={`${panel} mt-7`}><div className="flex flex-wrap items-center gap-4"><span className="grid size-16 place-items-center rounded-2xl bg-[#eadfd7] text-lg font-black text-[#813c29]">SB</span><div><h2 className="text-xl font-bold">{role}</h2><p className="mt-1 text-sm text-[#706a62]">Male Young Adults · Group One · Unit A</p></div></div><dl className="mt-6 grid gap-4 border-t border-[#e2dcd5] pt-5 sm:grid-cols-2"><DetailTerm label="Schedule scope" value={scope} /><DetailTerm label="Preview storage" value="This browser only" /><DetailTerm label="Notifications" value="Sample reminders enabled" /><DetailTerm label="Language" value="English sample" /></dl></section></div>;
}

function MoreView({ onNavigate }: { onNavigate: (view: string) => void }) {
  return <div className="mx-auto max-w-3xl"><PageHeading eyebrow="Sample navigation" title="More" description="Open places or your sample profile." /><div className="mt-7 grid gap-4 sm:grid-cols-2"><MoreLink icon={MapPin} label="Places" detail="View sample preaching locations" onClick={() => onNavigate("places")} /><MoreLink icon={CircleUserRound} label="Me" detail="View role and privacy scope" onClick={() => onNavigate("me")} /></div></div>;
}

function MoreLink({ icon: Icon, label, detail, onClick }: { icon: typeof MapPin; label: string; detail: string; onClick: () => void }) {
  return <button type="button" onClick={onClick} className={`${panel} flex min-h-24 items-center gap-4 text-left hover:border-[#c79e8e] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#9f4a32]`}><span className="grid size-11 place-items-center rounded-xl bg-[#eee3dc] text-[#91432e]"><Icon className="size-5" aria-hidden="true" /></span><span className="min-w-0 flex-1"><span className="block font-bold">{label}</span><span className="mt-1 block text-sm text-[#706a62]">{detail}</span></span><ChevronRight className="size-5 text-[#8b847b]" aria-hidden="true" /></button>;
}

function PageHeading({ eyebrow, title, description }: { eyebrow: string; title: string; description: string }) {
  return <header><p className="text-xs font-bold uppercase tracking-[0.17em] text-[#9b472f]">{eyebrow}</p><h1 className="mt-2 max-w-4xl text-3xl font-black tracking-[-0.045em] text-[#28313d] sm:text-4xl">{title}</h1><p className="mt-3 max-w-3xl text-sm leading-6 text-[#6d675f] sm:text-base">{description}</p></header>;
}

function Detail({ icon: Icon, label, value }: { icon: typeof UsersRound; label: string; value: string }) {
  return <div className="flex gap-3"><span className="grid size-10 shrink-0 place-items-center rounded-xl bg-[#eee3dc] text-[#91432e]"><Icon className="size-5" aria-hidden="true" /></span><div><p className="text-xs font-bold uppercase tracking-[0.12em] text-[#817a72]">{label}</p><p className="mt-1 font-bold leading-6">{value}</p></div></div>;
}

function DetailTerm({ label, value }: { label: string; value: string }) { return <div><dt className="text-xs font-bold uppercase tracking-[0.12em] text-[#817a72]">{label}</dt><dd className="mt-2 font-semibold leading-6">{value}</dd></div>; }
function ReceiptRow({ label, value }: { label: string; value: string }) { return <div className="flex items-start justify-between gap-4"><dt className="text-[#637269]">{label}</dt><dd className="text-right font-bold">{value}</dd></div>; }

function StatusPill({ label, tone }: { label: string; tone: "success" | "warning" | "info" | "neutral" }) {
  const colors = { success: "bg-[#e3efe8] text-[#2e6547]", warning: "bg-[#fff0d8] text-[#73501a]", info: "bg-[#e6edf2] text-[#38556a]", neutral: "bg-[#eeeae5] text-[#5d5852]" };
  return <span className={`inline-flex min-h-7 shrink-0 items-center rounded-full px-2.5 text-[11px] font-bold ${colors[tone]}`}>{label}</span>;
}

function EmptyState({ icon: Icon, title, description, actionLabel, onAction }: { icon: typeof Sparkles; title: string; description: string; actionLabel: string; onAction: () => void }) {
  return <section className={`${panel} mx-auto max-w-2xl py-12 text-center`}><span className="mx-auto grid size-14 place-items-center rounded-2xl bg-[#eee3dc] text-[#91432e]"><Icon className="size-7" aria-hidden="true" /></span><h2 className="mt-5 text-2xl font-bold">{title}</h2><p className="mx-auto mt-2 max-w-md text-sm leading-6 text-[#706a62]">{description}</p><button type="button" onClick={onAction} className={`${primaryButton} mt-6`}>{actionLabel}</button></section>;
}

const alternatePeople: Record<(typeof suggestions)[number]["id"], readonly string[]> = {
  "two-person": ["Br. Samuel Brooks", "Br. Jonah Williams"],
  "three-person": ["Br. Mateo Rivera", "Br. Jonah Williams", "Br. Gabriel Flores"],
  bridge: ["Br. Mateo Rivera + Br. Nathan Kim", "Br. Nathan Kim + Br. Isaac Thompson"],
};

const timeOptions = ["4:00 PM", "4:30 PM", "5:00 PM", "5:30 PM", "6:00 PM", "6:30 PM", "7:00 PM", "7:30 PM", "8:00 PM"];
const statusLabel = (status: AvailabilityStatus) => ({ "not-answered": "Not answered", available: "Available", "not-sure": "Not sure", unavailable: "Unavailable" })[status];
const initials = (name: string) => name.replace(/^(Br\.|Missionary)\s/, "").split(" ").slice(0, 2).map((part) => part[0]).join("");

const panel = "rounded-3xl border border-[#dcd5cd] bg-white p-5 shadow-[0_12px_36px_rgba(44,52,64,0.06)] sm:p-6";
const primaryButton = "inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-[#a84f35] px-4 text-sm font-bold text-white shadow-sm hover:bg-[#91412c] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#9f4a32] disabled:cursor-not-allowed disabled:opacity-55";
const secondaryButton = "inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border border-[#cfc6bc] bg-white px-4 text-sm font-bold text-[#4f4b46] hover:border-[#b9806c] hover:bg-[#fbf5f1] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#9f4a32] disabled:cursor-not-allowed disabled:opacity-55";
const textButton = "inline-flex min-h-11 items-center rounded-xl px-3 text-sm font-bold text-[#8c402c] underline decoration-[#d3a99b] underline-offset-4 hover:bg-[#f8eee9] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#9f4a32] disabled:cursor-not-allowed disabled:opacity-55";
const shellLink = "flex min-h-11 w-full items-center gap-3 rounded-xl px-3 text-sm font-bold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#9f4a32]";
const timeSelect = "mt-1.5 min-h-11 w-full rounded-xl border border-[#d4ccc3] bg-white px-2 text-sm font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#9f4a32]";
