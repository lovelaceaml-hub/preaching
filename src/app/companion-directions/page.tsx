import type { Metadata } from "next";
import Link from "next/link";
import {
  ArrowRight,
  BookOpen,
  CalendarCheck,
  Check,
  ClipboardCheck,
  Clock3,
  MapPin,
  MessageSquareText,
  Phone,
  Route,
  UserRoundPlus,
  UsersRound,
} from "lucide-react";
import { assertPreviewRouteAvailable } from "@/lib/preview-routes";

export const metadata: Metadata = {
  title: "Preaching Companion — Design Directions",
  description: "Fictional phone and desktop concepts for the Preaching Companion workflow.",
};

const journey = ["Assignment", "Record result", "Contact saved", "Follow up"];

function JourneyRail({ dark = false }: { dark?: boolean }) {
  return (
    <ol className="grid grid-cols-4 gap-2" aria-label="Preaching Companion journey">
      {journey.map((step, index) => (
        <li key={step} className="min-w-0">
          <div className={`mb-2 h-1.5 rounded-full ${dark ? "bg-white/25" : "bg-current/15"}`}>
            <div className={`h-full rounded-full ${index < 3 ? (dark ? "bg-[#f5bf8f]" : "bg-current") : "w-1/3 bg-current/45"}`} />
          </div>
          <p className="truncate text-[10px] font-bold uppercase tracking-[0.08em]">{step}</p>
        </li>
      ))}
    </ol>
  );
}

function PhoneShell({
  label,
  className,
  children,
}: {
  label: string;
  className: string;
  children: React.ReactNode;
}) {
  return (
    <section aria-label={`${label} phone concept`} className={`mx-auto w-full max-w-[375px] overflow-hidden rounded-[34px] border-[7px] border-[#242a31] shadow-[0_24px_60px_rgba(32,35,42,0.18)] ${className}`}>
      <div className="mx-auto mt-2 h-1.5 w-20 rounded-full bg-[#242a31]/30" />
      {children}
    </section>
  );
}

function DesktopShell({
  label,
  className,
  children,
}: {
  label: string;
  className: string;
  children: React.ReactNode;
}) {
  return (
    <section aria-label={`${label} desktop concept`} className={`min-h-[610px] overflow-hidden rounded-[26px] border shadow-[0_22px_70px_rgba(32,35,42,0.12)] ${className}`}>
      {children}
    </section>
  );
}

function DirectionHeader({
  letter,
  title,
  adjectives,
  description,
  recommended = false,
}: {
  letter: string;
  title: string;
  adjectives: string;
  description: string;
  recommended?: boolean;
}) {
  return (
    <header className="mx-auto mb-8 max-w-4xl text-center">
      <div className="mb-3 flex items-center justify-center gap-3">
        <span className="grid size-10 place-items-center rounded-2xl bg-[#2c3440] text-sm font-black text-white">{letter}</span>
        {recommended && <span className="rounded-full bg-[#edf7f0] px-3 py-1 text-xs font-bold text-[#315f43]">Recommended</span>}
      </div>
      <h2 className="text-3xl font-bold tracking-[-0.04em] text-[#2c3440] sm:text-4xl">{title}</h2>
      <p className="mt-2 text-sm font-bold uppercase tracking-[0.12em] text-[#9f4f39]">{adjectives}</p>
      <p className="mx-auto mt-4 max-w-2xl text-base leading-7 text-[#656b72]">{description}</p>
    </header>
  );
}

