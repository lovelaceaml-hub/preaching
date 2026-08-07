"use client";

import { ArrowRight, KeyRound, LoaderCircle, ShieldCheck, ScanFace, UserRoundPlus } from "lucide-react";
import { startAuthentication, startRegistration } from "@simplewebauthn/browser";
import type {
  PublicKeyCredentialCreationOptionsJSON,
  PublicKeyCredentialRequestOptionsJSON,
} from "@simplewebauthn/browser";
import { FormEvent, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import Link from "next/link";
import { partnerFetch } from "@/lib/partner/client-http";
import { safePartnerReturnTo } from "@/lib/partner/navigation";

const inputClass = "mt-2 min-h-12 w-full rounded-xl border border-[#cfc7bd] bg-white px-4 text-base outline-none focus:border-[#9b472f] focus:ring-2 focus:ring-[#9b472f]/20";

type SignInMethod = "link" | "password" | "pin";

const METHOD_TABS: Array<{ id: SignInMethod; label: string }> = [
  { id: "link", label: "Email link" },
  { id: "password", label: "Password" },
  { id: "pin", label: "PIN" },
];

export default function PartnerAccessPage() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const stepUpValue = searchParams.get("stepUp");
  const stepUp = stepUpValue === "1" || stepUpValue === "passkey";
  const passkeyOnly = stepUpValue === "passkey";
  const requestedReturnTo = searchParams.get("returnTo");
  const returnTo = safePartnerReturnTo(requestedReturnTo);
  const [method, setMethod] = useState<SignInMethod>("link");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [notice, setNotice] = useState("");
  const [username, setUsername] = useState("");
  const [pin, setPin] = useState("");
  const [setupName, setSetupName] = useState("");
  const [setupUsername, setSetupUsername] = useState("");
  const [passcode, setPasscode] = useState("");
  const [setupPin, setSetupPin] = useState("");
  const [confirmPin, setConfirmPin] = useState("");
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [passkeyBusy, setPasskeyBusy] = useState(false);
  const [requiresPasskeySetup, setRequiresPasskeySetup] = useState(false);

  function finishSignIn(destination = returnTo) {
    router.replace(destination);
    router.refresh();
  }

  async function signInWithPin(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setSubmitting(true);
    try {
      const result = await partnerFetch<{ needsUsername?: boolean }>("/api/partner/auth/pin/verify", {
        method: "POST",
        body: JSON.stringify({ username, pin }),
      }, {
        fallbackMessage: "We could not verify that sign-in.",
        redirectForStepUp: false,
      });
      finishSignIn(result.needsUsername ? "/partner/me?setupUsername=1" : returnTo);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "We could not verify that sign-in.");
    } finally {
      setSubmitting(false);
    }
  }

  async function signInWithPassword(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setNotice("");
    setSubmitting(true);
    try {
      await partnerFetch("/api/partner/auth/password/verify", {
        method: "POST",
        body: JSON.stringify({ email, password }),
      }, {
        fallbackMessage: "We could not verify that sign-in.",
        redirectForStepUp: false,
      });
      finishSignIn();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "We could not verify that sign-in.");
    } finally {
      setSubmitting(false);
    }
  }

  /**
   * Asks for a sign-in, password-reset, or recovery link. The reply is the same
   * sentence whatever happened on the server, so this screen cannot be used to
   * find out who has an LV Zion account.
   */
  async function requestLink(purpose: "sign_in" | "password_reset" | "account_recovery") {
    setError("");
    setNotice("");
    setSubmitting(true);
    try {
      const result = await partnerFetch<{ message: string }>("/api/partner/auth/email/link", {
        method: "POST",
        body: JSON.stringify({ email, purpose }),
      }, {
        fallbackMessage: "We could not send that link.",
        redirectForStepUp: false,
      });
      setNotice(result.message);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "We could not send that link.");
    } finally {
      setSubmitting(false);
    }
  }

  async function signInWithPasskey() {
    setError("");
    setPasskeyBusy(true);
    try {
      const options = await partnerFetch<PublicKeyCredentialRequestOptionsJSON & { challenge: string }>(
        "/api/partner/auth/passkeys/options",
        { method: "POST" },
        { fallbackMessage: "Face ID/fingerprint sign-in could not start.", redirectForStepUp: false },
      );
      const credential = await startAuthentication({ optionsJSON: options });
      await partnerFetch("/api/partner/auth/passkeys/verify", {
        method: "POST",
        body: JSON.stringify({ challenge: options.challenge, response: credential }),
      }, { fallbackMessage: "We could not verify that sign-in.", redirectForStepUp: false });
      finishSignIn();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Face ID/fingerprint sign-in did not finish.");
    } finally {
      setPasskeyBusy(false);
    }
  }

  async function bootstrap(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setSubmitting(true);
    try {
      await partnerFetch("/api/partner/auth/bootstrap", {
        method: "POST",
        body: JSON.stringify({ displayName: setupName, passcode }),
      }, { fallbackMessage: "The first-time passcode was not accepted.", redirectForStepUp: false });
      await partnerFetch("/api/partner/auth/pin/setup", {
        method: "POST",
        body: JSON.stringify({ username: setupUsername, pin: setupPin, confirmPin }),
      }, { fallbackMessage: "Your PIN could not be saved.", redirectForStepUp: false });
      setRequiresPasskeySetup(true);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "First-time setup could not finish.");
    } finally {
      setSubmitting(false);
    }
  }

  async function finishRequiredPasskeySetup() {
    setError("");
    setPasskeyBusy(true);
    try {
      await partnerFetch("/api/partner/auth/passkeys/enroll", { method: "POST" }, {
        fallbackMessage: "Passkey setup could not start.",
        redirectForStepUp: false,
      });
      const options = await partnerFetch<
        PublicKeyCredentialCreationOptionsJSON & { challenge: string }
      >(
        "/api/partner/auth/passkeys/register/options",
        { method: "POST" },
        { fallbackMessage: "Passkey setup could not start.", redirectForStepUp: false },
      );
      const credential = await startRegistration({ optionsJSON: options });
      await partnerFetch("/api/partner/auth/passkeys/register/verify", {
        method: "POST",
        body: JSON.stringify({ challenge: options.challenge, response: credential }),
      }, { fallbackMessage: "The passkey could not be added.", redirectForStepUp: false });
      finishSignIn("/worship");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Passkey setup did not finish.");
    } finally {
      setPasskeyBusy(false);
    }
  }

  if (requiresPasskeySetup) {
    return (
      <div className="mx-auto max-w-lg py-10 sm:py-20">
        <section className="rounded-[24px] border border-[#ddd6ce] bg-[#fbfbfa] p-7 shadow-[0_16px_50px_rgba(74,62,50,0.08)] sm:p-9">
          <div className="grid size-12 place-items-center rounded-2xl bg-[#eee2db] text-[#97442f]"><ShieldCheck className="size-6" aria-hidden="true" /></div>
          <h1 className="mt-5 text-3xl font-semibold tracking-[-0.02em]">Add the administrator passkey</h1>
          <p className="mt-3 text-sm leading-6 text-[#716b63]">Administrators sign in and approve sensitive changes with Face ID, fingerprint, or the device passkey. Your account is not finished until this is added.</p>
          {error ? <p role="alert" className="mt-5 rounded-xl border border-[#e5b8ae] bg-[#fff1ee] px-4 py-3 text-sm font-medium text-[#862f22]">{error}</p> : null}
          <button type="button" onClick={() => void finishRequiredPasskeySetup()} disabled={passkeyBusy} className="mt-6 flex min-h-12 w-full items-center justify-center gap-2 rounded-xl bg-[#9b472f] px-4 font-semibold text-white disabled:opacity-60">
            {passkeyBusy ? <LoaderCircle className="size-4 animate-spin" aria-hidden="true" /> : <ScanFace className="size-4" aria-hidden="true" />}
            {passkeyBusy ? "Adding passkey…" : "Add passkey and finish"}
          </button>
        </section>
      </div>
    );
  }

  return (
    <div className="mx-auto grid max-w-5xl gap-6 py-4 lg:grid-cols-[1fr_420px] lg:items-start lg:py-12">
      <Link href="/" className="lg:col-span-2 text-sm font-semibold text-[#7f3929] underline underline-offset-4">
        Back to LV Zion
      </Link>
      <section className="rounded-[28px] bg-[#303941] p-7 text-white sm:p-10">
        <span className="inline-flex items-center gap-2 rounded-full bg-white/10 px-3 py-1.5 text-xs font-semibold uppercase tracking-[0.14em] text-[#f0d9ce]"><ShieldCheck className="size-4" aria-hidden="true" />Private member account</span>
        <h1 className="mt-8 max-w-lg text-3xl font-semibold tracking-[-0.03em] sm:text-5xl">One sign-in for Worship Duty and Preaching.</h1>
        <p className="mt-5 max-w-xl text-base leading-7 text-[#dce0e1]">Members can sign in with an emailed link, an email and password, or a personal PIN. Coordinators and administrators sign in with a passkey.</p>
        <div className="mt-10 grid gap-3 text-sm text-[#e7e9e9] sm:grid-cols-3">
          <p className="rounded-2xl border border-white/10 bg-white/5 p-4"><strong className="mb-1 block text-white">Worship Duty</strong>See the published service schedule and your highlighted duties.</p>
          <p className="rounded-2xl border border-white/10 bg-white/5 p-4"><strong className="mb-1 block text-white">Private details</strong>Open assignments and changes only after authentication.</p>
          <p className="rounded-2xl border border-white/10 bg-white/5 p-4"><strong className="mb-1 block text-white">Preaching</strong>Use the same account when that module is released.</p>
        </div>
      </section>

      <section className="rounded-[24px] border border-[#ddd6ce] bg-[#fbfbfa] p-6 shadow-[0_16px_50px_rgba(74,62,50,0.08)] sm:p-8">
        <div className="grid size-12 place-items-center rounded-2xl bg-[#eee2db] text-[#97442f]"><KeyRound className="size-6" aria-hidden="true" /></div>
        <h2 className="mt-5 text-2xl font-semibold tracking-[-0.02em]">{stepUp ? "Confirm it’s you" : "Sign in to LV Zion"}</h2>
        <p className="mt-2 text-sm leading-6 text-[#716b63]">{passkeyOnly ? "This coordinator or administrator action requires Face ID, fingerprint, or your device passkey." : stepUp ? "Enter your username and current PIN, or use Face ID/fingerprint, then you’ll return to the sensitive change." : "One account opens Worship Duty and, when released, Preaching. Pick whichever way is easiest for you."}</p>
        {!passkeyOnly && !stepUp && (
          <div role="tablist" aria-label="How to sign in" className="mt-6 grid grid-cols-3 gap-1 rounded-xl bg-[#efeae4] p-1">
            {METHOD_TABS.map((tab) => (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={method === tab.id}
                onClick={() => { setMethod(tab.id); setError(""); setNotice(""); }}
                className={`min-h-10 rounded-lg px-2 text-sm font-semibold ${method === tab.id ? "bg-white text-[#9b472f] shadow-sm" : "text-[#716b63]"}`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        )}

        {notice && <p role="status" className="mt-5 rounded-xl border border-[#bcd3c5] bg-[#f0f7f3] px-4 py-3 text-sm font-medium text-[#2f5c44]">{notice}</p>}
        {error && !passkeyOnly && <p role="alert" className="mt-5 rounded-xl border border-[#e5b8ae] bg-[#fff1ee] px-4 py-3 text-sm font-medium text-[#862f22]">{error}</p>}

        {!passkeyOnly && !stepUp && method === "link" && (
          <form onSubmit={(event) => { event.preventDefault(); void requestLink("sign_in"); }} className="mt-5 space-y-4">
            <label className="block text-sm font-semibold">Email address<input required type="email" autoComplete="email" value={email} onChange={(event) => setEmail(event.target.value)} className={inputClass} placeholder="you@example.com" /></label>
            <button disabled={submitting || passkeyBusy} aria-busy={submitting} className="flex min-h-12 w-full items-center justify-center gap-2 rounded-xl bg-[#9b472f] px-4 font-semibold text-white hover:bg-[#823923] disabled:opacity-60">{submitting && <LoaderCircle className="size-4 animate-spin" aria-hidden="true" />}{submitting ? "Sending…" : "Email me a sign-in link"}{!submitting && <ArrowRight className="size-4" aria-hidden="true" />}</button>
            <p className="text-xs leading-5 text-[#817a70]">No password to remember. The link works once and expires in 20 minutes.</p>
          </form>
        )}

        {!passkeyOnly && !stepUp && method === "password" && (
          <form onSubmit={signInWithPassword} className="mt-5 space-y-4">
            <label className="block text-sm font-semibold">Email address<input required type="email" autoComplete="email" value={email} onChange={(event) => setEmail(event.target.value)} className={inputClass} placeholder="you@example.com" /></label>
            <label className="block text-sm font-semibold">Password<input required type="password" autoComplete="current-password" value={password} onChange={(event) => setPassword(event.target.value)} className={inputClass} /></label>
            <button disabled={submitting || passkeyBusy} aria-busy={submitting} className="flex min-h-12 w-full items-center justify-center gap-2 rounded-xl bg-[#9b472f] px-4 font-semibold text-white hover:bg-[#823923] disabled:opacity-60">{submitting && <LoaderCircle className="size-4 animate-spin" aria-hidden="true" />}{submitting ? "Signing in…" : "Sign in"}{!submitting && <ArrowRight className="size-4" aria-hidden="true" />}</button>
            <button type="button" onClick={() => void requestLink("password_reset")} disabled={submitting} className="text-sm font-semibold text-[#7f3929] underline underline-offset-4 disabled:opacity-60">Forgot your password?</button>
          </form>
        )}

        {!passkeyOnly && (stepUp || method === "pin") && <form onSubmit={signInWithPin} className="mt-5 space-y-4">
          <label className="block text-sm font-semibold">Username<input required autoComplete="username" value={username} onChange={(event) => setUsername(event.target.value)} className={inputClass} placeholder="Your username" /></label>
          <label className="block text-sm font-semibold">Personal PIN<input required inputMode="numeric" pattern="[0-9]{6}" maxLength={6} autoComplete="current-password" value={pin} onChange={(event) => setPin(event.target.value.replace(/\D/g, "").slice(0, 6))} className={`${inputClass} tracking-[0.35em]`} placeholder="••••••" /></label>
          <button disabled={submitting || passkeyBusy} aria-busy={submitting} className="flex min-h-12 w-full items-center justify-center gap-2 rounded-xl bg-[#9b472f] px-4 font-semibold text-white hover:bg-[#823923] disabled:opacity-60">{submitting && <LoaderCircle className="size-4 animate-spin" aria-hidden="true" />}{submitting ? "Signing in…" : "Sign in"}{!submitting && <ArrowRight className="size-4" aria-hidden="true" />}</button>
        </form>}
        {passkeyOnly && error ? <p role="alert" className="mt-5 rounded-xl border border-[#e5b8ae] bg-[#fff1ee] px-4 py-3 text-sm font-medium text-[#862f22]">{error}</p> : null}
        <button type="button" onClick={() => void signInWithPasskey()} disabled={submitting || passkeyBusy} aria-busy={passkeyBusy} className={`${passkeyOnly ? "mt-6 bg-[#9b472f] text-white" : "mt-3 border border-[#cfc7bd] bg-white text-[#514c46]"} flex min-h-12 w-full items-center justify-center gap-2 rounded-xl px-4 font-semibold hover:border-[#9b472f] disabled:opacity-60`}>{passkeyBusy ? <LoaderCircle className="size-4 animate-spin" aria-hidden="true" /> : <ScanFace className="size-4" aria-hidden="true" />}{passkeyBusy ? "Checking…" : "Use Face ID or fingerprint"}</button>

        {!stepUp && <details className="mt-7 border-t border-[#e2dcd5] pt-6">
          <summary className="cursor-pointer text-sm font-semibold text-[#716b63]">First-time administrator setup</summary>
          <form onSubmit={bootstrap} className="mt-5 space-y-4">
            <label className="block text-sm font-semibold">Your full name<input required autoComplete="name" value={setupName} onChange={(event) => setSetupName(event.target.value)} className={inputClass} /></label>
            <label className="block text-sm font-semibold">Choose username<input required minLength={3} maxLength={30} pattern="[A-Za-z0-9._-]+" autoComplete="username" value={setupUsername} onChange={(event) => setSetupUsername(event.target.value)} className={inputClass} /></label>
            <label className="block text-sm font-semibold">One-time administrator passcode<input required type="password" autoComplete="current-password" value={passcode} onChange={(event) => setPasscode(event.target.value)} className={inputClass} /></label>
            <div className="grid gap-3 sm:grid-cols-2"><label className="block text-sm font-semibold">Choose PIN<input required inputMode="numeric" pattern="[0-9]{6}" maxLength={6} value={setupPin} onChange={(event) => setSetupPin(event.target.value.replace(/\D/g, "").slice(0, 6))} className={inputClass} /></label><label className="block text-sm font-semibold">Confirm PIN<input required inputMode="numeric" pattern="[0-9]{6}" maxLength={6} value={confirmPin} onChange={(event) => setConfirmPin(event.target.value.replace(/\D/g, "").slice(0, 6))} className={inputClass} /></label></div>
            <button disabled={submitting || setupPin.length !== 6 || confirmPin.length !== 6} className="min-h-12 w-full rounded-xl bg-[#303941] px-4 font-semibold text-white disabled:opacity-60">{submitting ? "Setting up…" : "Set up administrator"}</button>
          </form>
        </details>}
        {!stepUp && <details className="mt-7 border-t border-[#e2dcd5] pt-6">
          <summary className="cursor-pointer text-sm font-semibold text-[#716b63]">I can’t sign in</summary>
          <p className="mt-3 text-sm leading-6 text-[#716b63]">If your passkey is gone — new phone, lost device — we can email a recovery link to the address on your account. You will set a new PIN and add a passkey.</p>
          <label className="mt-4 block text-sm font-semibold">Email address<input type="email" autoComplete="email" value={email} onChange={(event) => setEmail(event.target.value)} className={inputClass} placeholder="you@example.com" /></label>
          <button type="button" onClick={() => void requestLink("account_recovery")} disabled={submitting || !email} className="mt-4 flex min-h-12 w-full items-center justify-center gap-2 rounded-xl border border-[#cfc7bd] bg-white px-4 font-semibold text-[#514c46] hover:border-[#9b472f] disabled:opacity-60">{submitting ? "Sending…" : "Email me a recovery link"}</button>
        </details>}
        {!stepUp && (
          <div className="mt-7 border-t border-[#e2dcd5] pt-6">
            <p className="text-sm font-semibold">New to LV Zion?</p>
            <p className="mt-1 text-sm leading-6 text-[#716b63]">If you serve in a department but have never had an account here, ask for one. Your coordinator decides, and your sign-in link comes by email.</p>
            <Link href="/partner/request-access" className="mt-4 flex min-h-12 w-full items-center justify-center gap-2 rounded-xl border border-[#cfc7bd] bg-white px-4 font-semibold text-[#514c46] hover:border-[#9b472f]">
              <UserRoundPlus className="size-4" aria-hidden="true" />
              Request access
            </Link>
          </div>
        )}
        <p className="mt-6 border-t border-[#e2dcd5] pt-5 text-xs leading-5 text-[#817a70]">Already asked and waiting? Your coordinator sees the request once you have opened the confirmation email.</p>
      </section>
    </div>
  );
}
