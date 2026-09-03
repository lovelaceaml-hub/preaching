"use client";

import { FormEvent, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { authFetch, AuthRequestError } from "@/components/auth/auth-fetch";
import { decodePartnerFragmentToken } from "@/lib/partner/fragment-token";

type EmailPurpose = "email_verification" | "email_change_old_approval" | "email_change_new_verification";
type Inspected = { purpose: EmailPurpose; displayName: string; requiresPassword: false };
const buttonClass = "mt-6 flex min-h-12 w-full items-center justify-center rounded-xl bg-[#9b472f] px-4 font-semibold text-white disabled:opacity-60";

function captureFragmentToken(): string | null {
  const raw = window.location.hash;
  window.history.replaceState(null, "", `${window.location.pathname}${window.location.search}`);
  return decodePartnerFragmentToken(raw);
}

export default function EmailLinkPage() {
  const [link, setLink] = useState<Inspected | null>(null);
  const [busy, setBusy] = useState(true);
  const [working, setWorking] = useState(false);
  const [error, setError] = useState("");
  const [confirmed, setConfirmed] = useState<string | null>(null);
  const [approvedOld, setApprovedOld] = useState(false);
  const [verifiedNew, setVerifiedNew] = useState(false);
  const tokenRef = useRef("");

  useEffect(() => {
    const token = captureFragmentToken();
    if (!token) {
      queueMicrotask(() => {
        setError("This link is no longer usable.");
        setBusy(false);
      });
      return;
    }
    tokenRef.current = token;
    authFetch<Inspected>("/api/partner/auth/email/inspect", { token }, "This link is no longer usable.")
      .then(setLink)
      .catch((reason) => setError(reason instanceof Error ? reason.message : "This link is no longer usable."))
      .finally(() => setBusy(false));
  }, []);

  async function consume(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setWorking(true);
    setError("");
    try {
      if (link?.purpose === "email_change_old_approval") {
        await authFetch("/api/partner/auth/email/approve-old", { token: tokenRef.current }, "This link is no longer usable.");
        setApprovedOld(true);
      } else if (link?.purpose === "email_change_new_verification") {
        await authFetch("/api/partner/auth/email/verify-new", { token: tokenRef.current }, "This link is no longer usable.");
        setVerifiedNew(true);
      } else {
        const result = await authFetch<{ emailMasked: string | null }>("/api/partner/auth/email/consume", { token: tokenRef.current }, "This link is no longer usable.");
        setConfirmed(result.emailMasked ?? "your address");
      }
    } catch (reason) {
      setError(reason instanceof AuthRequestError ? reason.message : "This link is no longer usable.");
    } finally {
      setWorking(false);
    }
  }

  return (
    <div className="mx-auto max-w-lg py-10 sm:py-20">
      <section className="rounded-[28px] border border-[#ddd6ce] bg-[#fbfbfa] p-7 shadow-[0_16px_50px_rgba(74,62,50,0.08)] sm:p-9">
        <p className="text-sm font-semibold text-[#9b472f]">Email confirmation</p>
        {busy ? <p className="mt-5 text-sm text-[#716b63]">Checking your link...</p> : null}
        {error ? <p role="alert" className="mt-5 rounded-xl border border-[#e5b8ae] bg-[#fff1ee] px-4 py-3 text-sm font-medium text-[#862f22]">{error}</p> : null}
        {confirmed ? <><h1 className="mt-2 text-3xl font-semibold">Address confirmed</h1><p className="mt-3 text-sm leading-6 text-[#716b63]">{confirmed} is now on your account. You can sign in with it.</p><Link href="/" className={buttonClass}>Continue to LV Zion</Link></> : null}
        {approvedOld ? <><h1 className="mt-2 text-3xl font-semibold">Old address approved</h1><p className="mt-3 text-sm leading-6 text-[#716b63]">The previous address approved this change. Check the new address for the second confirmation link.</p><Link href="/" className={buttonClass}>Return to LV Zion</Link></> : null}
        {verifiedNew ? <><h1 className="mt-2 text-3xl font-semibold">New address confirmed</h1><p className="mt-3 text-sm leading-6 text-[#716b63]">Your email address changed. For your protection, all sessions ended. Sign in again with the new address.</p><Link href="/signin" className={buttonClass}>Sign in again</Link></> : null}
        {link && !error && !confirmed && !approvedOld && !verifiedNew ? <><p className="mt-5 text-sm text-[#716b63]">{link.displayName}</p><h1 className="mt-2 text-3xl font-semibold">{link.purpose === "email_change_old_approval" ? "Approve this email change" : link.purpose === "email_change_new_verification" ? "Confirm your new email address" : "Confirm your email address"}</h1><p className="mt-3 text-sm leading-6 text-[#716b63]">{link.purpose === "email_change_old_approval" ? "This approves the request to move your account to a new email address. It does not complete the change." : link.purpose === "email_change_new_verification" ? "Confirming the new address completes the change and signs out your other sessions." : "Confirming this address lets you sign in with it and receive account messages."}</p><form onSubmit={consume}><button disabled={working} className={buttonClass}>{working ? "Working..." : link.purpose === "email_change_old_approval" ? "Approve email change" : "Confirm this address"}</button></form></> : null}
      </section>
    </div>
  );
}