function CompanionPathPhone() {
  return (
    <PhoneShell label="Companion Path" className="bg-[#f6f3ef] text-[#2c3440]">
      <div className="px-5 pb-7 pt-4">
        <div className="flex items-center justify-between">
          <div>
            <p className="text-[10px] font-black uppercase tracking-[0.12em] text-[#9f4f39]">Preaching Companion</p>
            <p className="mt-1 text-xs font-semibold text-[#77736d]">Monday, July 27</p>
          </div>
          <span className="grid size-10 place-items-center rounded-2xl bg-white font-bold shadow-sm">S</span>
        </div>
        <div className="mt-6">
          <JourneyRail />
        </div>
        <div className="mt-6 rounded-[24px] bg-[#2c3440] p-5 text-white shadow-lg">
          <p className="text-[10px] font-bold uppercase tracking-[0.12em] text-[#f1b89f]">Your assignment</p>
          <h3 className="mt-2 text-2xl font-bold">Today · 5:30 PM</h3>
          <div className="mt-4 grid gap-3 text-sm">
            <p className="flex items-center gap-2"><UsersRound className="size-4 text-[#f1b89f]" /> Br. Samuel + Br. Mateo</p>
            <p className="flex items-center gap-2"><MapPin className="size-4 text-[#f1b89f]" /> Boca Park</p>
          </div>
          <button type="button" className="mt-5 flex min-h-12 w-full items-center justify-center gap-2 rounded-2xl bg-[#c9856b] px-4 font-bold text-white">
            Record results <ArrowRight className="size-4" />
          </button>
        </div>
        <div className="relative ml-5 border-l-2 border-dashed border-[#d6a28e] py-5 pl-6">
          <span className="absolute -left-2 top-8 grid size-4 place-items-center rounded-full bg-[#9f4f39] text-white"><Check className="size-3" /></span>
          <p className="text-xs font-bold uppercase tracking-[0.08em] text-[#9f4f39]">Result saved</p>
          <h4 className="mt-1 text-lg font-bold">Jordan is ready for follow-up</h4>
          <p className="mt-2 text-sm leading-6 text-[#656b72]">Shared with Br. Mateo · Met at Boca Park</p>
        </div>
        <div className="rounded-[20px] border border-[#dcd4ca] bg-white p-4">
          <div className="flex items-start justify-between gap-3">
            <div>
              <p className="text-xs font-bold text-[#9f4f39]">Next action</p>
              <p className="mt-1 font-bold">Call Jordan on Thursday</p>
            </div>
            <Phone className="size-5 text-[#9f4f39]" />
          </div>
        </div>
      </div>
    </PhoneShell>
  );
}

function CompanionPathDesktop() {
  return (
    <DesktopShell label="Companion Path" className="border-[#ddd6cc] bg-[#f6f3ef] text-[#2c3440]">
      <div className="grid min-h-[610px] grid-cols-[190px_1fr_270px]">
        <aside className="border-r border-[#ddd6cc] bg-[#fbfbfa] p-5">
          <p className="text-sm font-black">Preaching Companion</p>
          <nav className="mt-8 space-y-2 text-sm font-semibold">
            {["Today", "Schedule", "Contacts", "Places", "Me"].map((item, index) => (
              <p key={item} className={`rounded-xl px-3 py-3 ${index === 0 ? "bg-[#f6eae5] text-[#803e2d]" : "text-[#656b72]"}`}>{item}</p>
            ))}
          </nav>
        </aside>
        <main className="p-7">
          <p className="text-xs font-bold uppercase tracking-[0.12em] text-[#9f4f39]">Monday · Member view</p>
          <h3 className="mt-2 text-3xl font-bold tracking-[-0.04em]">One clear next step</h3>
          <div className="mt-6"><JourneyRail /></div>
          <div className="mt-7 grid grid-cols-[1.2fr_.8fr] gap-5">
            <article className="rounded-[24px] bg-[#2c3440] p-6 text-white">
              <p className="text-xs font-bold uppercase tracking-[0.1em] text-[#f1b89f]">Today’s assignment</p>
              <h4 className="mt-2 text-2xl font-bold">5:30–6:30 PM</h4>
              <p className="mt-4 flex items-center gap-2 text-sm"><UsersRound className="size-4" /> Br. Samuel + Br. Mateo</p>
              <p className="mt-3 flex items-center gap-2 text-sm"><MapPin className="size-4" /> Boca Park</p>
              <button type="button" className="mt-6 flex min-h-12 w-full items-center justify-center gap-2 rounded-2xl bg-[#c9856b] font-bold">Record results <ArrowRight className="size-4" /></button>
            </article>
            <article className="rounded-[24px] border border-[#ddd6cc] bg-white p-6">
              <p className="text-xs font-bold uppercase tracking-[0.1em] text-[#9f4f39]">Shared report</p>
              <p className="mt-3 font-bold">1 contact added</p>
              <p className="mt-2 text-sm leading-6 text-[#656b72]">Jordan · met at Boca Park · shared with Br. Mateo</p>
              <div className="mt-5 rounded-xl bg-[#edf7f0] p-3 text-sm font-bold text-[#315f43]">Report complete</div>
            </article>
          </div>
        </main>
        <aside className="border-l border-[#ddd6cc] bg-[#fbfbfa] p-6">
          <p className="text-xs font-bold uppercase tracking-[0.1em] text-[#77736d]">Coming up</p>
          <h4 className="mt-2 text-xl font-bold">Follow-up path</h4>
          <div className="mt-5 space-y-3">
            <div className="rounded-2xl border border-[#ddd6cc] bg-white p-4">
              <p className="font-bold">Call Jordan</p><p className="mt-1 text-xs text-[#656b72]">Thursday · with Br. Mateo</p>
            </div>
            <div className="rounded-2xl border border-[#ddd6cc] bg-white p-4">
              <p className="font-bold">Staff of Moses</p><p className="mt-1 text-xs text-[#656b72]">Tuesday · 6:00 PM</p>
            </div>
          </div>
        </aside>
      </div>
    </DesktopShell>
  );
}

