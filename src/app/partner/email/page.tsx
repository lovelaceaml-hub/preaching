"use client";

import {
  CheckCircle2,
  LoaderCircle,
  Mail,
  ShieldCheck,
} from "lucide-react";
import { FormEvent, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { partnerFetch } from "@/lib/partner/client-http";

type LinkPurpose =
  | "sign_in"
  | "password_reset"
  | "account_recovery"
  | "email_verification";

type Inspected = {
  purpose: LinkPurpose;
  displayName: string;
  requiresPassword: boolean;
};

const inputClass =
  "mt-2 min-h-12 w-full rounded-xl border border-[#cfc7bd] bg-white px-4 text-base outline-none focus:border-[#9b472f] focus:ring-2 focus:ring-[#9b472f]/20";
const primaryButtonClass =
  "mt-6 flex min-h-12 w-full items-center justify-center gap-2 rounded-xl bg-[#9b472f] px-4 font-semibold text-white disabled:opacity-60";

const HEADINGS: Record<LinkPurpose, { title: string; body: string; action: string }> = {
  sign_in: {
    title: "Sign in to LV Zion",
    body: "This link came to your email address. Opening it signs you in on this device.",
    action: "Sign in",
  },
  password_reset: {
    title: "Choose a new password",
    body: "Saving a new password signs out every other device that is using this account.",
    action: "Save new password",
  },
  account_recovery: {
    title: "Recover your account",
    body: "You will set a new PIN, then add Face ID, fingerprint, or a device passkey. Everything signed in elsewhere is signed out.",
    action: "Continue secure recovery",
  },
  email_verification: {
    title: "Confirm your email address",
    body: "Confirming lets you sign in with an emailed link or with a password.",
    action: "Confirm this address",
  },
};

/**
 * The single landing page for every link LV Zion emails.
 *
 * Nothing happens on load. The token is read first — which does not spend it —
 * so a mail scanner that follows the link cannot burn a member's sign-in, and
 * so the member sees what they are agreeing to before it happens.
 */
export default function EmailLinkPage() {
  const router = useRouter();
  // The token arrives in the URL fragment, so it never leaves this browser.
  // Held in a ref rather than state: it is read once and never re-rendered on.
  const token = useRef("");
  const [link, setLink] = useState<Inspected | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [confirmedEmail, setConfirmedEmail] = useState<string | null>(null);
  const [recoveryReady, setRecoveryReady] = useState(false);
  const [pin, setPin] = useState("");
  const [confirmPin, setConfirmPin] = useState("");

  useEffect(() => {
    // An empty or malformed fragment is not special-cased here — the server
    // answers it with the same generic message as an expired link, which keeps
    // this screen from becoming a way to tell the two apart.
    token.current = decodeURIComponent(window.location.hash.replace(/^#/, ""));
    partnerFetch<Inspected>(
      "/api/partner/auth/email/inspect",
      { method: "POST", body: JSON.stringify({ token: token.current }) },
      { fallbackMessage: "This link is no longer usable.", redirectForStepUp: false },
    )
      .then(setLink)
      .catch((reason) =>
        setError(
          reason instanceof Error ? reason.message : "This link is no longer usable.",
        ),
      )
      .finally(() => setLoading(false));
  }, []);

  async function consume(event?: FormEvent<HTMLFormElement>) {
    event?.preventDefault();
    setBusy(true);
    setError("");
    try {
      const result = await partnerFetch<{
        purpose: LinkPurpose;
        emailMasked: string | null;
      }>(
        "/api/partner/auth/email/consume",
        {
          method: "POST",
          body: JSON.stringify(
            link?.requiresPassword
              ? { token: token.current, password, confirmPassword }
              : { token: token.current },
          ),
        },
        { fallbackMessage: "This link is no longer usable.", redirectForStepUp: false },
      );
      if (result.purpose === "account_recovery") {
        setRecoveryReady(true);
        return;
      }
      if (result.purpose === "email_verification") {
        setConfirmedEmail(result.emailMasked ?? "your address");
        return;
      }
      router.replace("/worship");
      router.refresh();
    } catch (reason) {
      setError(
        reason instanceof Error ? reason.message : "This link is no longer usable.",
      );
    } finally {
      setBusy(false);
    }
  }

  async function finishRecovery(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      await partnerFetch(
        "/api/partner/auth/pin/setup",
        { method: "POST", body: JSON.stringify({ pin, confirmPin }) },
        { fallbackMessage: "Your new PIN could not be saved.", redirectForStepUp: false },
      );
      router.replace("/partner/me");
      router.refresh();
    } catch (reason) {
      setError(
        reason instanceof Error ? reason.message : "Recovery did not finish.",
      );
    } finally {
      setBusy(false);
    }
  }

  const heading = link ? HEADINGS[link.purpose] : null;

  return (
    <div className="mx-auto max-w-lg py-10 sm:py-20">
      <section className="rounded-[28px] border border-[#ddd6ce] bg-[#fbfbfa] p-7 shadow-[0_16px_50px_rgba(74,62,50,0.08)] sm:p-9">
        <div className="grid size-12 place-items-center rounded-2xl bg-[#eee2db] text-[#97442f]">
          {confirmedEmail ? (
            <CheckCircle2 className="size-6" aria-hidden="true" />
          ) : (
            <Mail className="size-6" aria-hidden="true" />
          )}
        </div>

        {loading ? (
          <p className="mt-6 flex items-center gap-2 text-sm text-[#716b63]">
            <LoaderCircle className="size-4 animate-spin" aria-hidden="true" />
            Checking your link…
          </p>
        ) : null}

        {error ? (
          <>
            <h1 className="mt-5 text-3xl font-semibold tracking-[-0.02em]">
              That link did not work
            </h1>
            <p
              role="alert"
              className="mt-5 rounded-xl border border-[#e5b8ae] bg-[#fff1ee] px-4 py-3 text-sm font-medium text-[#862f22]"
            >
              {error}
            </p>
            <Link
              href="/partner/access"
              className="mt-6 flex min-h-12 w-full items-center justify-center rounded-xl border border-[#cfc7bd] bg-white px-4 font-semibold text-[#514c46]"
            >
              Back to sign in
            </Link>
          </>
        ) : null}

        {confirmedEmail ? (
          <>
            <h1 className="mt-5 text-3xl font-semibold tracking-[-0.02em]">
              Address confirmed
            </h1>
            <p className="mt-3 text-sm leading-6 text-[#716b63]">
              {confirmedEmail} is now on your account. You can sign in with an
              emailed link, and you can set a password from your profile.
            </p>
            <Link href="/partner/me" className={primaryButtonClass}>
              Go to your profile
            </Link>
          </>
        ) : null}

        {link && !error && !confirmedEmail && !recoveryReady && heading ? (
          <>
            <p className="mt-5 text-sm font-semibold text-[#9b472f]">
              {link.displayName}
            </p>
            <h1 className="mt-1 text-3xl font-semibold tracking-[-0.02em]">
              {heading.title}
            </h1>
            <p className="mt-3 text-sm leading-6 text-[#716b63]">{heading.body}</p>
            {link.requiresPassword ? (
              <form onSubmit={consume} className="mt-6 space-y-4">
                <label className="block text-sm font-semibold">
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
                <label className="block text-sm font-semibold">
                  Confirm new password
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
                <p className="text-xs leading-5 text-[#817a70]">
                  At least 10 characters. A short phrase you will remember beats a
                  scramble you will not.
                </p>
                <button disabled={busy} className={primaryButtonClass}>
                  {busy ? (
                    <LoaderCircle className="size-4 animate-spin" aria-hidden="true" />
                  ) : (
                    <ShieldCheck className="size-4" aria-hidden="true" />
                  )}
                  {busy ? "Saving…" : heading.action}
                </button>
              </form>
            ) : (
              <button
                type="button"
                disabled={busy}
                onClick={() => void consume()}
                className={primaryButtonClass}
              >
                {busy ? (
                  <LoaderCircle className="size-4 animate-spin" aria-hidden="true" />
                ) : (
                  <ShieldCheck className="size-4" aria-hidden="true" />
                )}
                {busy ? "Working…" : heading.action}
              </button>
            )}
          </>
        ) : null}

        {recoveryReady ? (
          <>
            <h1 className="mt-5 text-3xl font-semibold tracking-[-0.02em]">
              Set a new PIN
            </h1>
            <p className="mt-3 text-sm leading-6 text-[#716b63]">
              Then add Face ID, fingerprint, or a device passkey from your profile.
              Administrators and coordinators need one before they can approve
              sensitive changes.
            </p>
            <form onSubmit={finishRecovery} className="mt-6 space-y-4">
              <label className="block text-sm font-semibold">
                New six-digit PIN
                <input
                  required
                  inputMode="numeric"
                  pattern="[0-9]{6}"
                  maxLength={6}
                  value={pin}
                  onChange={(event) =>
                    setPin(event.target.value.replace(/\D/g, "").slice(0, 6))
                  }
                  className={`${inputClass} tracking-[0.35em]`}
                />
              </label>
              <label className="block text-sm font-semibold">
                Confirm new PIN
                <input
                  required
                  inputMode="numeric"
                  pattern="[0-9]{6}"
                  maxLength={6}
                  value={confirmPin}
                  onChange={(event) =>
                    setConfirmPin(event.target.value.replace(/\D/g, "").slice(0, 6))
                  }
                  className={`${inputClass} tracking-[0.35em]`}
                />
              </label>
              {error ? (
                <p
                  role="alert"
                  className="rounded-xl border border-[#e5b8ae] bg-[#fff1ee] px-4 py-3 text-sm font-medium text-[#862f22]"
                >
                  {error}
                </p>
              ) : null}
              <button
                disabled={busy || pin.length !== 6 || confirmPin.length !== 6}
                className={primaryButtonClass}
              >
                {busy ? "Saving new PIN…" : "Save new PIN"}
              </button>
            </form>
          </>
        ) : null}
      </section>
    </div>
  );
}
