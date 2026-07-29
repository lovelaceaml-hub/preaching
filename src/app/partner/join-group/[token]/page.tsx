"use client";

import { Check, UsersRound } from "lucide-react";
import { useParams, useRouter } from "next/navigation";
import { FormEvent, useEffect, useState } from "react";
import { partnerFetch } from "@/lib/partner/client-http";

type Preview = {
  ageGroupName: string;
  groupName: string;
  unitName: string | null;
};

export default function ReusableGroupJoinPage() {
  const params = useParams<{ token: string }>();
  const router = useRouter();
  const [preview, setPreview] = useState<Preview | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    partnerFetch<Preview>(
      `/api/partner/group-join-links/${encodeURIComponent(params.token)}`,
      undefined,
      { fallbackMessage: "This group join link is unavailable." },
    ).then(setPreview).catch((reason) => {
      setError(reason instanceof Error ? reason.message : "This group join link is unavailable.");
    });
  }, [params.token]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setBusy(true);
    setError("");
    try {
      const result = await partnerFetch<{ receiptPath: string }>(
        `/api/partner/group-join-links/${encodeURIComponent(params.token)}`,
        {
          method: "POST",
          body: JSON.stringify({
            name: form.get("name"),
            title: form.get("title"),
          }),
        },
        { fallbackMessage: "Your join request could not be sent." },
      );
      router.push(result.receiptPath);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Your join request could not be sent.");
      setBusy(false);
    }
  }

  return (
    <main className="grid min-h-dvh place-items-center bg-[var(--pp-canvas)] px-5 py-10">
      <section className="w-full max-w-lg rounded-[28px] border border-[var(--pp-line)] bg-[var(--pp-surface)] p-6 shadow-sm sm:p-8">
        <span className="grid size-12 place-items-center rounded-2xl bg-[var(--pp-accent-tint)] text-[var(--pp-accent-deep)]"><UsersRound className="size-6" /></span>
        <p className="mt-5 text-xs font-bold uppercase tracking-[0.14em] text-[var(--pp-accent-deep)]">Reusable member link</p>
        <h1 className="mt-1 text-3xl font-bold tracking-[-0.04em]">Request to join the group</h1>
        {preview && <p className="mt-3 text-sm leading-6 text-[var(--pp-ink-soft)]">{preview.ageGroupName} · {preview.groupName}{preview.unitName ? ` · ${preview.unitName}` : ""}. A group or unit leader approves each person before account setup.</p>}
        {error && <p role="alert" className="mt-4 rounded-2xl border border-[var(--pp-danger-line)] bg-[var(--pp-danger-bg)] p-4 text-sm text-[var(--pp-danger)]">{error}</p>}
        {preview && <form onSubmit={submit} className="mt-6 grid gap-4">
          <label className="text-sm font-bold">Full name<input name="name" required minLength={2} maxLength={80} autoComplete="name" className="mt-2 min-h-12 w-full rounded-xl border border-[var(--pp-line)] bg-white px-4" /></label>
          <label className="text-sm font-bold">Title<select name="title" required defaultValue="" className="mt-2 min-h-12 w-full rounded-xl border border-[var(--pp-line)] bg-white px-4"><option value="" disabled>Choose title</option><option value="pastor">Pastor</option><option value="elder">Elder</option><option value="missionary">Missionary</option><option value="deacon">Deacon</option><option value="brother">Brother</option><option value="sister">Sister</option></select></label>
          <button disabled={busy} className="inline-flex min-h-12 items-center justify-center gap-2 rounded-xl bg-[var(--pp-accent-strong)] px-5 font-bold text-white disabled:opacity-55"><Check className="size-4" />{busy ? "Sending…" : "Send join request"}</button>
        </form>}
      </section>
    </main>
  );
}
