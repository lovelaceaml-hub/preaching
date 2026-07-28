"use client";

import { ArrowRight, KeyRound, ShieldCheck } from "lucide-react";
import { startAuthentication, startRegistration } from "@simplewebauthn/browser";
import { FormEvent, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";

export default function PartnerAccessPage() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const stepUp = searchParams.get("stepUp") === "1";
  const requestedReturnTo = searchParams.get("returnTo");
  const returnTo = requestedReturnTo?.startsWith("/partner") ? requestedReturnTo : "/partner";
  const [displayName, setDisplayName] = useState("");
  const [passcode, setPasscode] = useState("");
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [signingIn, setSigningIn] = useState(false);

  async function registerPasskey() {
    const optionsResponse = await fetch("/api/partner/auth/passkeys/register/options", {
      method: "POST",
    });
    const options = await optionsResponse.json().catch(() => null);
    if (!optionsResponse.ok) {
      throw new Error(options?.error?.message ?? "Secure sign-in setup could not start.");
    }
    const passkeyResponse = await startRegistration({ optionsJSON: options });
    const verifyResponse = await fetch("/api/partner/auth/passkeys/register/verify", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ challenge: options.challenge, response: passkeyResponse }),
    });
    const verified = await verifyResponse.json().catch(() => null);
    if (!verifyResponse.ok) {
      throw new Error(verified?.error?.message ?? "Your passkey could not be verified.");
    }
  }

  async function signIn() {
    setError("");
    setSigningIn(true);
    try {
      const optionsResponse = await fetch("/api/partner/auth/passkeys/options", {
        method: "POST",
      });
      const options = await optionsResponse.json().catch(() => null);
      if (!optionsResponse.ok) {
        throw new Error(options?.error?.message ?? "Passkey sign-in could not start.");
      }
      const passkeyResponse = await startAuthentication({ optionsJSON: options });
      const verifyResponse = await fetch("/api/partner/auth/passkeys/verify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ challenge: options.challenge, response: passkeyResponse }),
      });
      const verified = await verifyResponse.json().catch(() => null);
      if (!verifyResponse.ok) {
        throw new Error(verified?.error?.message ?? "We could not verify that passkey.");
      }
      router.replace(returnTo);
      router.refresh();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Passkey sign-in did not finish.");
    } finally {
      setSigningIn(false);
    }
  }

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
      await registerPasskey();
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
        <h2 className="mt-5 text-2xl font-semibold tracking-[-0.02em]">{stepUp ? "Confirm it’s you" : "App admin access"}</h2>
        <p className="mt-2 text-sm leading-6 text-[#716b63]">{stepUp ? "This sensitive change requires a fresh passkey check. Sign in again, then you’ll return to what you were doing." : "Return with Face ID, your fingerprint, or device unlock. The administrator passcode is only for first-time setup."}</p>

        <button type="button" onClick={signIn} disabled={signingIn || submitting} className="mt-6 flex min-h-12 w-full items-center justify-center gap-2 rounded-xl bg-[#9b472f] px-4 font-semibold text-white transition-colors hover:bg-[#823923] disabled:cursor-wait disabled:opacity-60">
          <KeyRound className="size-4" aria-hidden="true" />
          {signingIn ? "Checking passkey…" : "Sign in with a passkey"}
        </button>

        <form onSubmit={submit} className="mt-7 space-y-5 border-t border-[#e2dcd5] pt-6">
          <p className="text-xs font-semibold uppercase tracking-[0.12em] text-[#817a70]">First-time administrator setup</p>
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
            {submitting ? "Setting up passkey…" : "Set up administrator"}
            {!submitting && <ArrowRight className="size-4" aria-hidden="true" />}
          </button>
        </form>

        <p className="mt-6 border-t border-[#e2dcd5] pt-5 text-xs leading-5 text-[#817a70]">Need an account? Ask your group or unit leader for an invitation. The invitation places you in the right group automatically.</p>
      </section>
    </div>
  );
}
