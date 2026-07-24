"use client";

import { LogOut, ShieldCheck, UserRound } from "lucide-react";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { TextingSettings } from "@/components/partner/TextingSettings";

type MeResponse = {
  user: { displayName: string; language?: string };
  memberships: Array<{
    id: number;
    role: string;
    ageGroupId: number | null;
    groupId: number | null;
    unitId: number | null;
  }>;
  scopes: { isAppAdmin: boolean };
};

export default function PartnerProfilePage() {
  const router = useRouter();
  const [me, setMe] = useState<MeResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [signingOut, setSigningOut] = useState(false);

  useEffect(() => {
    fetch("/api/partner/me", { cache: "no-store" })
      .then(async (response) => {
        if (response.status === 401) {
          router.replace("/partner/access");
          return null;
        }
        const data = await response.json();
        if (!response.ok) throw new Error(data?.error?.message ?? "Your profile could not be loaded.");
        return data;
      })
      .then((data) => setMe(data))
      .catch((reason) => setError(reason instanceof Error ? reason.message : "Your profile could not be loaded."))
      .finally(() => setLoading(false));
  }, [router]);

  async function signOut() {
    setSigningOut(true);
    setError("");
    try {
      const response = await fetch("/api/partner/auth/logout", { method: "POST" });
      if (!response.ok) throw new Error("Sign out could not be completed.");
      router.replace("/partner/access");
      router.refresh();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Sign out could not be completed.");
      setSigningOut(false);
    }
  }

  if (loading) {
    return <div className="mx-auto max-w-2xl animate-pulse space-y-4"><div className="h-8 w-48 rounded-lg bg-[#e4ded7]" /><div className="h-48 rounded-3xl bg-[#e9e4de]" /></div>;
  }

  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <header>
        <p className="text-sm font-semibold text-[#9b472f]">Account</p>
        <h1 className="mt-1 text-3xl font-semibold tracking-[-0.03em]">Your profile</h1>
      </header>

      {error && <p role="alert" className="rounded-xl border border-[#e5b8ae] bg-[#fff1ee] px-4 py-3 text-sm font-medium text-[#862f22]">{error}</p>}

      {me && (
        <section className="rounded-[24px] border border-[#ddd6ce] bg-[#fbfbfa] p-6 sm:p-8">
          <div className="flex items-center gap-4">
            <span className="grid size-14 place-items-center rounded-2xl bg-[#eee2db] text-[#97442f]"><UserRound className="size-7" aria-hidden="true" /></span>
            <div><h2 className="text-xl font-semibold">{me.user.displayName}</h2><p className="mt-1 text-sm text-[#716b63]">{me.scopes.isAppAdmin ? "App admin" : formatRole(me.memberships[0]?.role)}</p></div>
          </div>

          <div className="mt-7 rounded-2xl border border-[#ddd6ce] bg-white p-4">
            <p className="flex items-center gap-2 text-sm font-semibold"><ShieldCheck className="size-4 text-[#35614b]" aria-hidden="true" />Private visibility</p>
            <p className="mt-2 text-sm leading-6 text-[#716b63]">You only see the roster and preaching schedule allowed by your assigned age group and leadership scope.</p>
          </div>

          <button type="button" onClick={signOut} disabled={signingOut} className="mt-7 flex min-h-12 w-full items-center justify-center gap-2 rounded-xl border border-[#cfc7bd] bg-white px-4 font-semibold text-[#514c46] hover:border-[#a84f35] hover:text-[#8c3f2a] disabled:opacity-60">
            <LogOut className="size-4" aria-hidden="true" />
            {signingOut ? "Signing out…" : "Sign out"}
          </button>
        </section>
      )}
      {me && <TextingSettings />}
    </div>
  );
}

function formatRole(role?: string) {
  if (!role) return "Member";
  return role.replaceAll("_", " ").replace(/\b\w/g, (letter) => letter.toUpperCase());
}
