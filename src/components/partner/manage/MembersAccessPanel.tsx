"use client";

import { LoaderCircle, Mail, ShieldCheck, UserCog } from "lucide-react";
import { useEffect, useState, type FormEvent } from "react";
import { partnerFetch } from "@/lib/partner/client-http";
import { buttonPrimary, buttonSecondary, Feedback, fieldClass, Modal } from "./ui";

type ModuleName = "worship" | "rooms";

type GrantRecord = {
  id: string;
  startedAt: string;
  grantReason: string | null;
};

type AccessMember = {
  id: string;
  displayName: string;
  role: string | null;
  placementLabel: string;
  isAppAdmin: boolean;
  emailMasked: string | null;
  emailVerified: boolean;
  grants: Record<ModuleName, GrantRecord | null>;
};

type AccessResponse = {
  viewerUserId: string;
  members: AccessMember[];
};

type GrantChange = {
  userId: string;
  module: ModuleName;
  enabled: boolean;
  changed: boolean;
  grant: GrantRecord | null;
};

const MODULES: Array<{ id: ModuleName; label: string; description: string }> = [
  { id: "worship", label: "Worship Duty", description: "Duties, swaps, and reminders" },
  { id: "rooms", label: "Study Rooms", description: "Read-only room schedule" },
];

function roleLabel(member: AccessMember): string {
  if (member.isAppAdmin) return "App admin";
  if (!member.role) return "Account only";
  return member.role.replaceAll("_", " ").replace(/\b\w/g, (letter) => letter.toUpperCase());
}

function dateLabel(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? ""
    : new Intl.DateTimeFormat("en", { month: "short", day: "numeric", year: "numeric" }).format(date);
}

