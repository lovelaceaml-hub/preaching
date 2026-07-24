"use client";

import { startRegistration } from "@simplewebauthn/browser";
import { KeyRound, ShieldCheck } from "lucide-react";
import { use, useState } from "react";
import { useRouter } from "next/navigation";

export default function RecoverPage({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  const { token } = use(params);
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function recover() {
    setBusy(true);
    setError("");
    try {
      const acceptedResponse = await fetch(
        `/api/partner/recovery/${encodeURIComponent(token)}/accept`,
        { method: "POST" },
      );
      const accepted = await acceptedResponse.json().catch(() => null);
      if (!acceptedResponse.ok) {
        throw new Error(accepted?.error?.message ?? "This recovery link is unavailable.");
      }
      const optionsResponse = await fetch("/api/partner/auth/passkeys/register/options", {
        method: "POST",
      });
      const options = await optionsResponse.json().catch(() => null);
      if (!optionsResponse.ok) {
        throw new Error(options?.error?.message ?? "Secure setup could not start.");
      }
      const credential = await startRegistration({ optionsJSON: options });
      const verifyResponse = await fetch("/api/partner/auth/passkeys/register/verify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ challenge: options.challenge, response: credential }),
      });
      const verified = await verifyResponse.json().catch(() => null);
      if (!verifyResponse.ok) {
        throw new Error(verified?.error?.message ?? "The new passkey could not be verified.");
      }
      router.replace("/partner");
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
          <KeyRound className="size-6" aria-hidden="true" />
        </div>
        <p className="mt-5 text-sm font-semibold text-[#9b472f]">15-minute secure recovery</p>
        <h1 className="mt-1 text-3xl font-semibold tracking-[-0.03em]">Replace your passkey</h1>
        <p className="mt-3 text-sm leading-6 text-[#716b63]">
          Continue on your own device. Your previous passkeys and sessions will be revoked after the new passkey is verified.
        </p>
        {error && <p role="alert" className="mt-5 rounded-xl border border-[#e5b8ae] bg-[#fff1ee] px-4 py-3 text-sm font-medium text-[#862f22]">{error}</p>}
        <button type="button" onClick={() => void recover()} disabled={busy} className="mt-7 flex min-h-12 w-full items-center justify-center gap-2 rounded-xl bg-[#9b472f] px-4 font-semibold text-white hover:bg-[#823923] disabled:opacity-60">
          <ShieldCheck className="size-4" aria-hidden="true" />
          {busy ? "Replacing passkey…" : "Continue secure recovery"}
        </button>
      </section>
    </div>
  );
}
