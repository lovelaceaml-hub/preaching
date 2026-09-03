"use client";

import { History, LogOut, Settings2, ShieldCheck, UserRound } from "lucide-react";
import { FormEvent, useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import Link from "next/link";
import { AccountEmailSettings } from "@/components/partner/AccountEmailSettings";
import { MemberActivityFacadeView, MemberModuleAccessFacadeView } from "@/components/MemberActivityPanel";
import { PartnerHttpError, partnerFetch } from "@/lib/partner/client-http";
import { signInPathFor, validatedMemberView } from "@/lib/partner/navigation";
import { USERNAME_INPUT_PATTERN } from "@/lib/partner/usernames";

type MemberTitle = "pastor" | "elder" | "missionary" | "deacon" | "brother" | "sister";
type MeResponse = {
  user: { displayName: string; username?: string | null; memberTitle?: MemberTitle | null; language?: string };
  memberships: Array<{ id: string; role: string; ageGroupId: string | null; groupId: string | null; unitId: string | null }>;
  scopes: { isAppAdmin: boolean; managedGroupIds?: string[]; managedUnitIds?: string[]; companionEnabled?: boolean };
};
const TITLE_LABELS: Record<MemberTitle, string> = { pastor: "Pastor", elder: "Elder", missionary: "Missionary", deacon: "Deacon", brother: "Brother", sister: "Sister" };

export default function MemberAccountPage() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const [me, setMe] = useState<MeResponse | null>(null);
  const [username, setUsername] = useState("");
  const [loading, setLoading] = useState(true);
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);

  const view = validatedMemberView(searchParams.get("view"));

  useEffect(() => {
    partnerFetch<MeResponse>("/api/partner/me", {}, { fallbackMessage: "Your profile could not be loaded." }).then((meData) => {
      setMe(meData);
      setUsername(meData.user.username ?? "");
    }).catch((reason) => {
      if (reason instanceof PartnerHttpError && reason.status === 401) {
        router.replace(signInPathFor("/me"));
        return;
      }
      setError(reason instanceof Error ? reason.message : "Your profile could not be loaded.");
    }).finally(() => setLoading(false));
  }, [loadAttempt, router]);

  if (view === "module-access") {
    return <MemberModuleAccessFacadeView backHref="/me" asMain={false} />;
  }
  if (view === "activity") {
    return <MemberActivityFacadeView backHref="/me" asMain={false} />;
  }

  async function saveUsername(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const result = await partnerFetch<{ username: string }>("/api/partner/auth/username", {
        method: "PUT",
        body: JSON.stringify({ username }),
      }, { fallbackMessage: "Your username could not be saved." });
      setMe((current) => current ? { ...current, user: { ...current.user, username: result.username } } : current);
      setUsername(result.username);
      setMessage("Your username is ready. Use it with your password when you sign in.");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Your username could not be saved.");
    } finally {
      setBusy(false);
    }
  }

  async function signOut() {
    setBusy(true);
    setError("");
    try {
      await partnerFetch("/api/partner/auth/logout", { method: "POST" }, {
        fallbackMessage: "Sign out could not be completed.",
      });
      router.replace("/signin");
      router.refresh();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Sign out could not be completed.");
      setBusy(false);
    }
  }

  if (loading) return <div className="mx-auto max-w-2xl space-y-6"><header><p className="text-sm font-semibold text-[#9b472f]">Account</p><h1 className="mt-1 text-3xl font-semibold">Your account</h1></header><div className="animate-pulse space-y-4"><div className="h-8 w-48 rounded-lg bg-[#e4ded7]" /><div className="h-48 rounded-3xl bg-[#e9e4de]" /></div></div>;
  const titledName = me?.user.memberTitle ? `${TITLE_LABELS[me.user.memberTitle]} ${me.user.displayName}` : me?.user.displayName;
  const canManage = Boolean(
    me?.scopes.isAppAdmin ||
    me?.scopes.managedGroupIds?.length ||
    me?.scopes.managedUnitIds?.length,
  );

  return <div className="mx-auto max-w-2xl space-y-6"><header><p className="text-sm font-semibold text-[#9b472f]">Account</p><h1 className="mt-1 text-3xl font-semibold">Your account</h1></header>{error && <div role="alert" className="rounded-xl border border-[#e5b8ae] bg-[#fff1ee] px-4 py-3 text-sm text-[#862f22]"><p>{error}</p>{!me && <button type="button" onClick={() => { setError(""); setLoading(true); setLoadAttempt((value) => value + 1); }} className="mt-3 min-h-10 rounded-xl bg-[#862f22] px-3 font-semibold text-white">Try again</button>}</div>}{message && <p role="status" className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-900">{message}</p>}{me && <section className="rounded-[24px] border border-[#ddd6ce] bg-[#fbfbfa] p-6 sm:p-8"><div className="flex items-center gap-4"><span className="grid size-14 place-items-center rounded-2xl bg-[#eee2db] text-[#97442f]"><UserRound className="size-7" /></span><div><h2 className="text-xl font-semibold">{titledName}</h2><p className={`mt-1 text-sm ${me.user.memberTitle ? "text-[#716b63]" : "font-semibold text-amber-700"}`}>{me.user.memberTitle ? (me.scopes.isAppAdmin ? "App admin" : formatRole(me.memberships[0]?.role)) : "Title needed · ask an authorized leader to update it"}</p></div></div><form onSubmit={saveUsername} className={`mt-7 rounded-2xl border p-4 ${me.user.username ? "border-[#ddd6ce] bg-white" : "border-amber-300 bg-amber-50"}`}><p className="text-sm font-semibold">{me.user.username ? "Username" : "Choose your username to continue"}</p><p className="mt-1 text-xs leading-5 text-[#716b63]">Use 3-30 letters, numbers, periods, underscores, or hyphens.</p><div className="mt-3 flex flex-col gap-2 sm:flex-row"><input required minLength={3} maxLength={30} pattern={USERNAME_INPUT_PATTERN} autoComplete="username" value={username} onChange={(event) => setUsername(event.target.value)} className="min-h-12 flex-1 rounded-xl border border-[#cfc7bd] px-4" /><button disabled={busy || username.length < 3} className="min-h-12 rounded-xl bg-[#303941] px-5 font-semibold text-white disabled:opacity-60">{busy ? "Saving…" : me.user.username ? "Change username" : "Save username"}</button></div></form><div className="mt-6 rounded-2xl border border-[#ddd6ce] bg-white p-4"><p className="flex items-center gap-2 text-sm font-semibold"><ShieldCheck className="size-4 text-[#35614b]" />Private visibility</p><p className="mt-2 text-sm leading-6 text-[#716b63]">Schedule visibility follows your placement and authorized role.</p></div><button type="button" onClick={() => void signOut()} disabled={busy} className="mt-3 flex min-h-12 w-full items-center justify-center gap-2 rounded-xl border border-[#cfc7bd] bg-white px-4 font-semibold"><LogOut className="size-4" />Sign out</button></section>}{canManage && <Link href="/manage" className="flex min-h-16 items-center gap-3 rounded-[24px] border border-[#ddd6ce] bg-[#fbfbfa] px-5 font-semibold"><span className="grid size-10 place-items-center rounded-2xl bg-[#eee2db] text-[#97442f]"><Settings2 className="size-5" /></span><span><span className="block">Administrator</span><span className="mt-0.5 block text-xs font-normal text-[#716b63]">People, invitations, structure, and support</span></span></Link>}{me && <div className="grid gap-3 sm:grid-cols-2"><Link href="/me?view=activity" className="flex min-h-14 items-center gap-3 rounded-2xl border border-[#ddd6ce] bg-[#fbfbfa] px-4 font-semibold text-[#27343d]"><span className="grid size-10 place-items-center rounded-xl bg-[#eee2db] text-[#97442f]"><History className="size-5" aria-hidden="true" /></span><span><span className="block text-sm">Support activity</span><span className="mt-0.5 block text-xs font-normal text-[#716b63]">Review session history</span></span></Link><Link href="/me?view=module-access" className="flex min-h-14 items-center gap-3 rounded-2xl border border-[#ddd6ce] bg-[#fbfbfa] px-4 font-semibold text-[#27343d]"><span className="grid size-10 place-items-center rounded-xl bg-[#e4efea] text-[#347e72]"><ShieldCheck className="size-5" aria-hidden="true" /></span><span><span className="block text-sm">Module access</span><span className="mt-0.5 block text-xs font-normal text-[#716b63]">Explanation and rules</span></span></Link></div>}{me && <AccountEmailSettings />}</div>;
}

function formatRole(role?: string) {
  if (!role) return "Member";
  return role.replaceAll("_", " ").replace(/\b\w/g, (letter) => letter.toUpperCase());
}
