"use client";

import { Check, LoaderCircle, ShieldCheck, UserRoundPlus } from "lucide-react";
import { startRegistration } from "@simplewebauthn/browser";
import { FormEvent, use, useEffect, useState } from "react";
import { useRouter } from "next/navigation";

type InvitePreview = {
  invitation?: {
    inviterName?: string;
    role: string;
    ageGroupName: string;
    groupName: string;
    unitName?: string | null;
    expiresAt?: string;
    recipientVerificationRequired?: boolean;
  };
};

export default function JoinPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = use(params);
  const router = useRouter();
  const [preview, setPreview] = useState<InvitePreview["invitation"] | null>(null);
  const [displayName, setDisplayName] = useState("");
  const [intendedRecipient, setIntendedRecipient] = useState("");
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");

  async function finishPasskeyEnrollment() {
    const optionsResponse = await fetch("/api/partner/auth/passkeys/register/options", {
      method: "POST",
    });
    const options = await optionsResponse.json().catch(() => null);
    if (!optionsResponse.ok) {
      throw new Error(options?.error?.message ?? "Secure sign-in setup could not start.");
    }
    const passkeyResponse = await startRegistration({ optionsJSON: options });
    const verifyResponse = await fetch("/api/partner/auth/passkeys/register/verify", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ challenge: options.challenge, response: passkeyResponse }),
    });
    const verified = await verifyResponse.json().catch(() => null);
    if (!verifyResponse.ok) {
      throw new Error(verified?.error?.message ?? "Your passkey could not be verified.");
    }
  }

  useEffect(() => {
    const controller = new AbortController();
    fetch(`/api/partner/invitations/${encodeURIComponent(token)}`, { signal: controller.signal, cache: "no-store" })
      .then(async (response) => {
        const data = await response.json().catch(() => null);
        if (!response.ok) throw new Error(data?.error?.message ?? "This invitation is no longer available.");
        setPreview(data.invitation ?? data);
      })
      .catch((reason) => {
        if (reason?.name !== "AbortError") setError(reason instanceof Error ? reason.message : "This invitation is no longer available.");
      })
      .finally(() => setLoading(false));
    return () => controller.abort();
  }, [token]);

  async function accept(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setSubmitting(true);
    try {
      const response = await fetch(`/api/partner/invitations/${encodeURIComponent(token)}/accept`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ displayName, ...(preview?.recipientVerificationRequired ? { intendedRecipient } : {}) }),
      });
      const data = await response.json().catch(() => null);
      if (!response.ok) throw new Error(data?.error?.message ?? "We could not accept this invitation.");
      await finishPasskeyEnrollment();
      router.replace("/partner");
      router.refresh();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Something went wrong. Try again.");
    } finally {
      setSubmitting(false);
    }
  }

  if (loading) return <div className="mx-auto mt-20 flex max-w-md items-center justify-center gap-3 text-sm font-medium text-[#716b63]"><LoaderCircle className="size-5 animate-spin" aria-hidden="true" /> Checking your invitation…</div>;

  return (
    <div className="mx-auto max-w-lg py-8 sm:py-16">
      <section className="rounded-[28px] border border-[#ddd6ce] bg-[#fbfbfa] p-6 shadow-[0_16px_50px_rgba(74,62,50,0.08)] sm:p-9">
        {preview ? (
          <>
            <div className="grid size-12 place-items-center rounded-2xl bg-[#e5eee9] text-[#35614b]"><UserRoundPlus className="size-6" aria-hidden="true" /></div>
            <p className="mt-5 text-sm font-semibold text-[#9b472f]">You’re invited</p>
            <h1 className="mt-1 text-3xl font-semibold tracking-[-0.03em]">Join your preaching group</h1>
            <p className="mt-3 text-sm leading-6 text-[#716b63]">{preview.inviterName ? `${preview.inviterName} invited you. ` : ""}Your placement is already set, so you will immediately see the right people and schedule.</p>

            <dl className="mt-6 divide-y divide-[#e2dcd5] rounded-2xl border border-[#ddd6ce] bg-white px-4">
              <Placement label="Age group" value={preview.ageGroupName} />
              <Placement label="Group" value={preview.groupName} />
              {preview.unitName && <Placement label="Unit" value={preview.unitName} />}
              <Placement label="Role" value={preview.role.replaceAll("_", " ")} />
            </dl>

            <form onSubmit={accept} className="mt-7 space-y-4">
              <label className="block text-sm font-semibold">Your name<input required autoComplete="name" value={displayName} onChange={(event) => setDisplayName(event.target.value)} className="mt-2 min-h-12 w-full rounded-xl border border-[#cfc7bd] bg-white px-4 text-base outline-none focus:border-[#9b472f] focus:ring-2 focus:ring-[#9b472f]/20" placeholder="First and last name" /></label>
              {preview.recipientVerificationRequired && <label className="block text-sm font-semibold">Email used for this invitation<input required type="email" autoComplete="email" value={intendedRecipient} onChange={(event) => setIntendedRecipient(event.target.value)} className="mt-2 min-h-12 w-full rounded-xl border border-[#cfc7bd] bg-white px-4 text-base outline-none focus:border-[#9b472f] focus:ring-2 focus:ring-[#9b472f]/20" placeholder="person@example.org" /><span className="mt-2 block text-xs font-normal leading-5 text-[#817a70]">This verifies that the link was meant for you.</span></label>}
              {error && <p role="alert" className="rounded-xl border border-[#e5b8ae] bg-[#fff1ee] px-4 py-3 text-sm font-medium text-[#862f22]">{error}</p>}
              <button disabled={submitting} className="flex min-h-12 w-full items-center justify-center gap-2 rounded-xl bg-[#9b472f] px-4 font-semibold text-white hover:bg-[#823923] disabled:opacity-60">
                {submitting ? "Setting up secure access…" : "Accept and set up passkey"}
                {!submitting && <Check className="size-4" aria-hidden="true" />}
              </button>
            </form>
            <p className="mt-5 flex gap-2 text-xs leading-5 text-[#817a70]"><ShieldCheck className="mt-0.5 size-4 shrink-0" aria-hidden="true" />You’ll use Face ID, your fingerprint, or device unlock to return. Other age groups remain private.</p>
          </>
        ) : (
          <div className="text-center">
            <h1 className="text-2xl font-semibold">Invitation unavailable</h1>
            <p role="alert" className="mt-3 text-sm leading-6 text-[#716b63]">{error || "This invitation may have expired, been revoked, or already been used."}</p>
            <button
              type="button"
              disabled={submitting}
              onClick={async () => {
                setSubmitting(true);
                setError("");
                try {
                  await finishPasskeyEnrollment();
                  router.replace("/partner");
                  router.refresh();
                } catch (reason) {
                  setError(reason instanceof Error ? reason.message : "Secure setup could not continue.");
                } finally {
                  setSubmitting(false);
                }
              }}
              className="mt-6 min-h-12 w-full rounded-xl bg-[#80351f] px-4 font-semibold text-white disabled:opacity-60"
            >
              {submitting ? "Checking secure setup…" : "Continue passkey setup"}
            </button>
            <p className="mt-4 text-sm font-medium">If secure setup has expired, ask the leader who invited you for a new link.</p>
          </div>
        )}
      </section>
    </div>
  );
}

function Placement({ label, value }: { label: string; value: string }) {
  return <div className="flex items-center justify-between gap-4 py-3"><dt className="text-sm text-[#716b63]">{label}</dt><dd className="text-right text-sm font-semibold capitalize">{value}</dd></div>;
}
