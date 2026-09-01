"use client";

import { FormEvent, useEffect, useState } from "react";
import Link from "next/link";
import { authFetch, AuthRequestError } from "@/components/auth/auth-fetch";
import { decodePartnerFragmentToken } from "@/lib/partner/fragment-token";

const inputClass = "mt-2 min-h-12 w-full rounded-xl border border-[#cfc7bd] bg-white px-4 text-base outline-none focus:border-[#9b472f] focus:ring-2 focus:ring-[#9b472f]/20";
const buttonClass = "mt-6 flex min-h-12 w-full items-center justify-center rounded-xl bg-[#9b472f] px-4 font-semibold text-white disabled:opacity-60";

function captureFragmentToken(): string | null {
  const raw = window.location.hash;
  window.history.replaceState(null, "", `${window.location.pathname}${window.location.search}`);
  return decodePartnerFragmentToken(raw);
}

export default function RecoverPage() {
  const [accepted, setAccepted] = useState(false);
  const [busy, setBusy] = useState(true);
  const [saving, setSaving] = useState(false);
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [error, setError] = useState("");
  const [complete, setComplete] = useState(false);

  useEffect(() => {
    const token = captureFragmentToken();
    if (!token) {
      queueMicrotask(() => {
        setError("This recovery link is no longer usable.");
        setBusy(false);
      });
      return;
    }
    authFetch<{ accepted: true }>(
      "/api/partner/recovery/accept",
      { token },
      "This recovery link is no longer usable.",
    )
      .then(() => setAccepted(true))
      .catch((reason) => setError(reason instanceof Error ? reason.message : "This recovery link is no longer usable."))
      .finally(() => setBusy(false));
  }, []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaving(true);
    setError("");
    try {
      await authFetch("/api/partner/auth/enroll", { password, confirmPassword }, "This recovery setup is no longer usable.");
      setComplete(true);
    } catch (reason) {
      setError(reason instanceof AuthRequestError ? reason.message : "This recovery setup is no longer usable.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="mx-auto max-w-lg py-10 sm:py-20">
      <section className="rounded-[28px] border border-[#ddd6ce] bg-[#fbfbfa] p-7 shadow-[0_16px_50px_rgba(74,62,50,0.08)] sm:p-9">
        <p className="text-sm font-semibold text-[#9b472f]">Secure recovery</p>
        {busy ? <p className="mt-5 text-sm text-[#716b63]">Checking your recovery link...</p> : null}
        {error ? <p role="alert" className="mt-5 rounded-xl border border-[#e5b8ae] bg-[#fff1ee] px-4 py-3 text-sm font-medium text-[#862f22]">{error}</p> : null}
        {complete ? (
          <><h1 className="mt-2 text-3xl font-semibold">Password updated</h1><p className="mt-3 text-sm leading-6 text-[#716b63]">Your previous sessions ended. Sign in again with your new password.</p><Link href="/signin" className={buttonClass}>Sign in</Link></>
        ) : accepted && !error ? (
          <><h1 className="mt-2 text-3xl font-semibold">Choose a new password</h1><p className="mt-3 text-sm leading-6 text-[#716b63]">Choose 15 to 128 Unicode characters. You will sign in again when you are done.</p><form onSubmit={submit} className="mt-6 space-y-4"><label className="block text-sm font-semibold">New password<input required type="password" autoComplete="new-password" value={password} onChange={(event) => setPassword(event.target.value)} className={inputClass} /></label><label className="block text-sm font-semibold">Confirm new password<input required type="password" autoComplete="new-password" value={confirmPassword} onChange={(event) => setConfirmPassword(event.target.value)} className={inputClass} /></label><button disabled={saving} className={buttonClass}>{saving ? "Saving..." : "Save new password"}</button></form></>
        ) : null}
      </section>
    </div>
  );
}
