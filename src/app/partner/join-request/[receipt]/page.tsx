"use client";

import { Clock3, RefreshCw } from "lucide-react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { partnerFetch } from "@/lib/partner/client-http";

type Status = {
  status: "pending" | "approved" | "declined";
  groupName: string;
  acceptPath: string | null;
  reason: string | null;
};

export default function JoinRequestStatusPage() {
  const params = useParams<{ receipt: string }>();
  const [status, setStatus] = useState<Status | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setBusy(true);
    setError("");
    try {
      setStatus(await partnerFetch<Status>(
        `/api/partner/join-applications/status/${encodeURIComponent(params.receipt)}`,
        undefined,
        { fallbackMessage: "Your join request could not be checked." },
      ));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Your join request could not be checked.");
    } finally {
      setBusy(false);
    }
  }, [params.receipt]);

  useEffect(() => {
    let active = true;
    partnerFetch<Status>(
      `/api/partner/join-applications/status/${encodeURIComponent(params.receipt)}`,
      undefined,
      { fallbackMessage: "Your join request could not be checked." },
    ).then((result) => {
      if (active) setStatus(result);
    }).catch((reason: unknown) => {
      if (active) {
        setError(reason instanceof Error ? reason.message : "Your join request could not be checked.");
      }
    });
    return () => {
      active = false;
    };
  }, [params.receipt]);

  return (
    <main className="grid min-h-dvh place-items-center bg-[var(--pp-canvas)] px-5 py-10">
      <section className="w-full max-w-lg rounded-[28px] border border-[var(--pp-line)] bg-[var(--pp-surface)] p-6 text-center shadow-sm sm:p-8">
        <span className="mx-auto grid size-12 place-items-center rounded-full bg-[var(--pp-accent-tint)] text-[var(--pp-accent-deep)]"><Clock3 className="size-6" /></span>
        <h1 className="mt-5 text-3xl font-bold tracking-[-0.04em]">{status?.status === "approved" ? "You are approved" : status?.status === "declined" ? "Request not approved" : "Waiting for leader approval"}</h1>
        <p className="mt-3 text-sm leading-6 text-[var(--pp-ink-soft)]">{status?.status === "approved" ? `Continue to securely create your ${status.groupName} account.` : status?.status === "declined" ? (status.reason || "Ask the group or unit leader if you need more information.") : "Keep this private page. Return after your group or unit leader reviews the request."}</p>
        {error && <p role="alert" className="mt-4 rounded-2xl border border-[var(--pp-danger-line)] bg-[var(--pp-danger-bg)] p-4 text-sm text-[var(--pp-danger)]">{error}</p>}
        <div className="mt-6 grid gap-2">
          {status?.status === "approved" && status.acceptPath ? <Link href={status.acceptPath} className="inline-flex min-h-12 items-center justify-center rounded-xl bg-[var(--pp-accent-strong)] px-5 font-bold text-white">Continue account setup</Link> : <button type="button" disabled={busy} onClick={() => void load()} className="inline-flex min-h-12 items-center justify-center gap-2 rounded-xl border border-[var(--pp-line)] bg-white px-5 font-bold"><RefreshCw className={`size-4 ${busy ? "animate-spin" : ""}`} />Check again</button>}
        </div>
      </section>
    </main>
  );
}
