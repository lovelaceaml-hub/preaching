"use client";

import { LoaderCircle, MessageCircle } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { partnerFetch } from "@/lib/partner/client-http";
import { buttonPrimary, buttonSecondary, Feedback, fieldClass } from "./ui";

type SupportRecord = {
  id: string;
  category: string;
  message: string;
  maskedReplyContact: string | null;
  requesterName: string;
  status: "new" | "in_progress" | "resolved" | "closed";
  createdAt: string;
};

const PREVIEW_REQUESTS: SupportRecord[] = [
  {
    id: "preview-support-1",
    category: "account_help",
    message: "I need help confirming my account placement.",
    maskedReplyContact: "c••••y@example.test",
    requesterName: "Casey Vale",
    status: "new",
    createdAt: "2026-08-31T09:30:00.000Z",
  },
];

export function SupportPanel({ administrator = true, preview = false }: { administrator?: boolean; preview?: boolean }) {
  const [requests, setRequests] = useState<SupportRecord[]>(() => preview ? PREVIEW_REQUESTS : []);
  const [loading, setLoading] = useState(!preview);
  const [error, setError] = useState("");
  const [busyId, setBusyId] = useState("");
  const [retryBusy, setRetryBusy] = useState(false);
  const [notificationEmail, setNotificationEmail] = useState("");
  const [notificationEmailMasked, setNotificationEmailMasked] = useState<string | null>(() => preview ? "m••••n@example.test" : null);
  const [notificationBusy, setNotificationBusy] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const result = await partnerFetch<{
        requests: SupportRecord[];
        notificationEmailMasked: string | null;
      }>("/api/partner/support", {}, {
        fallbackMessage: "The support inbox could not be loaded.",
      });
      setRequests(result.requests);
      setNotificationEmailMasked(result.notificationEmailMasked);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "The support inbox could not be loaded.");
    } finally {
      setLoading(false);
    }
  }, []);

  const retryLoad = useCallback(async () => {
    setRetryBusy(true);
    await load();
    setRetryBusy(false);
  }, [load]);

  useEffect(() => {
    if (preview) return;
    const timer = window.setTimeout(() => void load(), 0);
    return () => window.clearTimeout(timer);
  }, [load, preview]);

  async function changeStatus(id: string, status: SupportRecord["status"]) {
    setBusyId(id);
    setError("");
    try {
      if (preview) {
        setRequests((current) => current.map((request) => request.id === id ? { ...request, status } : request));
        setBusyId("");
        return;
      }
      await partnerFetch(`/api/partner/support/${encodeURIComponent(id)}`, {
        method: "PATCH",
        body: JSON.stringify({ status }),
      }, { fallbackMessage: "The support status could not be updated." });
      setRequests((current) => current.map((request) => request.id === id ? { ...request, status } : request));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "The support status could not be updated.");
    } finally {
      setBusyId("");
    }
  }

  async function saveNotificationEmail(email: string) {
    setNotificationBusy(true);
    setError("");
    try {
      if (preview) {
        setNotificationEmailMasked(email ? "p••••w@example.test" : null);
        setNotificationEmail("");
        setNotificationBusy(false);
        return;
      }
      const result = await partnerFetch<{ notificationEmailMasked: string | null }>(
        "/api/partner/support",
        {
          method: "PATCH",
          body: JSON.stringify({ email }),
        },
        { fallbackMessage: "The notification email could not be updated." },
      );
      setNotificationEmailMasked(result.notificationEmailMasked);
      setNotificationEmail("");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "The notification email could not be updated.");
    } finally {
      setNotificationBusy(false);
    }
  }

  return <div className="space-y-4">
    <section className="rounded-[22px] border border-[#e9e4e0] bg-[#fff8f4] p-5"><div className="flex items-center gap-3"><span className="grid size-11 place-items-center rounded-2xl bg-[#f5e4dc] text-[#8f5844]"><MessageCircle className="size-5" /></span><div><h2 className="text-xl font-bold">Support inbox</h2><p className="mt-1 text-sm text-[#626a74]">Suggestions, errors, and account-help requests. Reply contacts remain masked.</p></div></div></section>
    {administrator ? <section className="rounded-[20px] border border-[#e4e5e2] bg-white p-4">
      <h3 className="text-sm font-bold">Private email notifications</h3>
      <p className="mt-1 text-sm leading-6 text-[#5d6671]">
        Only active administrators who opt in receive a secure inbox link. No roster or request details are emailed.
      </p>
      {notificationEmailMasked && <p className="mt-2 text-sm font-semibold">Current email: {notificationEmailMasked}</p>}
      <form className="mt-3 flex flex-col gap-2 sm:flex-row" onSubmit={(event) => {
        event.preventDefault();
        if (notificationEmail.trim()) void saveNotificationEmail(notificationEmail.trim());
      }}>
        <label className="flex-1 text-sm font-bold">Notification email
          <input type="email" autoComplete="email" value={notificationEmail} onChange={(event) => setNotificationEmail(event.target.value)} placeholder="admin@example.com" className={`${fieldClass} mt-2 font-normal`} />
        </label>
        <button type="submit" disabled={notificationBusy || !notificationEmail.trim()} className={`${buttonPrimary} self-end`}>
          {notificationBusy ? "Saving…" : "Save email"}
        </button>
        {notificationEmailMasked && <button type="button" disabled={notificationBusy} onClick={() => void saveNotificationEmail("")} className={`${buttonSecondary} self-end`}>
          Turn off
        </button>}
      </form>
    </section> : null}
    {error && <Feedback kind="error"><span>{error}</span><button type="button" disabled={retryBusy} onClick={() => void retryLoad()} className="ml-3 inline-flex min-h-9 items-center rounded-xl border border-current px-3 text-xs font-bold disabled:opacity-50">{retryBusy ? "Refreshing…" : "Retry"}</button></Feedback>}
    {loading ? <p role="status" className="flex items-center gap-2 rounded-2xl bg-white p-5 text-sm font-semibold"><LoaderCircle className="size-4 animate-spin" />Loading support inbox…</p> : requests.length === 0 ? <p className="rounded-2xl border border-dashed border-[#d8d9d6] bg-white p-6 text-sm text-[#5d6671]">No support requests yet.</p> : <div className="space-y-3">{requests.map((request) => <article key={request.id} className="rounded-[20px] border border-[#e4e5e2] bg-white p-4"><div className="flex flex-wrap items-start justify-between gap-3"><div><p className="text-xs font-bold uppercase tracking-[0.08em] text-[#8f5844]">{request.category.replaceAll("_", " ")}</p><p className="mt-1 text-sm font-bold">{request.requesterName}</p><p className="mt-1 text-xs text-[#5d6671]">{new Intl.DateTimeFormat("en", { dateStyle: "medium", timeStyle: "short" }).format(new Date(request.createdAt))}{request.maskedReplyContact ? ` · ${request.maskedReplyContact}` : ""}</p></div><span className="rounded-full bg-[#f3f4f4] px-3 py-1 text-xs font-bold capitalize">{request.status.replaceAll("_", " ")}</span></div><p className="mt-4 whitespace-pre-wrap text-sm leading-6 text-[#4f5660]">{request.message}</p><div className="mt-4 flex flex-wrap gap-2">{request.status === "new" && <button type="button" disabled={busyId === request.id} onClick={() => void changeStatus(request.id, "in_progress")} className={buttonSecondary}>Start working</button>}{request.status !== "resolved" && request.status !== "closed" && <button type="button" disabled={busyId === request.id} onClick={() => void changeStatus(request.id, "resolved")} className={buttonSecondary}>Mark resolved</button>}{request.status === "resolved" && <button type="button" disabled={busyId === request.id} onClick={() => void changeStatus(request.id, "closed")} className={buttonSecondary}>Close</button>}</div></article>)}</div>}
  </div>;
}
