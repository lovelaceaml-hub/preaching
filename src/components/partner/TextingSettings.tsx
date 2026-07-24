"use client";

import { BellRing, MessageSquareText, Phone, Trash2 } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";

type ReminderPreferences = {
  availability: boolean;
  publication: boolean;
  confirmation: boolean;
  assignmentChange: boolean;
};

type TextingState = {
  phoneConnected: boolean;
  remindersEnabled: boolean;
  preferences: ReminderPreferences;
};

const defaults: ReminderPreferences = {
  availability: true,
  publication: true,
  confirmation: true,
  assignmentChange: true,
};

const labels: Array<{ key: keyof ReminderPreferences; title: string; detail: string }> = [
  { key: "availability", title: "Availability", detail: "Friday at 6 PM when next week still needs your confirmation." },
  { key: "publication", title: "Published schedule", detail: "Immediately when leaders publish your assignment." },
  { key: "confirmation", title: "Day-of confirmation", detail: "At 10 AM on the preaching day." },
  { key: "assignmentChange", title: "Assignment changes", detail: "Immediately when a partner or leader changes the assignment." },
];

async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, {
    cache: "no-store",
    ...init,
    headers: init?.body
      ? { "Content-Type": "application/json", ...init.headers }
      : init?.headers,
  });
  const data = await response.json().catch(() => null);
  if (!response.ok) throw new Error(data?.error?.message ?? "Text settings could not be updated.");
  return data as T;
}

