"use client";

import { Check, LoaderCircle, ShieldCheck, UserRoundPlus } from "lucide-react";
import { FormEvent, use, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { authFetch, AuthRequestError } from "@/components/auth/auth-fetch";
import { partnerFetch } from "@/lib/partner/client-http";
import { USERNAME_INPUT_PATTERN } from "@/lib/partner/usernames";

type InvitePreview = {
  invitation?: {
    inviterName?: string;
    role: string;
    recipientTitle?: "pastor" | "elder" | "missionary" | "deacon" | "brother" | "sister";
    ageGroupName: string;
    groupName: string;
    unitName?: string | null;
    recipientVerificationRequired?: boolean;
    setupInProgress?: boolean;
  };
};
const TITLE_LABELS = { pastor: "Pastor", elder: "Elder", missionary: "Missionary", deacon: "Deacon", brother: "Brother", sister: "Sister" };
const inputClass = "mt-2 min-h-12 w-full rounded-xl border border-[#cfc7bd] bg-white px-4 text-base outline-none focus:border-[#9b472f] focus:ring-2 focus:ring-[#9b472f]/20";

export default function JoinPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = use(params);
  const router = useRouter();
  const [preview, setPreview] = useState<InvitePreview["invitation"] | null>(null);
  const [displayName, setDisplayName] = useState("");
  const [username, setUsername] = useState("");
  const [intendedRecipient, setIntendedRecipient] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [claimed, setClaimed] = useState(false);
  const [complete, setComplete] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    partnerFetch<InvitePreview>(`/api/partner/invitations/${encodeURIComponent(token)}`, { signal: controller.signal }, {
      fallbackMessage: "This invitation is no longer available.",
    })
      .then((data) => {
        const invitation = data.invitation;
        if (!invitation) throw new Error("This invitation is no longer available.");
        setPreview(invitation);
        setClaimed(Boolean(invitation.setupInProgress));
      })
      .catch((reason) => { if (reason?.name !== "AbortError") setError(reason instanceof Error ? reason.message : "This invitation is no longer available."); })
      .finally(() => setLoading(false));
    return () => controller.abort();
  }, [token]);

  async function accept(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setSubmitting(true);
    try {
      if (!claimed) {
        await authFetch(
          `/api/partner/invitations/${encodeURIComponent(token)}/accept`,
          { displayName, ...(preview?.recipientVerificationRequired ? { intendedRecipient } : {}) },
          "We could not accept this invitation.",
        );
        setClaimed(true);
      }
      await authFetch(
        "/api/partner/auth/enroll",
        { username, password, confirmPassword },
        "Your password could not be saved.",
      );
      setComplete(true);
    } catch (reason) {
      setError(reason instanceof AuthRequestError || reason instanceof Error ? reason.message : "Setup could not finish.");
    } finally {
      setSubmitting(false);
    }
  }

  if (loading) return <div className="mx-auto mt-20 flex max-w-md items-center justify-center gap-3 text-sm font-medium text-[#716b63]"><LoaderCircle className="size-5 animate-spin" aria-hidden="true" />Checking your invitation…</div>;
  if (complete) return <div className="mx-auto max-w-lg py-8 sm:py-16"><section className="rounded-[28px] border border-[#ddd6ce] bg-[#fbfbfa] p-7 text-center sm:p-9"><div className="mx-auto grid size-12 place-items-center rounded-2xl bg-[#e5eee9] text-[#35614b]"><Check className="size-6" /></div><h1 className="mt-5 text-3xl font-semibold">Your account is ready</h1><p role="status" className="mt-3 text-sm leading-6 text-[#716b63]">You’re signed in. From now on, sign in with your username or email and your password.</p>{error && <p role="alert" className="mt-4 rounded-xl bg-[#fff1ee] p-3 text-sm text-[#862f22]">{error}</p>}<div className="mt-6 grid gap-3"><button type="button" onClick={() => { router.replace("/"); router.refresh(); }} className="min-h-12 rounded-xl bg-[#9b472f] px-4 font-semibold text-white">Continue to LV Zion</button></div></section></div>;

  return <div className="mx-auto max-w-lg py-8 sm:py-16"><section className="rounded-[28px] border border-[#ddd6ce] bg-[#fbfbfa] p-6 shadow-[0_16px_50px_rgba(74,62,50,0.08)] sm:p-9">{preview ? <><div className="grid size-12 place-items-center rounded-2xl bg-[#e5eee9] text-[#35614b]"><UserRoundPlus className="size-6" /></div><p className="mt-5 text-sm font-semibold text-[#9b472f]">You’re invited</p><h1 className="mt-1 text-3xl font-semibold">Join your preaching group</h1><p className="mt-3 text-sm leading-6 text-[#716b63]">{preview.inviterName ? `${preview.inviterName} invited you. ` : ""}Choose your username and the password you will use on any device.</p><dl className="mt-6 divide-y divide-[#e2dcd5] rounded-2xl border border-[#ddd6ce] bg-white px-4">{preview.recipientTitle && <Placement label="Title" value={TITLE_LABELS[preview.recipientTitle]} />}<Placement label="Age group" value={preview.ageGroupName} /><Placement label="Group" value={preview.groupName} />{preview.unitName && <Placement label="Unit" value={preview.unitName} />}<Placement label="Role" value={preview.role.replaceAll("_", " ")} /></dl><form onSubmit={accept} className="mt-7 space-y-4"><label className="block text-sm font-semibold">Your full name<input required autoComplete="name" value={displayName} onChange={(event) => setDisplayName(event.target.value)} className={inputClass} /></label><label className="block text-sm font-semibold">Choose username<input required minLength={3} maxLength={30} pattern={USERNAME_INPUT_PATTERN} autoComplete="username" autoCapitalize="none" autoCorrect="off" spellCheck={false} value={username} onChange={(event) => setUsername(event.target.value)} className={inputClass} /><span className="mt-1 block text-xs font-normal text-[#716b63]">Letters, numbers, periods, underscores, or hyphens.</span></label>{preview.recipientVerificationRequired && <label className="block text-sm font-semibold">Email used for this invitation<input required type="email" value={intendedRecipient} onChange={(event) => setIntendedRecipient(event.target.value)} className={inputClass} /></label>}<label className="block text-sm font-semibold">Choose password<input required type="password" minLength={10} autoComplete="new-password" value={password} onChange={(event) => setPassword(event.target.value)} className={inputClass} /><span className="mt-1 block text-xs font-normal text-[#716b63]">At least 10 characters.</span></label><label className="block text-sm font-semibold">Confirm password<input required type="password" minLength={10} autoComplete="new-password" value={confirmPassword} onChange={(event) => setConfirmPassword(event.target.value)} className={inputClass} /></label>{error && <p role="alert" className="rounded-xl border border-[#e5b8ae] bg-[#fff1ee] px-4 py-3 text-sm text-[#862f22]">{error}</p>}<button disabled={submitting || username.length < 3 || password.length < 10 || confirmPassword.length < 10} className="flex min-h-12 w-full items-center justify-center gap-2 rounded-xl bg-[#9b472f] px-4 font-semibold text-white disabled:opacity-60">{submitting ? "Creating account…" : "Accept invitation and save password"}<Check className="size-4" /></button></form><p className="mt-5 flex gap-2 text-xs leading-5 text-[#817a70]"><ShieldCheck className="mt-0.5 size-4 shrink-0" />Other age groups remain private.</p></> : <div className="text-center"><h1 className="text-2xl font-semibold">Invitation unavailable</h1><p role="alert" className="mt-3 text-sm leading-6 text-[#716b63]">{error || "Ask the leader who invited you for a new link."}</p></div>}</section></div>;
}

function Placement({ label, value }: { label: string; value: string }) {
  return <div className="flex items-center justify-between gap-4 py-3"><dt className="text-sm text-[#716b63]">{label}</dt><dd className="text-right text-sm font-semibold capitalize">{value}</dd></div>;
}
