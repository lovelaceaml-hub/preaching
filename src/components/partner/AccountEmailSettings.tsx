"use client";

import { AtSign, KeyRound, LoaderCircle, Trash2 } from "lucide-react";
import { FormEvent, useEffect, useState } from "react";
import { partnerFetch } from "@/lib/partner/client-http";

type AccountEmailStatus = {
  emailMasked: string | null;
  emailVerified: boolean;
  hasPassword: boolean;
  emailAuthAvailable: boolean;
};

const inputClass =
  "mt-2 min-h-12 w-full rounded-xl border border-[#cfc7bd] bg-white px-4 text-base outline-none focus:border-[#9b472f] focus:ring-2 focus:ring-[#9b472f]/20";

/**
 * The member's own email address and password.
 *
 * The address is what magic-link and password sign-in resolve an account from,
 * so it is shown back masked and can only change through a link sent to the new
 * address — this screen never asserts an address, it only asks for one.
 */
export function AccountEmailSettings() {
  const [status, setStatus] = useState<AccountEmailStatus | null>(null);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  /** Set from the reply to a change request, never read back from the server —
   *  see accountEmailStatus() for why. */
  const [pendingEmailMasked, setPendingEmailMasked] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  useEffect(() => {
    partnerFetch<AccountEmailStatus>("/api/partner/auth/email", {}, {
      fallbackMessage: "Your email settings could not be loaded.",
    })
      .then(setStatus)
      .catch(() => setStatus(null));
  }, []);

  async function requestEmailChange(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const result = await partnerFetch<{ emailMasked: string }>(
        "/api/partner/auth/email",
        { method: "POST", body: JSON.stringify({ email }) },
        { fallbackMessage: "The confirmation email could not be sent." },
      );
      setPendingEmailMasked(result.emailMasked);
      setEmail("");
      setMessage(
        `Check ${result.emailMasked} and open the link to confirm the address.`,
      );
    } catch (reason) {
      setError(
        reason instanceof Error
          ? reason.message
          : "The confirmation email could not be sent.",
      );
    } finally {
      setBusy(false);
    }
  }

  async function savePassword(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError("");
    setMessage("");
    try {
      await partnerFetch(
        "/api/partner/auth/password",
        { method: "POST", body: JSON.stringify({ password, confirmPassword }) },
        { fallbackMessage: "Your password could not be saved." },
      );
      setStatus((current) => (current ? { ...current, hasPassword: true } : current));
      setPassword("");
      setConfirmPassword("");
      setMessage("Your password is saved. Other devices were signed out.");
    } catch (reason) {
      setError(
        reason instanceof Error ? reason.message : "Your password could not be saved.",
      );
    } finally {
      setBusy(false);
    }
  }

  async function removeEmail() {
    setBusy(true);
    setError("");
    setMessage("");
    try {
      await partnerFetch("/api/partner/auth/email", { method: "DELETE" }, {
        fallbackMessage: "Your email address could not be removed.",
      });
      setStatus((current) =>
        current
          ? { ...current, emailMasked: null, emailVerified: false, hasPassword: false }
          : current,
      );
      setPendingEmailMasked(null);
      setMessage("Your email address and password were removed.");
    } catch (reason) {
      setError(
        reason instanceof Error
          ? reason.message
          : "Your email address could not be removed.",
      );
    } finally {
      setBusy(false);
    }
  }

  if (!status) return null;

  return (
    <section className="rounded-[24px] border border-[#ddd6ce] bg-[#fbfbfa] p-6 sm:p-8">
      <h2 className="flex items-center gap-2 text-xl font-semibold">
        <AtSign className="size-5 text-[#97442f]" aria-hidden="true" />
        Email and password
      </h2>
      <p className="mt-2 text-sm leading-6 text-[#716b63]">
        {status.emailVerified
          ? `Signed-in links and password sign-in use ${status.emailMasked}. It is also how you get back in if you lose your phone.`
          : "Add an email address to sign in with a one-tap link instead of a PIN — and so you can recover the account yourself."}
      </p>

      {error ? (
        <p
          role="alert"
          className="mt-5 rounded-xl border border-[#e5b8ae] bg-[#fff1ee] px-4 py-3 text-sm font-medium text-[#862f22]"
        >
          {error}
        </p>
      ) : null}
      {message ? (
        <p
          role="status"
          className="mt-5 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-900"
        >
          {message}
        </p>
      ) : null}

      {!status.emailAuthAvailable ? (
        <p className="mt-5 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          Email sending is not switched on for this site yet, so confirmation
          links cannot go out. Ask the church administrator.
        </p>
      ) : null}

      {pendingEmailMasked ? (
        <p className="mt-5 rounded-xl border border-[#ddd6ce] bg-white px-4 py-3 text-sm text-[#716b63]">
          Waiting on {pendingEmailMasked}. Open the link in that inbox to finish.
          Asking again sends a fresh link and cancels the old one.
        </p>
      ) : null}

      <form onSubmit={requestEmailChange} className="mt-6 rounded-2xl border border-[#ddd6ce] bg-white p-4">
        <p className="text-sm font-semibold">
          {status.emailVerified ? "Change email address" : "Add email address"}
        </p>
        <label className="mt-1 block text-xs leading-5 text-[#716b63]">
          We send a link there. Nothing changes until you open it.
          <input
            required
            type="email"
            autoComplete="email"
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            className={inputClass}
            placeholder="you@example.com"
          />
        </label>
        <button
          disabled={busy || !email}
          className="mt-4 flex min-h-12 w-full items-center justify-center gap-2 rounded-xl bg-[#9b472f] px-4 font-semibold text-white disabled:opacity-60"
        >
          {busy ? <LoaderCircle className="size-4 animate-spin" aria-hidden="true" /> : null}
          {busy ? "Sending…" : "Send confirmation link"}
        </button>
      </form>

      {status.emailVerified ? (
        <form onSubmit={savePassword} className="mt-4 rounded-2xl border border-[#ddd6ce] bg-white p-4">
          <p className="flex items-center gap-2 text-sm font-semibold">
            <KeyRound className="size-4 text-[#9b472f]" aria-hidden="true" />
            {status.hasPassword ? "Change password" : "Create a password"}
          </p>
          <p className="mt-1 text-xs leading-5 text-[#716b63]">
            At least 10 characters. A short phrase you will remember beats a
            scramble you will not. Optional — the emailed link works without one.
          </p>
          <div className="mt-4 grid gap-3 sm:grid-cols-2">
            <label className="text-sm font-semibold">
              New password
              <input
                required
                type="password"
                minLength={10}
                autoComplete="new-password"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                className={inputClass}
              />
            </label>
            <label className="text-sm font-semibold">
              Confirm password
              <input
                required
                type="password"
                minLength={10}
                autoComplete="new-password"
                value={confirmPassword}
                onChange={(event) => setConfirmPassword(event.target.value)}
                className={inputClass}
              />
            </label>
          </div>
          <button
            disabled={busy || password.length < 10 || confirmPassword.length < 10}
            className="mt-4 min-h-12 w-full rounded-xl bg-[#9b472f] px-4 font-semibold text-white disabled:opacity-60"
          >
            {busy ? "Saving…" : "Save password"}
          </button>
        </form>
      ) : null}

      {status.emailVerified ? (
        <button
          type="button"
          onClick={() => void removeEmail()}
          disabled={busy}
          className="mt-4 flex min-h-12 w-full items-center justify-center gap-2 rounded-xl border border-[#cfc7bd] bg-white px-4 font-semibold text-[#514c46] disabled:opacity-60"
        >
          <Trash2 className="size-4" aria-hidden="true" />
          Remove email and password
        </button>
      ) : null}
    </section>
  );
}
