"use client";

import { LoaderCircle, UserRoundPlus } from "lucide-react";
import { FormEvent, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { authFetch, AuthRequestError } from "./auth-fetch";
import { USERNAME_INPUT_PATTERN } from "@/lib/partner/usernames";

const inputClass =
  "mt-2 min-h-12 w-full rounded-xl border border-[#cfc7bd] bg-white px-4 text-base outline-none focus:border-[#9b472f] focus:ring-2 focus:ring-[#9b472f]/20";

export function SignUpForm() {
  const successRef = useRef<HTMLElement>(null);
  const [email, setEmail] = useState("");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [created, setCreated] = useState(false);
  const [resending, setResending] = useState(false);
  const [resendMessage, setResendMessage] = useState("");

  useEffect(() => {
    if (created) successRef.current?.focus();
  }, [created]);

  async function signUp(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setSubmitting(true);
    try {
      await authFetch(
        "/api/partner/auth/signup",
        { email, username, password, confirmPassword },
        "The account could not be created. Try again.",
      );
      setSubmitting(false);
      setCreated(true);
      setResendMessage("");
      setPassword("");
      setConfirmPassword("");
    } catch (reason) {
      setError(
        reason instanceof AuthRequestError
          ? reason.message
          : "The account could not be created. Try again.",
      );
      setSubmitting(false);
    }
  }

  return (
    <div className="mx-auto max-w-lg px-5 py-10 sm:py-16">
      <section className="rounded-[28px] border border-[#ddd6ce] bg-[#fbfbfa] p-7 shadow-[0_16px_50px_rgba(74,62,50,0.08)] sm:p-9">
        <div className="grid size-12 place-items-center rounded-2xl bg-[#e5eee9] text-[#35614b]">
          <UserRoundPlus className="size-6" aria-hidden="true" />
        </div>
        <h1 className="mt-5 text-3xl font-semibold tracking-[-0.02em]">
          Create your account
        </h1>
        <p id="signup-help" className="mt-3 text-base leading-7 text-[#716b63]">
          You can sign in with your username right away. We’ll email you a link
          to confirm your address — confirming it lets you sign in with your
          email too, and makes “Forgot password” work.
        </p>

        <form onSubmit={signUp} className="mt-6 space-y-4">
          <label htmlFor="signup-email" className="block text-sm font-semibold">
            Email address
            <input
              id="signup-email"
              name="email"
              required
              type="email"
              autoComplete="email"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              className={inputClass}
              aria-invalid={Boolean(error)}
              aria-describedby={error ? "signup-help signup-error" : "signup-help"}
            />
          </label>
          <label htmlFor="signup-username" className="block text-sm font-semibold">
            Choose a username
            <input
              id="signup-username"
              name="username"
              required
              minLength={3}
              maxLength={30}
              pattern={USERNAME_INPUT_PATTERN}
              autoComplete="username"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              value={username}
              onChange={(event) => setUsername(event.target.value)}
              className={inputClass}
              aria-invalid={Boolean(error)}
              aria-describedby={error ? "signup-username-help signup-error" : "signup-username-help"}
            />
            <span id="signup-username-help" className="mt-1 block text-sm font-normal text-[#716b63]">
              Letters, numbers, periods, underscores, or hyphens.
            </span>
          </label>
          <label htmlFor="signup-password" className="block text-sm font-semibold">
            Choose a password
            <input
              id="signup-password"
              name="password"
              required
              type="password"
              autoComplete="new-password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              className={inputClass}
              aria-invalid={Boolean(error)}
              aria-describedby={error ? "signup-password-help signup-error" : "signup-password-help"}
            />
            <span id="signup-password-help" className="mt-1 block text-sm font-normal text-[#716b63]">
              At least 15 characters. A short phrase you will remember beats a
              scramble you will not.
            </span>
          </label>
          <label htmlFor="signup-confirm-password" className="block text-sm font-semibold">
            Confirm password
            <input
              id="signup-confirm-password"
              name="confirmPassword"
              required
              type="password"
              autoComplete="new-password"
              value={confirmPassword}
              onChange={(event) => setConfirmPassword(event.target.value)}
              className={inputClass}
              aria-invalid={Boolean(error)}
              aria-describedby={error ? "signup-error" : undefined}
            />
          </label>
          {error ? (
            <p
              id="signup-error"
              role="alert"
              className="rounded-xl border border-[#e5b8ae] bg-[#fff1ee] px-4 py-3 text-sm font-medium text-[#862f22]"
            >
              {error}
            </p>
          ) : null}
          {created ? (
            <section
              ref={successRef}
              id="signup-verification-pending"
              tabIndex={-1}
              role="status"
              aria-live="polite"
              className="rounded-xl border border-[#bcd6c8] bg-[#eef6f1] px-4 py-3 text-base font-semibold text-[#2c5d47]"
            >
              <h2 className="font-semibold">Check your email to verify your account.</h2>
              <p className="mt-2 font-normal leading-6">
                Your LV Zion account is ready and you are signed in. Follow the verification link in your email before asking an administrator to add a module.
              </p>
              <p className="mt-2 font-normal leading-6">
                New accounts start with zero modules. This page will keep your account context available while verification is pending.
              </p>
              <button
                type="button"
                disabled={resending}
                onClick={async () => {
                  setResending(true);
                  setResendMessage("");
                  try {
                    await authFetch(
                      "/api/partner/auth/email/resend",
                      { email },
                      "We could not resend the verification message.",
                    );
                  } catch {
                    // Keep the public response indistinguishable for a known
                    // or unknown address.
                  } finally {
                    setResendMessage("If this address has a pending confirmation, a fresh message is on its way.");
                    setResending(false);
                  }
                }}
                className="mt-3 inline-flex min-h-11 items-center rounded-xl border border-[#8ab29a] bg-white px-4 text-sm font-semibold text-[#2c5d47] disabled:opacity-60"
              >
                {resending ? "Resending..." : "Resend verification email"}
              </button>
              {resendMessage ? <p className="mt-2 font-normal leading-6">{resendMessage}</p> : null}
              <Link
                href="/"
                className="mt-3 inline-flex min-h-11 items-center rounded-xl border border-[#8ab29a] bg-white px-4 text-sm font-semibold text-[#2c5d47] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#7f3929]"
              >
                Continue to LV Zion App
              </Link>
            </section>
          ) : null}
          <button
            type="submit"
            disabled={submitting || created}
            aria-busy={submitting}
            className="flex min-h-12 w-full items-center justify-center gap-2 rounded-xl bg-[#9b472f] px-4 font-semibold text-white disabled:opacity-60"
          >
            {submitting ? (
              <LoaderCircle className="size-4 animate-spin" aria-hidden="true" />
            ) : null}
            {submitting ? "Creating account…" : created ? "Account created" : "Create account"}
          </button>
        </form>

        <p className="mt-6 text-base leading-7 text-[#716b63]">
          A new account starts without any apps. Your coordinator adds Worship
          Duty or Study Rooms to it — ask them once you’re signed in.
        </p>
        <p className="mt-3 text-base leading-7 text-[#716b63]">
          Already have an account?{" "}
          <Link
            href="/signin"
            className="font-semibold text-[#7f3929] underline underline-offset-4"
          >
            Sign in
          </Link>
          .
        </p>
      </section>
    </div>
  );
}