function FieldNotesPhone() {
  return (
    <PhoneShell label="Field Notes" className="bg-[#fbf6e9] text-[#362d26]">
      <div className="px-5 pb-7 pt-4">
        <p className="font-serif text-2xl font-bold">Field notes</p>
        <p className="mt-1 text-xs font-semibold uppercase tracking-[0.12em] text-[#8b6847]">Preaching Companion · July 27</p>
        <div className="mt-5 rounded-r-[22px] border-l-4 border-[#b36c4d] bg-white p-5 shadow-[0_8px_24px_rgba(74,54,34,0.08)]">
          <div className="flex justify-between gap-3">
            <div><p className="text-xs font-bold text-[#8b6847]">Assignment bookmark</p><h3 className="mt-1 text-xl font-bold">Boca Park</h3></div>
            <MapPin className="size-5 text-[#b36c4d]" />
          </div>
          <p className="mt-3 text-sm">5:30 PM · Br. Samuel + Br. Mateo</p>
        </div>
        <div className="mt-6">
          <p className="text-xs font-bold uppercase tracking-[0.12em] text-[#8b6847]">Write today’s result</p>
          <div className="mt-3 grid grid-cols-2 gap-3">
            <button type="button" className="min-h-20 rounded-[18px] border border-[#ddccb3] bg-[#fffdf7] p-3 text-left font-bold"><UserRoundPlus className="mb-2 size-5 text-[#b36c4d]" />New contact</button>
            <button type="button" className="min-h-20 rounded-[18px] border border-[#ddccb3] bg-[#fffdf7] p-3 text-left font-bold"><MessageSquareText className="mb-2 size-5 text-[#b36c4d]" />Add a note</button>
          </div>
        </div>
        <article className="mt-6 rounded-[22px] bg-[#efe2c9] p-5">
          <p className="text-xs font-bold uppercase tracking-[0.12em] text-[#765333]">Jordan · entry saved</p>
          <p className="mt-3 font-serif text-xl font-bold">“Interested in the Staff of Moses study.”</p>
          <p className="mt-3 text-sm leading-6 text-[#69594b]">Met with Br. Mateo at Boca Park. Response: positive.</p>
        </article>
        <div className="mt-6 flex items-center gap-3 border-t border-[#ddccb3] pt-5">
          <CalendarCheck className="size-5 text-[#b36c4d]" />
          <div><p className="font-bold">Follow up Thursday</p><p className="text-xs text-[#76695d]">Jordan · Call</p></div>
        </div>
      </div>
    </PhoneShell>
  );
}

