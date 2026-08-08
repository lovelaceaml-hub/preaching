"use client";

import { ArrowRight, LoaderCircle, LockKeyhole, Mail } from "lucide-react";
import { FormEvent, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import Link from "next/link";
import { authFetch, AuthRequestError } from "./auth-fetch";
import { safePartnerReturnTo } from "@/lib/partner/navigation";
import { USERNAME_INPUT_PATTERN } from "@/lib/partner/usernames";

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
  const [setupName, setSetupName] = useState("");
  const [setupUsername, setSetupUsername] = useState("");
  const [setupPasscode, setSetupPasscode] = useState("");
  const [setupPassword, setSetupPassword] = useState("");
  const [setupConfirm, setSetupConfirm] = useState("");
  const [setupBusy, setSetupBusy] = useState(false);
  const [setupError, setSetupError] = useState("");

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

  /**
   * The very first administrator on a brand-new deployment, and nothing else.
   *
   * It is a real, if brief, security window — while that account holds NO
   * credential at all, whoever knows ADMIN_PASSCODE can take it — so
   * bootstrapAdmin refuses the moment a PIN *or* a password exists. On this
   * production database it has been closed since July 2026; the form stays
   * because a fresh install has no other way in.
   */
  async function bootstrapAdministrator(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSetupError("");
    setSetupBusy(true);
    try {
      await authFetch(
        "/api/partner/auth/bootstrap",
        { displayName: setupName, passcode: setupPasscode },
        "Administrator setup could not start.",
      );
      await authFetch(
        "/api/partner/auth/enroll",
        {
          username: setupUsername,
          password: setupPassword,
          confirmPassword: setupConfirm,
        },
        "The administrator password could not be saved.",
      );
      router.replace("/");
      router.refresh();
    } catch (reason) {
      setSetupError(
        reason instanceof AuthRequestError
          ? reason.message
          : "Administrator setup could not finish.",
      );
      setSetupBusy(false);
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

        <details className="mt-6 border-t border-[#e2dcd5] pt-5">
          <summary className="cursor-pointer text-sm font-semibold text-[#716b63]">
            First-time administrator setup
          </summary>
          <p className="mt-3 text-sm leading-6 text-[#716b63]">
            Only for a brand-new site with no administrator yet. It stops
            working the moment that account has a password.
          </p>
          <form onSubmit={bootstrapAdministrator} className="mt-4 space-y-4">
            <label className="block text-sm font-semibold">
              Your full name
              <input
                required
                autoComplete="name"
                value={setupName}
                onChange={(event) => setSetupName(event.target.value)}
                className={inputClass}
              />
            </label>
            <label className="block text-sm font-semibold">
              Choose username
              <input
                required
                minLength={3}
                maxLength={30}
                pattern={USERNAME_INPUT_PATTERN}
                autoComplete="username"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                value={setupUsername}
                onChange={(event) => setSetupUsername(event.target.value)}
                className={inputClass}
              />
            </label>
            <label className="block text-sm font-semibold">
              One-time administrator passcode
              <input
                required
                type="password"
                autoComplete="off"
                value={setupPasscode}
                onChange={(event) => setSetupPasscode(event.target.value)}
                className={inputClass}
              />
            </label>
            <label className="block text-sm font-semibold">
              Choose password
              <input
                required
                type="password"
                minLength={10}
                autoComplete="new-password"
                value={setupPassword}
                onChange={(event) => setSetupPassword(event.target.value)}
                className={inputClass}
              />
            </label>
            <label className="block text-sm font-semibold">
              Confirm password
              <input
                required
                type="password"
                minLength={10}
                autoComplete="new-password"
                value={setupConfirm}
                onChange={(event) => setSetupConfirm(event.target.value)}
                className={inputClass}
              />
            </label>
            {setupError ? (
              <p
                role="alert"
                className="rounded-xl border border-[#e5b8ae] bg-[#fff1ee] px-4 py-3 text-sm font-medium text-[#862f22]"
              >
                {setupError}
              </p>
            ) : null}
            <button
              disabled={setupBusy}
              className="flex min-h-12 w-full items-center justify-center gap-2 rounded-xl border border-[#cfc7bd] bg-white px-4 font-semibold text-[#514c46] disabled:opacity-60"
            >
              {setupBusy ? "Setting up…" : "Set up administrator"}
            </button>
          </form>
        </details>
      </section>
    </div>
  );
}
