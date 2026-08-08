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
import { authFetch, AuthRequestError } from "@/components/auth/auth-fetch";

type LinkPurpose = "password_reset" | "email_verification";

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
  password_reset: {
    title: "Choose a new password",
    body: "Saving a new password signs out every other device that is using this account.",
    action: "Save new password",
  },
  email_verification: {
    title: "Confirm your email address",
    body: "Confirming lets you sign in with this address as well as your username, and makes “Forgot password” work.",
    action: "Confirm this address",
  },
};

/**
 * The single landing page for every link LV Zion emails: password resets and
 * address confirmations.
 *
 * Nothing happens on load. The token is read first — which does not spend it —
 * so a mail scanner that follows the link cannot burn a member's reset, and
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
  const [signedIn, setSignedIn] = useState(false);

  useEffect(() => {
    // An empty or malformed fragment is not special-cased here — the server
    // answers it with the same generic message as an expired link, which keeps
    // this screen from becoming a way to tell the two apart.
    token.current = decodeURIComponent(window.location.hash.replace(/^#/, ""));
    authFetch<Inspected>(
      "/api/partner/auth/email/inspect",
      { token: token.current },
      "This link is no longer usable.",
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
      const result = await authFetch<{
        purpose: LinkPurpose;
        emailMasked: string | null;
      }>(
        "/api/partner/auth/email/consume",
        link?.requiresPassword
          ? { token: token.current, password, confirmPassword }
          : { token: token.current },
        "This link is no longer usable.",
      );
      if (result.purpose === "email_verification") {
        setConfirmedEmail(result.emailMasked ?? "your address");
        return;
      }
      // A finished reset comes with a fresh session: land on home, signed in.
      setSignedIn(true);
      router.replace("/");
      router.refresh();
    } catch (reason) {
      setError(
        reason instanceof AuthRequestError
          ? reason.message
          : "This link is no longer usable.",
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
              href="/signin"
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
            <p role="status" className="mt-3 text-sm leading-6 text-[#716b63]">
              {confirmedEmail} is now on your account. You can sign in with it,
              and “Forgot password” can reach you there.
            </p>
            <Link href="/" className={primaryButtonClass}>
              Continue to LV Zion
            </Link>
          </>
        ) : null}

        {link && !error && !confirmedEmail && heading ? (
          <>
            <p className="mt-5 text-sm font-semibold text-[#9b472f]">
              {link.displayName}
            </p>
            <h1 className="mt-1 text-3xl font-semibold tracking-[-0.02em]">
              {heading.title}
            </h1>
            <p className="mt-3 text-sm leading-6 text-[#716b63]">{heading.body}</p>
            {signedIn ? (
              <p
                role="status"
                aria-live="polite"
                className="mt-5 rounded-xl border border-[#bcd6c8] bg-[#eef6f1] px-4 py-3 text-sm font-semibold text-[#2c5d47]"
              >
                Signed in — opening…
              </p>
            ) : null}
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
      </section>
    </div>
  );
}