function FieldNotesDesktop() {
  return (
    <DesktopShell label="Field Notes" className="border-[#ddccb3] bg-[#fbf6e9] text-[#362d26]">
      <div className="grid min-h-[610px] grid-cols-[235px_1fr_250px]">
        <aside className="border-r border-[#ddccb3] bg-[#f3ead8] p-6">
          <p className="font-serif text-2xl font-bold">Field notes</p>
          <p className="mt-1 text-[10px] font-bold uppercase tracking-[0.13em] text-[#8b6847]">Preaching Companion</p>
          <p className="mt-8 text-xs font-bold uppercase tracking-[0.1em] text-[#8b6847]">Contacts</p>
          {["Jordan", "Alex", "Taylor"].map((name, index) => (
            <div key={name} className={`mt-3 rounded-r-xl border-l-4 p-3 ${index === 0 ? "border-[#b36c4d] bg-white" : "border-transparent"}`}>
              <p className="font-bold">{name}</p><p className="mt-1 text-xs text-[#76695d]">{index === 0 ? "Follow up Thursday" : "Last contact 4 days ago"}</p>
            </div>
          ))}
        </aside>
        <main className="p-8">
          <div className="flex items-start justify-between">
            <div><p className="text-xs font-bold uppercase tracking-[0.12em] text-[#8b6847]">Jordan’s journal</p><h3 className="mt-2 font-serif text-4xl font-bold">A promising first conversation</h3></div>
            <span className="rounded-full border border-[#ddccb3] bg-white px-3 py-1 text-xs font-bold">Private + Br. Mateo</span>
          </div>
          <div className="mt-8 border-l-2 border-[#caa982] pl-7">
            <article className="relative rounded-[20px] bg-white p-6 shadow-sm">
              <span className="absolute -left-[38px] top-7 size-5 rounded-full border-4 border-[#fbf6e9] bg-[#b36c4d]" />
              <p className="text-xs font-bold uppercase tracking-[0.1em] text-[#8b6847]">Monday · Boca Park</p>
              <p className="mt-3 font-serif text-xl font-bold">Met during the 5:30 PM assignment</p>
              <p className="mt-3 text-sm leading-6 text-[#69594b]">Interested in the Staff of Moses study. Br. Mateo was present and can add to this shared history.</p>
            </article>
            <article className="relative mt-5 rounded-[20px] border border-dashed border-[#caa982] p-6">
              <span className="absolute -left-[38px] top-7 size-5 rounded-full border-4 border-[#fbf6e9] bg-[#efe2c9]" />
              <p className="text-xs font-bold uppercase tracking-[0.1em] text-[#8b6847]">Next entry</p>
              <button type="button" className="mt-3 flex min-h-12 items-center gap-2 rounded-xl bg-[#b36c4d] px-5 font-bold text-white"><MessageSquareText className="size-4" /> Log activity</button>
            </article>
          </div>
        </main>
        <aside className="border-l border-[#ddccb3] bg-[#fffaf0] p-6">
          <p className="text-xs font-bold uppercase tracking-[0.1em] text-[#8b6847]">Next actions</p>
          <div className="mt-5 rounded-2xl bg-[#efe2c9] p-4"><p className="font-bold">Call Thursday</p><p className="mt-1 text-xs">Seven-day follow-up</p></div>
          <div className="mt-4 rounded-2xl border border-[#ddccb3] bg-white p-4"><p className="font-bold">Staff of Moses</p><p className="mt-1 text-xs">0 of 20 subjects</p></div>
        </aside>
      </div>
    </DesktopShell>
  );
}

