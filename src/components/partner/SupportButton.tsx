"use client";

import { LoaderCircle, MessageCircle, X } from "lucide-react";
import { FormEvent, useState } from "react";
import { partnerFetch } from "@/lib/partner/client-http";

const fieldClass = "mt-2 min-h-12 w-full rounded-xl border border-[#cfc7bd] bg-white px-4 text-base outline-none focus:border-[#9b472f] focus:ring-2 focus:ring-[#9b472f]/20";

export function SupportButton({ context = "partner", localOnly = false, localOutcome = "success" }: { context?: "partner" | "worship"; localOnly?: boolean; localOutcome?: "success" | "error" } = {}) {
  const [open, setOpen] = useState(false);
  const [category, setCategory] = useState("suggestion");
  const [message, setMessage] = useState("");
  const [worshipReportScope, setWorshipReportScope] = useState("scheduling_ui");
  const [replyContact, setReplyContact] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [sent, setSent] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      if (localOnly && localOutcome === "error") {
        throw new Error("Please try again.");
      }
      if (!localOnly) {
        await partnerFetch("/api/partner/support", {
          method: "POST",
          body: JSON.stringify({
            category,
            message,
            replyContact,
            moduleContext: context,
            worshipReportScope: context === "worship" ? worshipReportScope : null,
          }),
        }, {
          fallbackMessage: "Your message could not be sent.",
          redirectForStepUp: false,
        });
      }
      setSent(true);
      setMessage("");
      setReplyContact("");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Your message could not be sent.");
    } finally {
      setBusy(false);
    }
  }

  return <>
    <button type="button" onClick={() => { setOpen(true); setSent(false); setError(""); }} className="fixed bottom-[5.75rem] right-3 z-[70] grid size-10 place-items-center rounded-full border border-[#d8d3cd] bg-white/95 text-[#4f5961] shadow-[0_5px_16px_rgba(35,43,51,0.14)] backdrop-blur focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#9b472f] focus-visible:ring-offset-2 lg:bottom-4" aria-label="Support" title="Support"><MessageCircle className="size-4" /></button>
    {open && <div className="fixed inset-0 z-[110] grid place-items-end bg-black/35 p-3 sm:place-items-center sm:p-6" role="dialog" aria-modal="true" aria-labelledby="support-title">
      <section className="max-h-[90dvh] w-full max-w-lg overflow-y-auto rounded-[24px] border border-[#ddd6ce] bg-[#fbfbfa] p-5 shadow-2xl sm:p-7">
        <div className="flex items-start justify-between gap-4"><div><p className="text-sm font-semibold text-[#9b472f]">Support</p><h2 id="support-title" className="mt-1 text-2xl font-semibold">Message support</h2><p className="mt-2 text-sm leading-6 text-[#716b63]">Send a suggestion, report an error, or ask for account help.</p></div><button type="button" onClick={() => setOpen(false)} className="grid size-11 shrink-0 place-items-center rounded-xl border border-[#ddd6ce] bg-white" aria-label="Close support"><X className="size-5" /></button></div>
        {sent ? <div className="mt-6 rounded-2xl border border-emerald-200 bg-emerald-50 p-5"><p className="font-semibold text-emerald-950">{localOnly ? "Test message saved in this browser." : "Your message was sent."}</p><p className="mt-2 text-sm leading-6 text-emerald-900">{localOnly ? "No coordinator, administrator, or support inbox was contacted." : "An administrator can track it in the private support inbox."}</p><button type="button" onClick={() => setOpen(false)} className="mt-4 min-h-12 rounded-xl bg-[#303941] px-5 font-semibold text-white">Done</button></div> : <form onSubmit={submit} className="mt-6 space-y-4">
          {context === "worship" && <label className="block text-sm font-semibold">Who should receive this?<select value={worshipReportScope} onChange={(event) => setWorshipReportScope(event.target.value)} className={fieldClass}><option value="scheduling_ui">Worship scheduling or app help</option><option value="account_privacy_security">Account, privacy, or security</option></select><span className="mt-2 block font-normal text-[#716b63]">Scheduling and app reports go to administrators and your department coordinators. Account, privacy, and security reports go only to administrators.</span></label>}
          <label className="block text-sm font-semibold">Type<select value={category} onChange={(event) => setCategory(event.target.value)} className={fieldClass}><option value="suggestion">Suggestion</option><option value="error">Error</option><option value="account_help">Account help</option><option value="other">Other</option></select></label>
          <label className="block text-sm font-semibold">Message<textarea required minLength={3} maxLength={4000} rows={5} value={message} onChange={(event) => setMessage(event.target.value)} className={`${fieldClass} py-3`} /></label>
          <label className="block text-sm font-semibold">Email or phone for a reply (optional)<input value={replyContact} maxLength={320} onChange={(event) => setReplyContact(event.target.value)} className={fieldClass} /></label>
          {error && <p role="alert" className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-900">{error}</p>}
          <button disabled={busy || message.trim().length < 3} className="flex min-h-12 w-full items-center justify-center gap-2 rounded-xl bg-[#9b472f] px-4 font-semibold text-white disabled:opacity-60">{busy && <LoaderCircle className="size-4 animate-spin" />}{busy ? "Sending message…" : "Send message"}</button>
        </form>}
      </section>
    </div>}
  </>;
}
