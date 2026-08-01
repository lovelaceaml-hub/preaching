"use client";

import { ArrowRight, KeyRound, LoaderCircle } from "lucide-react";
import Link from "next/link";
import { FormEvent, useState } from "react";
import { useRouter } from "next/navigation";

import { partnerFetch } from "@/lib/partner/client-http";

export default function TemporaryWorshipAdminAccessPage() {
  const router = useRouter();
  const [pin, setPin] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function unlock(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      await partnerFetch("/api/worship/temporary-admin-access", {
        method: "POST",
        body: JSON.stringify({ pin }),
      }, {
        fallbackMessage: "Temporary admin access could not be opened.",
        redirectForStepUp: false,
      });
      router.replace("/worship");
      router.refresh();
    } catch (reason) {
      setError(
        reason instanceof Error
          ? reason.message
          : "Temporary admin access could not be opened.",
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="grid min-h-screen place-items-center bg-[#f4f1eb] px-5 py-8 text-[#27343d]">
      <section className="w-full max-w-md rounded-[28px] border border-[#d7d0c5] bg-[#fffdf9] p-7 shadow-[0_16px_50px_rgba(74,62,50,0.08)] sm:p-9">
        <Link href="/worship" className="text-sm font-semibold text-[#7f3929] underline underline-offset-4">
          Back to the public schedule
        </Link>
        <div className="mt-7 grid size-12 place-items-center rounded-2xl bg-[#ebe3d8] text-[#7f3929]">
          <KeyRound className="size-6" aria-hidden="true" />
        </div>
        <p className="mt-5 text-sm font-semibold uppercase tracking-[0.14em] text-[#8c4a37]">
          Temporary launch access
        </p>
        <h1 className="mt-2 text-3xl font-semibold tracking-[-0.03em]">
          Admin access
        </h1>
        <p className="mt-3 text-sm leading-6 text-[#606861]">
          Enter the temporary administrator PIN to manage Worship Duty. This access expires automatically after 12 hours.
        </p>
        <form className="mt-7" onSubmit={unlock}>
          <label className="block text-sm font-semibold">
            Admin PIN
            <input
              required
              autoFocus
              inputMode="numeric"
              pattern="[0-9]{4,12}"
              maxLength={12}
              value={pin}
              onChange={(event) => setPin(event.target.value.replace(/\D/g, "").slice(0, 12))}
              className="mt-2 min-h-12 w-full rounded-xl border border-[#cfc7bd] bg-white px-4 text-base tracking-[0.35em] outline-none focus:border-[#9b472f] focus:ring-2 focus:ring-[#9b472f]/20"
              placeholder="••••"
            />
          </label>
          {error ? <p role="alert" className="mt-4 rounded-xl border border-[#e5b8ae] bg-[#fff1ee] px-4 py-3 text-sm font-medium text-[#862f22]">{error}</p> : null}
          <button
            disabled={busy || pin.length < 4}
            className="mt-5 flex min-h-12 w-full items-center justify-center gap-2 rounded-xl bg-[#7f3929] px-4 font-semibold text-white hover:bg-[#692d20] disabled:opacity-60"
          >
            {busy ? <LoaderCircle className="size-4 animate-spin" aria-hidden="true" /> : null}
            {busy ? "Opening…" : "Open Worship admin"}
            {!busy ? <ArrowRight className="size-4" aria-hidden="true" /> : null}
          </button>
        </form>
      </section>
    </main>
  );
}