export function MembersAccessPanel() {
  const [data, setData] = useState<AccessResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [grantTarget, setGrantTarget] = useState<{ member: AccessMember; module: ModuleName; enabled: boolean } | null>(null);
  const [grantReason, setGrantReason] = useState("");
  const [grantBusy, setGrantBusy] = useState(false);
  const [selectedAdminId, setSelectedAdminId] = useState("");
  const [recoveryEmail, setRecoveryEmail] = useState("");
  const [recoveryBusy, setRecoveryBusy] = useState(false);

  async function load() {
    setLoading(true);
    setError("");
    try {
      setData(await partnerFetch<AccessResponse>("/api/partner/module-grants", {}, {
        fallbackMessage: "Members and access could not be loaded.",
      }));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Members and access could not be loaded.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    const timer = window.setTimeout(() => void load(), 0);
    return () => window.clearTimeout(timer);
  }, []);

  const administrators = data?.members.filter((member) => member.isAppAdmin) ?? [];
  const selectedAdmin = administrators.find((member) => member.id === selectedAdminId)
    ?? administrators.find((member) => member.id !== data?.viewerUserId)
    ?? administrators[0];

  function openGrantDialog(member: AccessMember, module: ModuleName) {
    const enabled = !member.grants[module];
    if (enabled && !member.emailVerified) {
      setNotice("");
      setError("Verify this account's email before giving it a new module grant.");
      return;
    }
    setGrantTarget({ member, module, enabled });
    setGrantReason("");
    setError("");
    setNotice("");
  }

  async function saveGrant(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!grantTarget) return;
    setGrantBusy(true);
    setError("");
    setNotice("");
    try {
      const result = await partnerFetch<GrantChange>("/api/partner/module-grants", {
        method: "PATCH",
        body: JSON.stringify({
          userId: grantTarget.member.id,
          module: grantTarget.module,
          enabled: grantTarget.enabled,
          reason: grantReason.trim(),
        }),
      }, { fallbackMessage: "The module access change could not be saved." });
      setData((current) => current ? {
        ...current,
        members: current.members.map((member) => member.id === result.userId
          ? { ...member, grants: { ...member.grants, [result.module]: result.grant } }
          : member),
      } : current);
      setNotice(`${grantTarget.member.displayName} now ${grantTarget.enabled ? "has" : "does not have"} a direct ${grantTarget.module === "worship" ? "Worship Duty" : "Study Rooms"} grant.`);
      setGrantTarget(null);
      setGrantReason("");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "The module access change could not be saved.");
    } finally {
      setGrantBusy(false);
    }
  }

  async function saveRecoveryEmail(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selectedAdmin || !recoveryEmail.trim()) return;
    setRecoveryBusy(true);
    setError("");
    setNotice("");
    try {
      const result = await partnerFetch<{ userId: string; emailMasked: string; emailVerified: boolean }>(
        `/api/partner/members/${encodeURIComponent(selectedAdmin.id)}/recovery-email`,
        {
          method: "POST",
          body: JSON.stringify({ email: recoveryEmail.trim() }),
        },
        { fallbackMessage: "The recovery email could not be saved." },
      );
      setData((current) => current ? {
        ...current,
        members: current.members.map((member) => member.id === result.userId
          ? { ...member, emailMasked: result.emailMasked, emailVerified: result.emailVerified }
          : member),
      } : current);
      setRecoveryEmail("");
      setNotice(`${selectedAdmin.displayName}'s recovery email is saved and verified.`);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "The recovery email could not be saved.");
    } finally {
      setRecoveryBusy(false);
    }
  }

  return <div className="space-y-4">
    <section className="rounded-[22px] border border-[#e9e4e0] bg-[#fff8f4] p-5">
      <div className="flex items-center gap-3">
        <span className="grid size-11 place-items-center rounded-2xl bg-[#f5e4dc] text-[#8f5844]"><UserCog className="size-5" aria-hidden="true" /></span>
        <div><p className="text-sm font-semibold text-[#8f5a45]">Administrator tools</p><h2 className="mt-1 text-2xl font-bold tracking-[-0.03em]">Members &amp; access</h2><p className="mt-1 text-sm leading-6 text-[#6d747e]">Turn direct access to Worship Duty or Study Rooms on or off for each active account.</p></div>
      </div>
    </section>

    {error && <Feedback kind="error" onDismiss={() => setError("")}>{error}</Feedback>}
    {notice && <Feedback kind="success" onDismiss={() => setNotice("")}>{notice}</Feedback>}

    <section className="rounded-[22px] border border-[#e4e5e2] bg-white p-4 sm:p-5">
      <div className="flex items-start gap-3"><span className="grid size-10 shrink-0 place-items-center rounded-2xl bg-[#eef3fb] text-[#536b8f]"><ShieldCheck className="size-5" aria-hidden="true" /></span><div><h3 className="text-base font-bold">Backup administrator recovery email</h3><p className="mt-1 text-sm leading-6 text-[#6d747e]">Choose an active administrator and save an address they can use with Forgot password. The address is stored as verified; only its masked form is shown here.</p></div></div>
      {administrators.length === 0 ? <p className="mt-4 rounded-2xl border border-dashed border-[#d7d8d5] bg-[#fbfbfa] p-4 text-sm text-[#6d747e]">No active administrator account was found.</p> : <form className="mt-4 space-y-3" onSubmit={saveRecoveryEmail}>
        {administrators.length > 1 && <label className="block text-sm font-bold">Administrator<select value={selectedAdmin?.id ?? ""} onChange={(event) => setSelectedAdminId(event.target.value)} className={`${fieldClass} mt-2`}><option value="">Choose an administrator</option>{administrators.map((member) => <option key={member.id} value={member.id}>{member.displayName}{member.id === data?.viewerUserId ? " (you)" : ""}</option>)}</select></label>}
        {selectedAdmin && <>
          <p className="text-sm"><span className="font-bold">{selectedAdmin.displayName}</span>{selectedAdmin.emailMasked ? ` · Current: ${selectedAdmin.emailMasked}` : " · No recovery email saved"}{selectedAdmin.emailVerified ? " · Verified" : ""}</p>
          <div className="flex flex-col gap-2 sm:flex-row"><label className="flex-1 text-sm font-bold"><span className="sr-only">New recovery email for {selectedAdmin.displayName}</span><input type="email" required autoComplete="email" value={recoveryEmail} onChange={(event) => setRecoveryEmail(event.target.value)} placeholder="backup@example.com" className={`${fieldClass} font-normal`} /></label><button type="submit" disabled={recoveryBusy || !recoveryEmail.trim()} className={`${buttonPrimary} shrink-0`}><Mail className="size-4" aria-hidden="true" />{recoveryBusy ? "Saving…" : "Save recovery email"}</button></div>
        </>}
      </form>}
    </section>

    <section className="rounded-[22px] border border-[#e4e5e2] bg-white p-4 sm:p-5">
      <div className="flex flex-col justify-between gap-3 border-b border-[#eeeeeb] pb-4 sm:flex-row sm:items-end"><div><h3 className="text-base font-bold">Direct module grants</h3><p className="mt-1 text-sm leading-6 text-[#6d747e]">Every change records who made it, when, and why. Worship department membership and administrator authority can also provide Worship access; those separate rules remain visible in the account’s role.</p></div><p className="text-xs font-bold uppercase tracking-[0.08em] text-[#9399a1]">{data?.members.length ?? 0} active accounts</p></div>
      {loading ? <p role="status" className="flex items-center gap-2 p-5 text-sm font-semibold"><LoaderCircle className="size-4 animate-spin" aria-hidden="true" />Loading members and access…</p> : data?.members.length === 0 ? <p className="mt-4 rounded-2xl border border-dashed border-[#d7d8d5] bg-[#fbfbfa] p-5 text-sm text-[#6d747e]">No active accounts yet.</p> : <div className="mt-2 divide-y divide-[#efefec]">{data?.members.map((member) => <article key={member.id} className="grid gap-4 py-4 lg:grid-cols-[minmax(220px,1fr)_minmax(360px,1.2fr)] lg:items-center"><div className="min-w-0"><div className="flex items-center gap-3"><span aria-hidden="true" className="grid size-10 shrink-0 place-items-center rounded-2xl bg-[#dfe8f5] text-sm font-extrabold text-[#3f5e8c]">{member.displayName.split(/\s+/).slice(0, 2).map((part) => part[0]).join("").toUpperCase()}</span><div className="min-w-0"><div className="flex items-center gap-2"><h4 className="truncate text-sm font-bold">{member.displayName}</h4>{!member.emailVerified ? <span className="rounded-full bg-[#fff3d6] px-2 py-1 text-[11px] font-bold text-[#73570f]">Pending</span> : null}</div><p className="mt-0.5 text-xs text-[#707782]">{roleLabel(member)} · {member.placementLabel}</p>{!member.emailVerified ? <p className="mt-1 text-xs leading-5 text-[#73570f]">Email verification is required before a new module grant can be given.</p> : null}</div></div></div><div className="grid gap-2 sm:grid-cols-2">{MODULES.map((module) => { const grant = member.grants[module.id]; const active = Boolean(grant); const grantDisabled = !active && !member.emailVerified; return <div key={module.id} className={`rounded-2xl border p-3 ${active ? "border-emerald-200 bg-emerald-50/60" : "border-[#e8e9e6] bg-[#fbfbfa]"}`}><div className="flex items-start justify-between gap-2"><div><p className="text-sm font-bold">{module.label}</p><p className="mt-0.5 text-xs text-[#707782]">{module.description}</p></div><span className={`rounded-full px-2 py-1 text-[11px] font-bold ${active ? "bg-emerald-100 text-emerald-800" : "bg-[#eceeeb] text-[#6d747e]"}`}>{active ? "On" : "Off"}</span></div>{grant && <p className="mt-2 text-[11px] leading-5 text-[#68717b]">Since {dateLabel(grant.startedAt)}{grant.grantReason ? ` · ${grant.grantReason}` : ""}</p>}<button type="button" onClick={() => openGrantDialog(member, module.id)} disabled={grantDisabled} aria-disabled={grantDisabled || undefined} className={`${active ? buttonSecondary : buttonPrimary} mt-3 w-full disabled:cursor-not-allowed disabled:opacity-50`}>{active ? `Turn off ${module.label}` : grantDisabled ? "Verify email to give access" : `Give ${module.label} access`}</button></div>; })}</div></article>)}</div>}
    </section>

    <Modal open={Boolean(grantTarget)} title={grantTarget ? `${grantTarget.enabled ? "Give" : "Turn off"} ${grantTarget.module === "worship" ? "Worship Duty" : "Study Rooms"} access` : "Change module access"} description={grantTarget ? `${grantTarget.member.displayName} will ${grantTarget.enabled ? "receive" : "lose"} this direct module grant.` : undefined} onClose={() => { if (!grantBusy) setGrantTarget(null); }}>
      {grantTarget && <form onSubmit={saveGrant}><label className="text-sm font-bold">Reason<textarea required minLength={2} maxLength={500} autoFocus value={grantReason} onChange={(event) => setGrantReason(event.target.value)} placeholder={grantTarget.enabled ? "Example: Added for the current Worship schedule" : "Example: No longer serving in this module"} className={`${fieldClass} mt-2 min-h-24 py-3`} /></label><p className="mt-3 text-xs leading-5 text-[#6d747e]">This reason is retained with the access history. It does not change the person’s roster placement or other role.</p><div className="mt-5 flex flex-wrap justify-end gap-2"><button type="button" disabled={grantBusy} onClick={() => setGrantTarget(null)} className={buttonSecondary}>Cancel</button><button type="submit" disabled={grantBusy || grantReason.trim().length < 2} className={buttonPrimary}>{grantBusy ? "Saving…" : grantTarget.enabled ? "Give access" : "Turn off access"}</button></div></form>}
    </Modal>
  </div>;
}
