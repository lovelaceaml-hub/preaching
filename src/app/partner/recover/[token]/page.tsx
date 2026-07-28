"use client";

import { KeyRound, LoaderCircle, ShieldCheck } from "lucide-react";
import { FormEvent, use, useState } from "react";
import { useRouter } from "next/navigation";

export default function RecoverPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = use(params);
  const router = useRouter();
  const [ready, setReady] = useState(false);
  const [pin, setPin] = useState("");
  const [confirmPin, setConfirmPin] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function acceptRecovery() {
    setBusy(true);
    setError("");
    try {
      const response = await fetch(
        `/api/partner/recovery/${encodeURIComponent(token)}/accept`,
        { method: "POST" },
      );
      const data = await response.json().catch(() => null);
      if (!response.ok) {
        throw new Error(data?.error?.message ?? "This recovery link is unavailable.");
      }
      setReady(true);
    } catch (reason) {
      setError(
        reason instanceof Error
          ? reason.message
          : "This recovery link is unavailable.",
      );
    } finally {
      setBusy(false);
    }
  }

  async function recover(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/partner/auth/pin/setup", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ pin, confirmPin }),
      });
      const data = await response.json().catch(() => null);
      if (!response.ok) {
        throw new Error(data?.error?.message ?? "Your new PIN could not be saved.");
      }
      router.replace("/partner/me");
      router.refresh();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Recovery did not finish.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mx-auto max-w-lg py-10 sm:py-20">
      <section className="rounded-[28px] border border-[#ddd6ce] bg-[#fbfbfa] p-7 shadow-[0_16px_50px_rgba(74,62,50,0.08)] sm:p-9">
        <div className="grid size-12 place-items-center rounded-2xl bg-[#e5eee9] text-[#35614b]">
          <KeyRound className="size-6" />
        </div>
        <p className="mt-5 text-sm font-semibold text-[#9b472f]">
          15-minute secure recovery
        </p>
        <h1 className="mt-1 text-3xl font-semibold">Reset your personal PIN</h1>
        <p className="mt-3 text-sm leading-6 text-[#716b63]">
          Saving the new PIN signs out old sessions and removes old Face ID/fingerprint
          sign-ins. You can add a fresh one afterward.
        </p>

        {error && (
          <p
            role="alert"
            className="mt-5 rounded-xl border border-[#e5b8ae] bg-[#fff1ee] px-4 py-3 text-sm text-[#862f22]"
          >
            {error}
          </p>
        )}

        {!ready && (
          <button
            type="button"
            disabled={busy}
            onClick={() => void acceptRecovery()}
            className="mt-6 flex min-h-12 w-full items-center justify-center gap-2 rounded-xl bg-[#9b472f] px-4 font-semibold text-white disabled:opacity-60"
          >
            {busy ? (
              <LoaderCircle className="size-4 animate-spin" />
            ) : (
              <ShieldCheck className="size-4" />
            )}
            {busy ? "Checking link…" : "Continue secure recovery"}
          </button>
        )}

        {ready && (
          <form onSubmit={recover} className="mt-6 space-y-4">
            <label className="block text-sm font-semibold">
              New six-digit PIN
              <input
                required
                inputMode="numeric"
                pattern="[0-9]{6}"
                maxLength={6}
                value={pin}
                onChange={(event) =>
                  setPin(event.target.value.replace(/\D/g, "").slice(0, 6))
                }
                className="mt-2 min-h-12 w-full rounded-xl border border-[#cfc7bd] bg-white px-4 text-base tracking-[0.25em]"
              />
            </label>
            <label className="block text-sm font-semibold">
              Confirm new PIN
              <input
                required
                inputMode="numeric"
                pattern="[0-9]{6}"
                maxLength={6}
                value={confirmPin}
                onChange={(event) =>
                  setConfirmPin(event.target.value.replace(/\D/g, "").slice(0, 6))
                }
                className="mt-2 min-h-12 w-full rounded-xl border border-[#cfc7bd] bg-white px-4 text-base tracking-[0.25em]"
              />
            </label>
            <button
              disabled={busy || pin.length !== 6 || confirmPin.length !== 6}
              className="flex min-h-12 w-full items-center justify-center gap-2 rounded-xl bg-[#9b472f] px-4 font-semibold text-white disabled:opacity-60"
            >
              <ShieldCheck className="size-4" />
              {busy ? "Saving new PIN…" : "Save new PIN"}
            </button>
          </form>
        )}
      </section>
    </div>
  );
}
