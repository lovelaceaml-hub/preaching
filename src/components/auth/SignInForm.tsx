"use client";

import { ArrowRight, LoaderCircle, LockKeyhole, Mail } from "lucide-react";
import { FormEvent, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import Link from "next/link";
import { authFetch, AuthRequestError } from "./auth-fetch";
import { safePartnerReturnTo } from "@/lib/partner/navigation";

const inputClass =
  "mt-2 min-h-12 w-full rounded-xl border border-[#cfc7bd] bg-white px-4 text-base outline-none focus:border-[#9b472f] focus:ring-2 focus:ring-[#9b472f]/20";
const primaryButtonClass =
  "flex min-h-12 w-full items-center justify-center gap-2 rounded-xl bg-[#9b472f] px-4 font-semibold text-white disabled:opacity-60";

export function SignInForm() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const returnTo = safePartnerReturnTo(searchParams.get("returnTo"));
  const [identifier, setIdentifier] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [signedIn, setSignedIn] = useState(false);
  const [forgotOpen, setForgotOpen] = useState(false);
  const [forgotEmail, setForgotEmail] = useState("");
  const [forgotBusy, setForgotBusy] = useState(false);
  const [forgotNotice, setForgotNotice] = useState("");

  async function signIn(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setSubmitting(true);
    try {
      await authFetch(
        "/api/partner/auth/signin",
        { identifier, password },
        "We could not sign you in. Try again.",
      );
      setSignedIn(true);
      router.replace(returnTo);
      router.refresh();
    } catch (reason) {
      setError(
        reason instanceof AuthRequestError
          ? reason.message
          : "We could not sign you in. Try again.",
      );
      setSubmitting(false);
    }
  }

  async function requestReset(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setForgotBusy(true);
    setForgotNotice("");
    try {
      const result = await authFetch<{ message?: string }>(
        "/api/partner/auth/email/link",
        { purpose: "password_reset", email: forgotEmail },
        "The reset link could not be requested. Try again in a moment.",
      );
      setForgotNotice(
        result.message ??
          "If that address belongs to a member account, a link is on its way. Check your email.",
      );
    } catch (reason) {
      setForgotNotice(
        reason instanceof AuthRequestError
          ? reason.message
          : "The reset link could not be requested. Try again in a moment.",
      );
    } finally {
      setForgotBusy(false);
    }
  }

  return (
    <div className="mx-auto max-w-lg px-5 py-10 sm:py-16">
      <section className="rounded-[28px] border border-[#ddd6ce] bg-[#fbfbfa] p-7 shadow-[0_16px_50px_rgba(74,62,50,0.08)] sm:p-9">
        <div className="grid size-12 place-items-center rounded-2xl bg-[#eee2db] text-[#97442f]">
          <LockKeyhole className="size-6" aria-hidden="true" />
        </div>
        <h1 className="mt-5 text-3xl font-semibold tracking-[-0.02em]">Sign in</h1>
        <p className="mt-3 text-sm leading-6 text-[#716b63]">
          Use your username or email address, and your password.
        </p>

        <form onSubmit={signIn} className="mt-6 space-y-4">
          <label className="block text-sm font-semibold">
            Username or email
            <input
              required
              autoComplete="username"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              value={identifier}
              onChange={(event) => setIdentifier(event.target.value)}
              className={inputClass}
            />
          </label>
          <label className="block text-sm font-semibold">
            Password
            <input
              required
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              className={inputClass}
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
          {signedIn ? (
            <p
              role="status"
              aria-live="polite"
              className="rounded-xl border border-[#bcd6c8] bg-[#eef6f1] px-4 py-3 text-sm font-semibold text-[#2c5d47]"
            >
              Signed in — opening…
            </p>
          ) : null}
          <button disabled={submitting} className={primaryButtonClass}>
            {submitting ? (
              <LoaderCircle className="size-4 animate-spin" aria-hidden="true" />
            ) : (
              <ArrowRight className="size-4" aria-hidden="true" />
            )}
            {submitting ? "Signing in…" : "Sign in"}
          </button>
        </form>

        <div className="mt-5 border-t border-[#e2dcd5] pt-5">
          {forgotOpen ? (
            <form onSubmit={requestReset} className="space-y-4">
              <p className="flex items-center gap-2 text-sm font-semibold">
                <Mail className="size-4" aria-hidden="true" />
                Forgot password
              </p>
              <p className="text-sm leading-6 text-[#716b63]">
                Enter the email address on your account and we’ll send a link to
                choose a new password.
              </p>
              <label className="block text-sm font-semibold">
                Email address
                <input
                  required
                  type="email"
                  autoComplete="email"
                  value={forgotEmail}
                  onChange={(event) => setForgotEmail(event.target.value)}
                  className={inputClass}
                />
              </label>
              {forgotNotice ? (
                <p
                  role="status"
                  aria-live="polite"
                  className="rounded-xl border border-[#d8d1c7] bg-white px-4 py-3 text-sm text-[#514c46]"
                >
                  {forgotNotice}
                </p>
              ) : null}
              <button
                disabled={forgotBusy}
                className="flex min-h-12 w-full items-center justify-center gap-2 rounded-xl border border-[#cfc7bd] bg-white px-4 font-semibold text-[#514c46] disabled:opacity-60"
              >
                {forgotBusy ? "Sending…" : "Email me a reset link"}
              </button>
            </form>
          ) : (
            <button
              type="button"
              onClick={() => setForgotOpen(true)}
              className="text-sm font-semibold text-[#7f3929] underline underline-offset-4"
            >
              Forgot password?
            </button>
          )}
        </div>

        <p className="mt-6 text-sm leading-6 text-[#716b63]">
          New here?{" "}
          <Link
            href="/signup"
            className="font-semibold text-[#7f3929] underline underline-offset-4"
          >
            Create an account
          </Link>
          .
        </p>
      </section>
    </div>
  );
}