function ReadyBoardPhone() {
  return (
    <PhoneShell label="Ready Board" className="bg-[#eef2f5] text-[#1d2b36]">
      <div className="px-5 pb-7 pt-4">
        <div className="rounded-[22px] bg-[#163246] p-5 text-white">
          <p className="text-xs font-bold uppercase tracking-[0.12em] text-[#9ac5d9]">Preaching Companion</p>
          <h3 className="mt-2 text-2xl font-bold">2 actions today</h3>
          <p className="mt-2 text-sm text-[#d6e6ee]">Finish your report, then call Jordan.</p>
        </div>
        <div className="mt-5 grid grid-cols-4 gap-2 text-center text-[10px] font-bold">
          {["Prepare", "Assigned", "Report", "Follow up"].map((item, index) => (
            <div key={item} className={`rounded-xl px-1 py-3 ${index === 2 ? "bg-[#d36c4b] text-white" : "bg-white text-[#506473]"}`}>{item}</div>
          ))}
        </div>
        <section className="mt-6">
          <div className="flex items-center justify-between"><h4 className="font-bold">Report lane</h4><span className="rounded-full bg-[#fde7df] px-2.5 py-1 text-xs font-bold text-[#9f4228]">1 due</span></div>
          <article className="mt-3 rounded-[20px] border border-[#cbd6dc] bg-white p-5">
            <div className="flex justify-between gap-3"><div><p className="text-xs font-bold text-[#607684]">MON · 5:30 PM</p><p className="mt-1 text-lg font-bold">Boca Park</p></div><ClipboardCheck className="size-6 text-[#d36c4b]" /></div>
            <p className="mt-3 text-sm text-[#506473]">Br. Samuel + Br. Mateo</p>
            <button type="button" className="mt-5 min-h-12 w-full rounded-xl bg-[#d36c4b] font-bold text-white">Complete report</button>
          </article>
        </section>
        <section className="mt-6">
          <div className="flex items-center justify-between"><h4 className="font-bold">Follow-up lane</h4><span className="text-xs font-bold text-[#607684]">1 due</span></div>
          <div className="mt-3 flex items-center gap-3 rounded-[18px] bg-white p-4">
            <span className="grid size-10 place-items-center rounded-xl bg-[#e2edf2] font-bold">J</span>
            <div className="flex-1"><p className="font-bold">Jordan</p><p className="text-xs text-[#607684]">Call today · Staff of Moses</p></div>
            <Phone className="size-5 text-[#2a6f8d]" />
          </div>
        </section>
      </div>
    </PhoneShell>
  );
}

function ReadyBoardDesktop() {
  return (
    <DesktopShell label="Ready Board" className="border-[#cbd6dc] bg-[#eef2f5] text-[#1d2b36]">
      <header className="flex items-center justify-between bg-[#163246] px-7 py-5 text-white">
        <div><p className="text-sm font-black">Preaching Companion</p><p className="mt-1 text-xs text-[#bdd5e0]">Member readiness board</p></div>
        <p className="rounded-full bg-white/10 px-4 py-2 text-xs font-bold">Monday, July 27</p>
      </header>
      <div className="p-7">
        <div className="grid grid-cols-4 gap-4">
          {[
            ["Prepare", "0", "Week confirmed"],
            ["Assigned", "1", "Boca Park · 5:30"],
            ["Report", "1", "Result needed"],
            ["Follow up", "1", "Jordan due today"],
          ].map(([title, count, note], index) => (
            <section key={title} className={`rounded-[20px] border p-5 ${index === 2 ? "border-[#d36c4b] bg-[#fff6f2]" : "border-[#cbd6dc] bg-white"}`}>
              <div className="flex items-center justify-between"><h3 className="font-bold">{title}</h3><span className={`grid size-8 place-items-center rounded-lg text-sm font-black ${index === 2 ? "bg-[#d36c4b] text-white" : "bg-[#e2edf2] text-[#2a6f8d]"}`}>{count}</span></div>
              <p className="mt-3 text-xs text-[#607684]">{note}</p>
            </section>
          ))}
        </div>
        <div className="mt-6 grid grid-cols-[1.15fr_.85fr] gap-5">
          <section className="rounded-[24px] border border-[#cbd6dc] bg-white p-6">
            <div className="flex items-center justify-between"><div><p className="text-xs font-bold uppercase tracking-[0.1em] text-[#607684]">Report needed</p><h3 className="mt-2 text-2xl font-bold">Boca Park assignment</h3></div><Clock3 className="size-6 text-[#d36c4b]" /></div>
            <div className="mt-5 grid grid-cols-3 gap-3">
              {["No new contact", "Add contact", "Update contact"].map((item, index) => (
                <button key={item} type="button" className={`min-h-24 rounded-2xl border p-4 text-left text-sm font-bold ${index === 1 ? "border-[#d36c4b] bg-[#fff6f2] text-[#9f4228]" : "border-[#cbd6dc]"}`}>{item}</button>
              ))}
            </div>
            <div className="mt-5 rounded-2xl bg-[#eaf4ef] p-4 text-sm font-bold text-[#2c6848]">Jordan added · Br. Mateo can contribute</div>
          </section>
          <section className="rounded-[24px] bg-[#163246] p-6 text-white">
            <p className="text-xs font-bold uppercase tracking-[0.1em] text-[#9ac5d9]">Next accountable action</p>
            <h3 className="mt-3 text-2xl font-bold">Call Jordan today</h3>
            <p className="mt-3 text-sm leading-6 text-[#d6e6ee]">Seven days since first conversation. Staff of Moses is the next study.</p>
            <button type="button" className="mt-6 flex min-h-12 w-full items-center justify-center gap-2 rounded-xl bg-white font-bold text-[#163246]"><Phone className="size-4" /> Start call</button>
          </section>
        </div>
      </div>
    </DesktopShell>
  );
}