export function TextingSettings() {
  const [state, setState] = useState<TextingState | null>(null);
  const [phone, setPhone] = useState("");
  const [verificationId, setVerificationId] = useState("");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState("");
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    try {
      setState(await api<TextingState>("/api/partner/phone/preferences"));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Text settings could not be loaded.");
    }
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => void load(), 0);
    return () => window.clearTimeout(timer);
  }, [load]);

  async function startVerification(event: React.FormEvent) {
    event.preventDefault();
    setBusy("start");
    setError("");
    setMessage("");
    try {
      const result = await api<{ id: string }>("/api/partner/phone/verification/start", {
        method: "POST",
        body: JSON.stringify({ phone }),
      });
      setVerificationId(result.id);
      setMessage("A verification code was sent. It expires in 10 minutes.");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "The verification code could not be sent.");
    } finally {
      setBusy("");
    }
  }

  async function verify(event: React.FormEvent) {
    event.preventDefault();
    setBusy("verify");
    setError("");
    setMessage("");
    try {
      const result = await api<TextingState>("/api/partner/phone/verification/check", {
        method: "POST",
        body: JSON.stringify({
          verificationId,
          code,
          preferences: state?.preferences ?? defaults,
        }),
      });
      setState(result);
      setVerificationId("");
      setPhone("");
      setCode("");
      setMessage("Your phone is verified. Reminder choices are saved.");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "The code could not be verified.");
    } finally {
      setBusy("");
    }
  }

  async function save(next: TextingState) {
    setState(next);
    setBusy("save");
    setError("");
    try {
      const saved = await api<TextingState>("/api/partner/phone/preferences", {
        method: "PUT",
        body: JSON.stringify({
          enabled: next.remindersEnabled,
          preferences: next.preferences,
        }),
      });
      setState(saved);
      setMessage("Reminder choices saved.");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Reminder choices could not be saved.");
      await load();
    } finally {
      setBusy("");
    }
  }

  async function removePhone() {
    if (!window.confirm("Delete your verified phone and stop every text reminder?")) return;
    setBusy("delete");
    setError("");
    try {
      await api("/api/partner/phone/preferences", { method: "DELETE" });
      setState({ phoneConnected: false, remindersEnabled: false, preferences: defaults });
      setMessage("Your phone was deleted and all text reminders stopped.");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "The phone could not be deleted.");
    } finally {
      setBusy("");
    }
  }

  return (
    <section className="rounded-[24px] border border-[#ddd6ce] bg-[#fbfbfa] p-6 sm:p-8">
      <div className="flex items-start gap-4">
        <span className="grid size-12 shrink-0 place-items-center rounded-2xl bg-[#eee2db] text-[#97442f]"><MessageSquareText className="size-6" aria-hidden="true" /></span>
        <div><h2 className="text-xl font-semibold">Optional text reminders</h2><p className="mt-1 text-sm leading-6 text-[#716b63]">Your phone is encrypted and never shown to leaders or other members. Only the sending service decrypts it briefly to deliver a message.</p></div>
      </div>

      {error && <p role="alert" className="mt-5 rounded-xl border border-[#e5b8ae] bg-[#fff1ee] px-4 py-3 text-sm font-medium text-[#862f22]">{error}</p>}
      {message && <p role="status" className="mt-5 rounded-xl border border-[#b8d2c0] bg-[#edf7f0] px-4 py-3 text-sm font-medium text-[#315f43]">{message}</p>}

      {!state ? <p className="mt-5 text-sm text-[#716b63]">Loading text settings…</p> : !state.phoneConnected ? (
        verificationId ? (
          <form onSubmit={verify} className="mt-6 max-w-md space-y-4">
            <label className="block text-sm font-semibold">Verification code<input required inputMode="numeric" autoComplete="one-time-code" minLength={4} maxLength={10} value={code} onChange={(event) => setCode(event.target.value)} className="mt-2 min-h-12 w-full rounded-xl border border-[#cfc7bd] bg-white px-4 text-base outline-none focus:border-[#9b472f] focus:ring-2 focus:ring-[#9b472f]/20" /></label>
            <div className="flex flex-wrap gap-2"><button type="submit" disabled={busy === "verify"} className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-[#9f4f39] px-4 text-sm font-bold text-white disabled:opacity-55"><Phone className="size-4" aria-hidden="true" />{busy === "verify" ? "Checking…" : "Verify and enable"}</button><button type="button" onClick={() => { setVerificationId(""); setCode(""); }} className="min-h-11 rounded-xl border border-[#cfc7bd] bg-white px-4 text-sm font-bold">Use another number</button></div>
          </form>
        ) : (
          <form onSubmit={startVerification} className="mt-6 max-w-md space-y-4">
            <label className="block text-sm font-semibold">Mobile phone<input required type="tel" inputMode="tel" autoComplete="tel" value={phone} onChange={(event) => setPhone(event.target.value)} placeholder="(702) 555-0123" className="mt-2 min-h-12 w-full rounded-xl border border-[#cfc7bd] bg-white px-4 text-base outline-none focus:border-[#9b472f] focus:ring-2 focus:ring-[#9b472f]/20" /></label>
            <p className="text-xs leading-5 text-[#716b63]">By verifying, you consent to the reminder categories you select. Message and data rates may apply. Reply STOP to opt out at any time.</p>
            <button type="submit" disabled={busy === "start"} className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-[#9f4f39] px-4 text-sm font-bold text-white disabled:opacity-55"><Phone className="size-4" aria-hidden="true" />{busy === "start" ? "Sending…" : "Send verification code"}</button>
          </form>
        )
      ) : (
        <div className="mt-6">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#d8d1c9] bg-white p-4"><div className="flex items-center gap-3"><span className="grid size-10 place-items-center rounded-xl bg-[#e8f2eb] text-[#35614b]"><Phone className="size-5" aria-hidden="true" /></span><div><p className="text-sm font-semibold">Verified phone connected</p><p className="mt-0.5 text-xs text-[#716b63]">The number is intentionally hidden.</p></div></div><label className="flex min-h-11 items-center gap-2 text-sm font-semibold"><input type="checkbox" checked={state.remindersEnabled} disabled={Boolean(busy)} onChange={(event) => void save({ ...state, remindersEnabled: event.target.checked })} className="size-5 accent-[#9f4f39]" />Text reminders on</label></div>
          <fieldset className="mt-5 space-y-3" disabled={Boolean(busy) || !state.remindersEnabled}>
            <legend className="mb-3 flex items-center gap-2 text-sm font-bold"><BellRing className="size-4 text-[#9b472f]" aria-hidden="true" />Choose reminders</legend>
            {labels.map((item) => <label key={item.key} className="flex min-h-14 items-start gap-3 rounded-2xl border border-[#e1dad2] bg-white p-4"><input type="checkbox" checked={state.preferences[item.key]} onChange={(event) => void save({ ...state, preferences: { ...state.preferences, [item.key]: event.target.checked } })} className="mt-0.5 size-5 accent-[#9f4f39]" /><span><span className="block text-sm font-semibold">{item.title}</span><span className="mt-1 block text-xs leading-5 text-[#716b63]">{item.detail}</span></span></label>)}
          </fieldset>
          <div className="mt-5 flex flex-wrap gap-2"><button type="button" disabled={Boolean(busy)} onClick={() => { setState({ ...state, phoneConnected: false }); setVerificationId(""); }} className="min-h-11 rounded-xl border border-[#cfc7bd] bg-white px-4 text-sm font-bold">Replace phone</button><button type="button" disabled={Boolean(busy)} onClick={() => void removePhone()} className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-[#e2b9af] bg-white px-4 text-sm font-bold text-[#8c3527]"><Trash2 className="size-4" aria-hidden="true" />Delete phone</button></div>
        </div>
      )}

      <p className="mt-6 border-t border-[#e2dbd3] pt-4 text-xs leading-5 text-[#716b63]">Quiet hours are 8 PM–8 AM America/Los_Angeles. Read the <Link href="/privacy" className="font-semibold text-[#8c3f2a] underline">Privacy Notice</Link> and <Link href="/terms" className="font-semibold text-[#8c3f2a] underline">Text Reminder Terms</Link>.</p>
    </section>
  );
}
