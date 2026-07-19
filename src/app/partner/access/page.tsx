"use client";

import { ArrowRight, KeyRound, ShieldCheck } from "lucide-react";
import { FormEvent, useState } from "react";
import { useRouter } from "next/navigation";

export default function PartnerAccessPage() {
  const router = useRouter();
  const [displayName, setDisplayName] = useState("");
  const [passcode, setPasscode] = useState("");
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setSubmitting(true);
    try {
      const response = await fetch("/api/partner/auth/bootstrap", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ displayName, passcode }),
      });
      const data = await response.json().catch(() => null);
      if (!response.ok) throw new Error(data?.error?.message ?? "The passcode could not be verified.");
      router.replace("/partner/manage");
      router.refresh();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Something went wrong. Try again.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="mx-auto grid max-w-5xl gap-6 py-4 lg:grid-cols-[1fr_420px] lg:items-start lg:py-12">
      <section className="rounded-[28px] bg-[#303941] p-7 text-white sm:p-10">
        <span className="inline-flex items-center gap-2 rounded-full bg-white/10 px-3 py-1.5 text-xs font-semibold uppercase tracking-[0.14em] text-[#f0d9ce]">
          <ShieldCheck className="size-4" aria-hidden="true" /> Private by age group
        </span>
        <h1 className="mt-8 max-w-lg text-3xl font-semibold tracking-[-0.03em] sm:text-5xl">Plan the week together. Know exactly what happens today.</h1>
        <p className="mt-5 max-w-xl text-base leading-7 text-[#dce0e1]">Members join through an invitation from their leader, so their age group, group, unit, and role are assigned correctly from the beginning.</p>
        <div className="mt-10 grid gap-3 text-sm text-[#e7e9e9] sm:grid-cols-3">
          <p className="rounded-2xl border border-white/10 bg-white/5 p-4"><strong className="mb-1 block text-white">Saturday</strong>Pair people, choose times, and set locations.</p>
          <p className="rounded-2xl border border-white/10 bg-white/5 p-4"><strong className="mb-1 block text-white">During the week</strong>Confirm the pair is still available and going.</p>
          <p className="rounded-2xl border border-white/10 bg-white/5 p-4"><strong className="mb-1 block text-white">Every day</strong>See the schedule across your own age group.</p>
        </div>
      </section>

      <section className="rounded-[24px] border border-[#ddd6ce] bg-[#fbfbfa] p-6 shadow-[0_16px_50px_rgba(74,62,50,0.08)] sm:p-8">
        <div className="grid size-12 place-items-center rounded-2xl bg-[#eee2db] text-[#97442f]"><KeyRound className="size-6" aria-hidden="true" /></div>
        <h2 className="mt-5 text-2xl font-semibold tracking-[-0.02em]">App admin access</h2>
        <p className="mt-2 text-sm leading-6 text-[#716b63]">Use the administrator passcode to set up or return to the organization workspace. Members and leaders enter through their personal invitation link.</p>

        <form onSubmit={submit} className="mt-7 space-y-5">
          <label className="block text-sm font-semibold">
            Your name
            <input required autoComplete="name" value={displayName} onChange={(event) => setDisplayName(event.target.value)} className="mt-2 min-h-12 w-full rounded-xl border border-[#cfc7bd] bg-white px-4 text-base outline-none focus:border-[#9b472f] focus:ring-2 focus:ring-[#9b472f]/20" placeholder="First and last name" />
          </label>
          <label className="block text-sm font-semibold">
            Administrator passcode
            <input required type="password" autoComplete="current-password" value={passcode} onChange={(event) => setPasscode(event.target.value)} className="mt-2 min-h-12 w-full rounded-xl border border-[#cfc7bd] bg-white px-4 text-base outline-none focus:border-[#9b472f] focus:ring-2 focus:ring-[#9b472f]/20" />
          </label>
          {error && <p role="alert" className="rounded-xl border border-[#e5b8ae] bg-[#fff1ee] px-4 py-3 text-sm font-medium text-[#862f22]">{error}</p>}
          <button disabled={submitting} className="flex min-h-12 w-full items-center justify-center gap-2 rounded-xl bg-[#9b472f] px-4 font-semibold text-white transition-colors hover:bg-[#823923] disabled:cursor-wait disabled:opacity-60">
            {submitting ? "Checking access…" : "Open organization"}
            {!submitting && <ArrowRight className="size-4" aria-hidden="true" />}
          </button>
        </form>

        <p className="mt-6 border-t border-[#e2dcd5] pt-5 text-xs leading-5 text-[#817a70]">Need an account? Ask your group or unit leader for an invitation. The invitation places you in the right group automatically.</p>
      </section>
    </div>
  );
}