export default async function CompanionDirectionsPage() {
  await assertPreviewRouteAvailable();
  return (
    <main className="min-h-dvh bg-[#fbfbfa] px-5 py-10 sm:px-8 lg:px-12">
      <header className="mx-auto max-w-4xl text-center">
        <div className="mx-auto grid size-14 place-items-center rounded-[20px] bg-[#2c3440] text-white"><Route className="size-7" /></div>
        <p className="mt-5 text-xs font-black uppercase tracking-[0.16em] text-[#9f4f39]">Fictional data only</p>
        <h1 className="mt-3 text-4xl font-bold tracking-[-0.05em] text-[#2c3440] sm:text-5xl">Choose Preaching Companion’s visual direction</h1>
        <p className="mx-auto mt-5 max-w-2xl text-base leading-7 text-[#656b72]">Every direction supports the same secure journey: receive an assignment, record the team’s result, save a private contact, and complete the next follow-up. Compare hierarchy and tone—not features.</p>
      </header>

      <section className="mx-auto mt-16 max-w-[1500px]">
        <DirectionHeader letter="A" title="Companion Path" adjectives="Connected · Composed · Encouraging" description="A continuous route makes the handoff from assignment to result to follow-up unmistakable. It is the closest evolution of the current trusted scheduling design." recommended />
        <div className="grid items-start gap-8 xl:grid-cols-[375px_1fr]"><CompanionPathPhone /><CompanionPathDesktop /></div>
        <div className="mt-7 text-center"><Link href="/companion-directions/companion-path" className="inline-flex min-h-12 items-center gap-2 rounded-2xl bg-[#2c3440] px-6 font-bold text-white">Open clickable Companion Path <ArrowRight className="size-4" /></Link></div>
      </section>

      <section className="mx-auto mt-24 max-w-[1500px] border-t border-[#e4ddd3] pt-20">
        <DirectionHeader letter="B" title="Field Notes" adjectives="Grounded · Personal · Attentive" description="A structured ministry journal puts the person and conversation first, while the assignment becomes a useful bookmark in the contact story." />
        <div className="grid items-start gap-8 xl:grid-cols-[375px_1fr]"><FieldNotesPhone /><FieldNotesDesktop /></div>
        <div className="mt-7 text-center"><Link href="/companion-directions/field-notes" className="inline-flex min-h-12 items-center gap-2 rounded-2xl bg-[#b36c4d] px-6 font-bold text-white">Try Field Notes moments <ArrowRight className="size-4" /></Link></div>
      </section>

      <section className="mx-auto mt-24 max-w-[1500px] border-t border-[#e4ddd3] pt-20">
        <DirectionHeader letter="C" title="Ready Board" adjectives="Clear · Efficient · Accountable" description="A readiness system turns every unfinished task into a visible lane. It is fastest for leaders and members who prefer compact status and action queues." />
        <div className="grid items-start gap-8 xl:grid-cols-[375px_1fr]"><ReadyBoardPhone /><ReadyBoardDesktop /></div>
        <div className="mt-7 text-center"><Link href="/companion-directions/ready-board" className="inline-flex min-h-12 items-center gap-2 rounded-2xl bg-[#163246] px-6 font-bold text-white">Try Ready Board moments <ArrowRight className="size-4" /></Link></div>
      </section>

      <footer className="mx-auto mt-24 max-w-3xl rounded-[28px] bg-[#2c3440] p-8 text-center text-white">
        <BookOpen className="mx-auto size-7 text-[#f1b89f]" />
        <h2 className="mt-4 text-2xl font-bold">Selection checkpoint</h2>
        <p className="mt-3 leading-7 text-[#d9dde2]">The final app will use the selected direction across Today, Schedule, Contacts, Places, and Me while preserving all existing privacy and scheduling behavior.</p>
      </footer>
    </main>
  );
}
