"use client";

import { KeyRound, LogOut, ScanFace, ShieldCheck, UserRound } from "lucide-react";
import { startRegistration } from "@simplewebauthn/browser";
import { FormEvent, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { TextingSettings } from "@/components/partner/TextingSettings";

type MemberTitle = "pastor" | "elder" | "missionary" | "deacon" | "brother" | "sister";
type MeResponse = {
  user: { displayName: string; memberTitle?: MemberTitle | null; language?: string };
  memberships: Array<{ id: string; role: string; ageGroupId: string | null; groupId: string | null; unitId: string | null }>;
  scopes: { isAppAdmin: boolean };
};
const TITLE_LABELS: Record<MemberTitle, string> = { pastor: "Pastor", elder: "Elder", missionary: "Missionary", deacon: "Deacon", brother: "Brother", sister: "Sister" };

export default function PartnerProfilePage() {
  const router = useRouter();
  const [me, setMe] = useState<MeResponse | null>(null);
  const [hasPin, setHasPin] = useState(false);
  const [pin, setPin] = useState("");
  const [confirmPin, setConfirmPin] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    Promise.all([
      fetch("/api/partner/me", { cache: "no-store" }),
      fetch("/api/partner/auth/pin/status", { cache: "no-store" }),
    ]).then(async ([meResponse, pinResponse]) => {
      if (meResponse.status === 401) {
        router.replace("/partner/access");
        return;
      }
      const meData = await meResponse.json();
      const pinData = await pinResponse.json().catch(() => null);
      if (!meResponse.ok) throw new Error(meData?.error?.message ?? "Your profile could not be loaded.");
      setMe(meData);
      setHasPin(Boolean(pinData?.hasPin));
    }).catch((reason) => setError(reason instanceof Error ? reason.message : "Your profile could not be loaded.")).finally(() => setLoading(false));
  }, [router]);

  async function savePin(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const response = await fetch("/api/partner/auth/pin/setup", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ pin, confirmPin }) });
      const data = await response.json().catch(() => null);
      if (!response.ok) throw new Error(data?.error?.message ?? "Your PIN could not be saved.");
      setHasPin(true);
      setPin("");
      setConfirmPin("");
      setMessage("Your personal PIN is ready.");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Your PIN could not be saved.");
    } finally {
      setBusy(false);
    }
  }

  async function addPasskey() {
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const enrollmentResponse = await fetch("/api/partner/auth/passkeys/enroll", { method: "POST" });
      const enrollment = await enrollmentResponse.json().catch(() => null);
      if (!enrollmentResponse.ok) throw new Error(enrollment?.error?.message ?? "Face ID/fingerprint setup could not start.");
      const optionsResponse = await fetch("/api/partner/auth/passkeys/register/options", { method: "POST" });
      const options = await optionsResponse.json().catch(() => null);
      if (!optionsResponse.ok) throw new Error(options?.error?.message ?? "Face ID/fingerprint setup could not start.");
      const credential = await startRegistration({ optionsJSON: options });
      const verifyResponse = await fetch("/api/partner/auth/passkeys/register/verify", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ challenge: options.challenge, response: credential }) });
      const verified = await verifyResponse.json().catch(() => null);
      if (!verifyResponse.ok) throw new Error(verified?.error?.message ?? "Face ID/fingerprint could not be added.");
      setMessage("Face ID/fingerprint was added. Your PIN still works.");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Face ID/fingerprint setup did not finish. Your PIN still works.");
    } finally {
      setBusy(false);
    }
  }

  async function signOut() {
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/partner/auth/logout", { method: "POST" });
      if (!response.ok) throw new Error("Sign out could not be completed.");
      router.replace("/partner/access");
      router.refresh();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Sign out could not be completed.");
      setBusy(false);
    }
  }

  if (loading) return <div className="mx-auto max-w-2xl animate-pulse space-y-4"><div className="h-8 w-48 rounded-lg bg-[#e4ded7]" /><div className="h-48 rounded-3xl bg-[#e9e4de]" /></div>;
  const titledName = me?.user.memberTitle ? `${TITLE_LABELS[me.user.memberTitle]} ${me.user.displayName}` : me?.user.displayName;

  return <div className="mx-auto max-w-2xl space-y-6"><header><p className="text-sm font-semibold text-[#9b472f]">Account</p><h1 className="mt-1 text-3xl font-semibold">Your profile</h1></header>{error && <p role="alert" className="rounded-xl border border-[#e5b8ae] bg-[#fff1ee] px-4 py-3 text-sm text-[#862f22]">{error}</p>}{message && <p role="status" className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-900">{message}</p>}{me && <section className="rounded-[24px] border border-[#ddd6ce] bg-[#fbfbfa] p-6 sm:p-8"><div className="flex items-center gap-4"><span className="grid size-14 place-items-center rounded-2xl bg-[#eee2db] text-[#97442f]"><UserRound className="size-7" /></span><div><h2 className="text-xl font-semibold">{titledName}</h2><p className={`mt-1 text-sm ${me.user.memberTitle ? "text-[#716b63]" : "font-semibold text-amber-700"}`}>{me.user.memberTitle ? (me.scopes.isAppAdmin ? "App admin" : formatRole(me.memberships[0]?.role)) : "Title needed · ask an authorized leader to update it"}</p></div></div><div className="mt-7 rounded-2xl border border-[#ddd6ce] bg-white p-4"><p className="flex items-center gap-2 text-sm font-semibold"><ShieldCheck className="size-4 text-[#35614b]" />Private visibility</p><p className="mt-2 text-sm leading-6 text-[#716b63]">You only see the roster and schedule allowed by your placement and leadership scope.</p></div><form onSubmit={savePin} className="mt-6 rounded-2xl border border-[#ddd6ce] bg-white p-4"><p className="flex items-center gap-2 text-sm font-semibold"><KeyRound className="size-4 text-[#9b472f]" />{hasPin ? "Change personal PIN" : "Create personal PIN"}</p><p className="mt-1 text-xs leading-5 text-[#716b63]">Use six digits that are not a simple sequence or all the same number.</p><div className="mt-4 grid gap-3 sm:grid-cols-2"><label className="text-sm font-semibold">New PIN<input required inputMode="numeric" pattern="[0-9]{6}" maxLength={6} value={pin} onChange={(event) => setPin(event.target.value.replace(/\D/g, "").slice(0, 6))} className="mt-2 min-h-12 w-full rounded-xl border border-[#cfc7bd] px-4 tracking-[0.25em]" /></label><label className="text-sm font-semibold">Confirm PIN<input required inputMode="numeric" pattern="[0-9]{6}" maxLength={6} value={confirmPin} onChange={(event) => setConfirmPin(event.target.value.replace(/\D/g, "").slice(0, 6))} className="mt-2 min-h-12 w-full rounded-xl border border-[#cfc7bd] px-4 tracking-[0.25em]" /></label></div><button disabled={busy || pin.length !== 6 || confirmPin.length !== 6} className="mt-4 min-h-12 w-full rounded-xl bg-[#9b472f] px-4 font-semibold text-white disabled:opacity-60">{busy ? "Saving…" : "Save personal PIN"}</button></form><button type="button" onClick={() => void addPasskey()} disabled={busy || !hasPin} className="mt-4 flex min-h-12 w-full items-center justify-center gap-2 rounded-xl border border-[#cfc7bd] bg-white px-4 font-semibold disabled:opacity-60"><ScanFace className="size-4" />Add Face ID or fingerprint</button><button type="button" onClick={() => void signOut()} disabled={busy} className="mt-3 flex min-h-12 w-full items-center justify-center gap-2 rounded-xl border border-[#cfc7bd] bg-white px-4 font-semibold"><LogOut className="size-4" />Sign out</button></section>}{me && <TextingSettings />}</div>;
}

function formatRole(role?: string) {
  if (!role) return "Member";
  return role.replaceAll("_", " ").replace(/\b\w/g, (letter) => letter.toUpperCase());
}
