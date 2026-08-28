"use client";

import { useState } from "react";

type TestPanel = "roster" | "access" | "settings" | "admin";

export function WorshipTestManagePanel({
  panel,
  onClose,
}: {
  panel: TestPanel;
  onClose: () => void;
}) {
  const storageKey = `lv-zion-worship-test:manage:${panel}`;
  const [message, setMessage] = useState(() =>
    typeof window === "undefined"
      ? ""
      : window.localStorage.getItem(storageKey) ?? "",
  );
  const localAction = (next: string) => {
    setMessage(next);
    window.localStorage.setItem(storageKey, next);
  };
  const title = {
    roster: "People",
    access: "Requests and invitations",
    settings: "Department settings",
    admin: "System tools",
  }[panel];

  return (
    <section className="mx-auto max-w-5xl rounded-3xl border border-[#d8cdbc] bg-[#fffaf1] p-5 text-[#202b36] shadow-sm sm:p-7" aria-labelledby="test-manage-title">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="text-xs font-bold uppercase tracking-[0.18em] text-[#8a6430]">Browser-local preview</p>
          <h2 id="test-manage-title" className="mt-1 text-2xl font-semibold text-[#6f2638]">{title}</h2>
          <p className="mt-2 max-w-2xl text-sm leading-6">Sample records demonstrate this authorized workspace. Every action below changes only this browser.</p>
        </div>
        <button type="button" onClick={onClose} className="min-h-11 rounded-xl border border-[#b9aa98] bg-white px-4 font-semibold">Close</button>
      </div>

      {panel === "roster" ? (
        <div className="mt-6 grid gap-4 md:grid-cols-2">
          <article className="rounded-2xl border border-[#ded3c4] bg-white p-4"><h3 className="font-semibold">Sample Member A</h3><p className="mt-1 text-sm">Linked account · Presider and Opening prayer</p><button type="button" onClick={() => localAction("Sample Member A opened for local editing.")} className="mt-4 min-h-11 rounded-xl bg-[#243746] px-4 font-semibold text-white">Edit member</button></article>
          <article className="rounded-2xl border border-[#ded3c4] bg-white p-4"><h3 className="font-semibold">Protected scheduling detail</h3><p className="mt-1 text-sm">The detail remains hidden until deliberately revealed.</p><button type="button" onClick={() => localAction("Private-detail reveal recorded locally; no private production note was loaded.")} className="mt-4 min-h-11 rounded-xl border border-[#6f2638] px-4 font-semibold text-[#6f2638]">Reveal sample detail</button></article>
          <button type="button" onClick={() => localAction("Sample Member B added to this browser-local roster.")} className="min-h-11 rounded-xl border border-[#6f2638] bg-white px-4 font-semibold text-[#6f2638]">Add sample member</button>
          <button type="button" onClick={() => localAction("CSV preview opened locally with two valid sample rows.")} className="min-h-11 rounded-xl border border-[#6f2638] bg-white px-4 font-semibold text-[#6f2638]">Preview roster CSV</button>
        </div>
      ) : null}

      {panel === "access" ? (
        <div className="mt-6 space-y-4">
          <article className="rounded-2xl border border-[#ded3c4] bg-white p-4"><p className="text-xs font-bold uppercase tracking-wide text-[#8a6430]">Claim expires in 24 hours</p><h3 className="mt-1 font-semibold">Unavailable · Sample Member A</h3><p className="mt-2 text-sm">Original duty remains active until a verified replacement is republished.</p><div className="mt-4 flex flex-wrap gap-2"><button type="button" onClick={() => localAction("Request claimed locally.")} className="min-h-11 rounded-xl bg-[#243746] px-4 font-semibold text-white">Claim request</button><button type="button" onClick={() => localAction("Replacement marked prepared locally; resolution still awaits verified republishing.")} className="min-h-11 rounded-xl border border-[#6f2638] px-4 font-semibold text-[#6f2638]">Prepare replacement</button></div></article>
          <button type="button" onClick={() => localAction("Invitation link created only for this preview state.")} className="min-h-11 rounded-xl border border-[#6f2638] bg-white px-4 font-semibold text-[#6f2638]">Create sample invitation</button>
        </div>
      ) : null}

      {panel === "settings" ? (
        <form className="mt-6 grid gap-4" onSubmit={(event) => { event.preventDefault(); localAction("Department guidance and resource saved in this browser."); }}>
          <label className="grid gap-2 font-semibold">Role guidance<textarea defaultValue="Arrive 15 minutes before the service." className="min-h-24 rounded-xl border border-[#b9aa98] bg-white p-3 font-normal" /></label>
          <label className="grid gap-2 font-semibold">Resource link<input defaultValue="https://example.org/sample-resource" className="min-h-11 rounded-xl border border-[#b9aa98] bg-white px-3 font-normal" /></label>
          <button type="submit" className="min-h-11 rounded-xl bg-[#243746] px-4 font-semibold text-white">Save sample settings</button>
        </form>
      ) : null}

      {panel === "admin" ? (
        <div className="mt-6 grid gap-4 md:grid-cols-2">
          <article className="rounded-2xl border border-[#ded3c4] bg-white p-4"><h3 className="font-semibold">Guarded roster merge</h3><p className="mt-2 text-sm">Preview assignments, account links, history, and Sheet cells before choosing the survivor.</p><button type="button" onClick={() => localAction("Merge preview prepared locally for Sample Member A and Sample Member B.")} className="mt-4 min-h-11 rounded-xl bg-[#243746] px-4 font-semibold text-white">Preview sample merge</button></article>
          <article className="rounded-2xl border border-[#ded3c4] bg-white p-4"><h3 className="font-semibold">Mac backup receipt status</h3><p className="mt-2 text-sm">The Mac job owns backup creation. Test mode can show a local sample status, but it cannot create or receive a production receipt.</p><button type="button" onClick={() => localAction("Sample receipt status refreshed locally: verified and available for Entry repair.")} className="mt-4 min-h-11 rounded-xl bg-[#243746] px-4 font-semibold text-white">Refresh sample status</button></article>
          <article className="rounded-2xl border border-[#ded3c4] bg-white p-4"><h3 className="font-semibold">Sheet and service structure</h3><p className="mt-2 text-sm">Preview department, duty-role, canonical import, and service-generation operations.</p><button type="button" onClick={() => localAction("Canonical Sheet preview opened locally at sample revision 42.")} className="mt-4 min-h-11 rounded-xl border border-[#6f2638] px-4 font-semibold text-[#6f2638]">Preview sample Sheet</button></article>
          <article className="rounded-2xl border border-[#ded3c4] bg-white p-4"><h3 className="font-semibold">Aggregate usage</h3><p className="mt-2 text-sm">Daily opens 14 · users 9 · confirmations 6 · calendars 2 · requests 1. No member drill-down.</p></article>
        </div>
      ) : null}

      {message ? <p role="status" className="mt-5 rounded-xl border border-[#b99656] bg-[#fff4d8] p-3 font-medium text-[#624817]">{message}</p> : null}
    </section>
  );
}
