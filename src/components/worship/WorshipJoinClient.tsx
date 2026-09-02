"use client";

import {
  ArrowRight,
  Check,
  LoaderCircle,
  UserRoundPlus,
} from "lucide-react";
import { FormEvent, useEffect, useState } from "react";
import { useRouter } from "next/navigation";

import { authFetch, AuthRequestError } from "@/components/auth/auth-fetch";
import { partnerFetch } from "@/lib/partner/client-http";
import { USERNAME_INPUT_PATTERN } from "@/lib/partner/usernames";

type Preview = {
  authenticated: boolean;
  invitation: {
    departmentName: string;
    rosterDisplayName: string | null;
    inviterName: string;
    role: "coordinator" | "member";
  };
};

const inputClass =
  "mt-2 min-h-12 w-full rounded-xl border border-[#cfc7bd] bg-white px-4 text-base outline-none focus:border-[#9b472f] focus:ring-2 focus:ring-[#9b472f]/20";

export default function WorshipJoinClient({ token }: { token: string }) {
  const router = useRouter();
  const [preview, setPreview] = useState<Preview["invitation"] | null>(null);
  const [alreadyAuthenticated, setAlreadyAuthenticated] = useState(false);
  const [displayName, setDisplayName] = useState("");
  const [memberTitle, setMemberTitle] = useState("");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [accountCreated, setAccountCreated] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    partnerFetch<Preview>(
      "/api/worship/invitations/preview",
      {
        method: "POST",
        body: JSON.stringify({ token }),
        signal: controller.signal,
      },
      {
        fallbackMessage: "This invitation is no longer available.",
      },
    )
      .then((result) => {
        setPreview(result.invitation);
        setAlreadyAuthenticated(result.authenticated);
        setDisplayName(result.invitation.rosterDisplayName ?? "");
      })
      .catch((reason) => {
        if (reason?.name !== "AbortError") {
          setError(
            reason instanceof Error
              ? reason.message
              : "This invitation is no longer available.",
          );
        }
      })
      .finally(() => setLoading(false));
    return () => controller.abort();
  }, [token]);

  function continueToWorship() {
    router.replace("/worship?connected=1");
    router.refresh();
  }

  async function accept(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      const accepted = await authFetch<{ authenticated: boolean }>(
        "/api/worship/invitations/accept",
        { token, displayName, memberTitle },
        "This invitation could not be accepted.",
      );
      if (!accepted.authenticated) {
        await authFetch(
          "/api/partner/auth/enroll",
          { username, password, confirmPassword },
          "Your password could not be saved.",
        );
      }
      setAccountCreated(true);
      if (accepted.authenticated) continueToWorship();
    } catch (reason) {
      setError(
        reason instanceof AuthRequestError || reason instanceof Error
          ? reason.message
          : "This invitation could not be accepted.",
      );
    } finally {
      setBusy(false);
    }
  }

  if (loading) {
    return (
      <div className="mx-auto mt-20 flex max-w-md items-center justify-center gap-3 text-sm font-medium text-[#716b63]">
        <LoaderCircle className="size-5 animate-spin" aria-hidden="true" />
        Checking your Worship invitation…
      </div>
    );
  }

  if (accountCreated) {
    return (
      <div className="mx-auto max-w-lg py-8 sm:py-16">
        <section className="rounded-[28px] border border-[#ddd6ce] bg-[#fbfbfa] p-7 text-center sm:p-9">
          <div className="mx-auto grid size-12 place-items-center rounded-2xl bg-[#e5eee9] text-[#35614b]">
            <Check className="size-6" aria-hidden="true" />
          </div>
          <h1 className="mt-5 text-3xl font-semibold">Your account is ready</h1>
          <p role="status" className="mt-3 text-sm leading-6 text-[#716b63]">
            You’re signed in. From now on, sign in with your username or email
            and your password.
          </p>
          {error ? (
            <p role="alert" className="mt-4 rounded-xl bg-[#fff1ee] p-3 text-sm text-[#862f22]">
              {error}
            </p>
          ) : null}
          <div className="mt-6 grid gap-3">
            <button type="button" onClick={continueToWorship} className="flex min-h-12 items-center justify-center gap-2 rounded-xl bg-[#9b472f] px-4 font-semibold text-white">
              Open Worship schedule <ArrowRight className="size-4" aria-hidden="true" />
            </button>
          </div>
        </section>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-lg py-8 sm:py-16">
      <section className="rounded-[28px] border border-[#ddd6ce] bg-[#fbfbfa] p-6 shadow-[0_16px_50px_rgba(74,62,50,0.08)] sm:p-9">
        {preview ? (
          <>
            <div className="grid size-12 place-items-center rounded-2xl bg-[#e5eee9] text-[#35614b]">
              <UserRoundPlus className="size-6" aria-hidden="true" />
            </div>
            <p className="mt-5 text-sm font-semibold text-[#9b472f]">Worship Duty invitation</p>
            <h1 className="mt-1 text-3xl font-semibold">Join {preview.departmentName}</h1>
            <p className="mt-3 text-sm leading-6 text-[#716b63]">
              {preview.inviterName} invited you as a {preview.role}. This account will also open Preaching when that module is released.
            </p>
            <form onSubmit={accept} className="mt-7 space-y-4">
              <label className="block text-sm font-semibold">
                Your full name
                <input required autoComplete="name" value={displayName} onChange={(event) => setDisplayName(event.target.value)} className={inputClass} />
              </label>
              <label className="block text-sm font-semibold">
                Title
                <select value={memberTitle} onChange={(event) => setMemberTitle(event.target.value)} className={inputClass}>
                  <option value="">Not selected</option>
                  <option value="pastor">Pastor</option>
                  <option value="elder">Elder</option>
                  <option value="missionary">Missionary</option>
                  <option value="deacon">Deacon</option>
                  <option value="brother">Brother</option>
                  <option value="sister">Sister</option>
                </select>
              </label>
              {!alreadyAuthenticated ? (
                <>
                  <label className="block text-sm font-semibold">
                    Choose username
                    <input required minLength={3} maxLength={30} pattern={USERNAME_INPUT_PATTERN} autoComplete="username" autoCapitalize="none" autoCorrect="off" spellCheck={false} value={username} onChange={(event) => setUsername(event.target.value)} className={inputClass} />
                  </label>
                  <label className="block text-sm font-semibold">
                    Choose password
                    <input required type="password" minLength={15} autoComplete="new-password" value={password} onChange={(event) => setPassword(event.target.value)} className={inputClass} />
                    <span className="mt-1 block text-xs font-normal text-[#716b63]">At least 15 characters.</span>
                  </label>
                  <label className="block text-sm font-semibold">
                    Confirm password
                    <input required type="password" minLength={15} autoComplete="new-password" value={confirmPassword} onChange={(event) => setConfirmPassword(event.target.value)} className={inputClass} />
                  </label>
                </>
              ) : null}
              {error ? (
                <p role="alert" className="rounded-xl border border-[#e5b8ae] bg-[#fff1ee] px-4 py-3 text-sm text-[#862f22]">
                  {error}
                </p>
              ) : null}
              <button disabled={busy || (!alreadyAuthenticated && (username.length < 3 || password.length < 15 || confirmPassword.length < 15))} className="flex min-h-12 w-full items-center justify-center gap-2 rounded-xl bg-[#9b472f] px-4 font-semibold text-white disabled:opacity-60">
                {busy ? "Accepting invitation…" : alreadyAuthenticated ? "Add this department" : "Accept invitation and save password"}
                {!busy ? <Check className="size-4" aria-hidden="true" /> : null}
              </button>
            </form>
          </>
        ) : (
          <div className="text-center">
            <h1 className="text-2xl font-semibold">Invitation unavailable</h1>
            <p role="alert" className="mt-3 text-sm leading-6 text-[#716b63]">
              {error || "Ask your department coordinator for a new link."}
            </p>
          </div>
        )}
      </section>
    </div>
  );
}
