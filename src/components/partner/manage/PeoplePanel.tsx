"use client";

import { useMemo, useState } from "react";
import { LinkIcon, SearchIcon, UsersIcon } from "./icons";
import { buttonPrimary, buttonSecondary, EmptyState, fieldClass, Modal, ScopeCue, StatusBadge } from "./ui";
import type { AgeGroupRecord, ManagementSnapshot, MemberRecord, MemberTitle } from "./types";

const ROLE_LABELS = { member: "Member", unit_leader: "Unit leader", group_leader: "Group leader" };
const TITLE_LABELS: Record<MemberTitle, string> = { pastor: "Pastor", elder: "Elder", missionary: "Missionary", deacon: "Deacon", brother: "Brother", sister: "Sister" };

function redirectForStepUp(payload: { error?: { code?: string } } | null) {
  if (payload?.error?.code !== "step_up_required") return false;
  const returnTo = `${window.location.pathname}${window.location.search}`;
  window.location.assign(`/partner/access?stepUp=1&returnTo=${encodeURIComponent(returnTo)}`);
  return true;
}

export function PeoplePanel({ members, ageGroups, viewerRole, onInvite, onEdit }: { members: MemberRecord[]; ageGroups: AgeGroupRecord[]; viewerRole: ManagementSnapshot["viewer"]["role"]; viewerGroupId?: string; viewerUnitId?: string; onInvite: () => void; onEdit: (member: MemberRecord) => void }) {
  const [query, setQuery] = useState("");
  const [ageGroupId, setAgeGroupId] = useState("all");
  const [status, setStatus] = useState("active");
  const [recoveryTarget, setRecoveryTarget] = useState<MemberRecord | null>(null);
  const [recoveryReason, setRecoveryReason] = useState("");
  const [recoveryPath, setRecoveryPath] = useState("");
  const [recoveryError, setRecoveryError] = useState("");
  const [recoveryBusy, setRecoveryBusy] = useState(false);
  const [globalTarget, setGlobalTarget] = useState<MemberRecord | null>(null);
  const [globalRole, setGlobalRole] = useState("app_admin");
  const [globalReason, setGlobalReason] = useState("");
  const [globalSupervisorId, setGlobalSupervisorId] = useState("");
  const [globalAppointments, setGlobalAppointments] = useState<Array<{ id: string; role: string; displayName: string }>>([]);
  const [globalError, setGlobalError] = useState("");
  const [globalBusy, setGlobalBusy] = useState(false);
  const [globalMessage, setGlobalMessage] = useState("");
  const filtered = useMemo(() => {
    const normalized = query.trim().toLowerCase();
    return members.filter((member) => (ageGroupId === "all" || member.ageGroupId === ageGroupId) && (status === "all" || member.status === status) && (!normalized || `${member.name} ${member.ageGroupName} ${member.groupName} ${member.unitName ?? ""}`.toLowerCase().includes(normalized)));
  }, [ageGroupId, members, query, status]);

  return (
    <div className="space-y-5">
      <section className="rounded-[22px] border border-[#e9e4e0] bg-[#fff8f4] p-5">
        <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end"><div><ScopeCue>Display-safe organization roster</ScopeCue><h2 className="mt-4 text-2xl font-bold tracking-[-0.03em]">People and placement</h2><p className="mt-2 max-w-2xl text-sm leading-6 text-[#6d747e]">Review each person’s age group, group, unit, role, and account status. Placement changes should be audited when the server workflow is connected.</p></div><button type="button" onClick={onInvite} className={buttonPrimary}><LinkIcon className="h-4 w-4" />Invite person</button></div>
      </section>

      <section className="rounded-[22px] border border-[#e5e6e3] bg-white p-4 sm:p-5">
        <div className="grid gap-3 lg:grid-cols-[1fr_220px_180px]">
          <label className="relative"><span className="sr-only">Search people</span><SearchIcon className="pointer-events-none absolute left-3.5 top-3.5 h-4 w-4 text-[#858c95]" /><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search name, group, or unit" className={`${fieldClass} pl-10`} /></label>
          <label><span className="sr-only">Filter by age group</span><select value={ageGroupId} onChange={(event) => setAgeGroupId(event.target.value)} className={fieldClass}><option value="all">All age groups</option>{ageGroups.filter((item) => !item.archived).map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
          <label><span className="sr-only">Filter by status</span><select value={status} onChange={(event) => setStatus(event.target.value)} className={fieldClass}><option value="all">All statuses</option><option value="active">Active</option><option value="pending">Pending</option><option value="inactive">Inactive</option></select></label>
        </div>

        <div className="mt-4 flex items-center justify-between gap-3 border-b border-[#eeeeeb] pb-3"><p aria-live="polite" className="text-sm font-semibold text-[#626a75]">{filtered.length} {filtered.length === 1 ? "person" : "people"}</p><p className="hidden text-xs font-semibold text-[#9399a1] sm:block">Age group visibility is enforced by role scope</p></div>

        {filtered.length === 0 ? <div className="mt-4"><EmptyState title="No people match these filters" body="Try a different age group, status, or search term. No placement has been changed." /></div> : (
          <div className="mt-2 divide-y divide-[#efefec]">
            {filtered.map((member) => <article key={member.id} className="grid gap-3 py-4 sm:grid-cols-[minmax(220px,1.1fr)_minmax(210px,1fr)_150px] sm:items-center">
              <div className="flex min-w-0 items-center gap-3"><span aria-hidden="true" className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-[#dfe8f5] text-sm font-extrabold text-[#3f5e8c]">{member.initials}</span><div className="min-w-0"><h3 className="truncate text-sm font-bold text-[#2c3440]">{member.title ? `${TITLE_LABELS[member.title]} ${member.name}` : member.name}</h3><p className={`mt-0.5 truncate text-xs ${member.title ? "text-[#767d87]" : "font-bold text-amber-700"}`}>{member.title ? member.email ?? "Account active" : "Title needed"}</p></div></div>
              <div><p className="text-sm font-semibold text-[#4d5560]">{member.ageGroupName} · {member.groupName}</p><p className="mt-1 text-xs text-[#7b828b]">{member.unitName ?? "No unit"} · {ROLE_LABELS[member.role]}</p></div>
              <div className="flex flex-wrap items-center justify-between gap-2 sm:justify-end"><StatusBadge status={member.status} /><button type="button" onClick={() => onEdit(member)} className="min-h-11 rounded-xl px-2 text-sm font-bold text-[#75412e] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#8f5844]">Edit member</button>{viewerRole === "app_admin" && member.status === "active" && <button type="button" onClick={async () => { setGlobalTarget(member); setGlobalRole("app_admin"); setGlobalReason(""); setGlobalSupervisorId(""); setGlobalError(""); const response = await fetch("/api/partner/global-roles", { cache: "no-store" }); const payload = await response.json().catch(() => null); if (response.ok) { setGlobalAppointments(payload.appointments ?? []); setGlobalSupervisorId((payload.appointments ?? []).find((appointment: { role: string }) => appointment.role === "overseer")?.id ?? ""); } else if (!redirectForStepUp(payload)) setGlobalError(payload?.error?.message ?? "Global appointments could not be loaded."); }} className="min-h-11 rounded-xl px-2 text-sm font-bold text-[#536b8f] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#536b8f]">Global role</button>}{viewerRole !== "unit_leader" && member.status === "active" && <button type="button" onClick={() => { setRecoveryTarget(member); setRecoveryReason(""); setRecoveryPath(""); setRecoveryError(""); }} className="min-h-11 rounded-xl px-2 text-sm font-bold text-[#8a513c] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#8f5844]">Recovery link</button>}</div>
            </article>)}
          </div>
        )}
      </section>

      <section className="flex items-start gap-3 rounded-[20px] border border-[#e3e5e8] bg-[#f3f6fa] p-4"><UsersIcon className="mt-0.5 h-5 w-5 shrink-0 text-[#536b8f]" /><div><h3 className="text-sm font-bold text-[#34465f]">What leaders can see</h3><p className="mt-1 text-sm leading-6 text-[#5e6d81]">Members and leaders can browse display-safe names within their own age group. Another age group’s names, counts, searches, and invitation details are not included in their data.</p></div></section>
      {globalMessage && <p role="status" className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-sm font-semibold text-emerald-900">{globalMessage}</p>}

      <Modal open={Boolean(globalTarget)} title="Appoint global role" description={globalTarget ? `Give ${globalTarget.name} application-wide authority. Their ordinary roster placement remains separate.` : undefined} onClose={() => setGlobalTarget(null)}>
        {globalTarget && <form onSubmit={async (event) => {
          event.preventDefault();
          setGlobalBusy(true);
          setGlobalError("");
          try {
            const supervisor = globalRole === "assistant_overseer" ? globalSupervisorId : undefined;
            const response = await fetch("/api/partner/global-roles", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ userId: globalTarget.id, role: globalRole, reason: globalReason, supervisorAppointmentId: supervisor }) });
            const payload = await response.json().catch(() => null);
            if (!response.ok) {
              if (redirectForStepUp(payload)) return;
              throw new Error(payload?.error?.message ?? "The global role could not be appointed.");
            }
            setGlobalMessage(`${globalTarget.name} is now ${globalRole.replaceAll("_", " ")}.`);
            setGlobalTarget(null);
          } catch (error) {
            setGlobalError(error instanceof Error ? error.message : "The global role could not be appointed.");
          } finally {
            setGlobalBusy(false);
          }
        }}>
          {globalError && <p role="alert" className="mb-4 rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm font-semibold text-rose-800">{globalError}</p>}
          <label className="text-sm font-bold">Role<select value={globalRole} onChange={(event) => setGlobalRole(event.target.value)} className={`${fieldClass} mt-2`}><option value="app_admin">Backup app administrator</option><option value="overseer">Overseer</option><option value="assistant_overseer" disabled={!globalAppointments.some((appointment) => appointment.role === "overseer")}>Assistant overseer</option></select></label>
          {globalRole === "assistant_overseer" && <label className="mt-4 block text-sm font-bold">Supervising overseer<select required value={globalSupervisorId} onChange={(event) => setGlobalSupervisorId(event.target.value)} className={`${fieldClass} mt-2`}><option value="">Choose overseer</option>{globalAppointments.filter((appointment) => appointment.role === "overseer").map((appointment) => <option key={appointment.id} value={appointment.id}>{appointment.displayName}</option>)}</select></label>}
          <label className="mt-4 block text-sm font-bold">Reason<textarea required minLength={2} maxLength={500} value={globalReason} onChange={(event) => setGlobalReason(event.target.value)} placeholder="Example: Backup administrator for the pilot" className={`${fieldClass} mt-2 min-h-24 py-3`} /></label>
          <div className="mt-5 flex flex-wrap justify-end gap-2"><button type="button" onClick={() => setGlobalTarget(null)} className={buttonSecondary}>Cancel</button><button type="submit" disabled={globalBusy || globalReason.trim().length < 2 || (globalRole === "assistant_overseer" && !globalSupervisorId)} className={buttonPrimary}>{globalBusy ? "Appointing…" : "Appoint role"}</button></div>
        </form>}
      </Modal>

      <Modal open={Boolean(recoveryTarget)} title="Create recovery link" description={recoveryTarget ? `Help ${recoveryTarget.name} reset their personal PIN. The one-use link expires after 15 minutes.` : undefined} onClose={() => setRecoveryTarget(null)}>
        {recoveryTarget && <div>
          {recoveryError && <p role="alert" className="mb-4 rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm font-semibold text-rose-800">{recoveryError}</p>}
          {recoveryPath ? <><div className="rounded-2xl border border-[#ddd6ce] bg-[#f6f3ef] p-4 text-sm break-all">{`${window.location.origin}${recoveryPath}`}</div><p className="mt-3 text-xs leading-5 text-[#6d747e]">Share this only with {recoveryTarget.name}. Saving the new PIN revokes old sessions and removes old Face ID/fingerprint sign-ins.</p><div className="mt-5 flex flex-wrap justify-end gap-2"><button type="button" onClick={() => setRecoveryTarget(null)} className={buttonSecondary}>Done</button><button type="button" onClick={() => void navigator.clipboard.writeText(`${window.location.origin}${recoveryPath}`)} className={buttonPrimary}>Copy recovery link</button></div></> : <form onSubmit={async (event) => {
            event.preventDefault();
            setRecoveryBusy(true);
            setRecoveryError("");
            try {
              const response = await fetch("/api/partner/recovery", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ userId: recoveryTarget.id, reason: recoveryReason }) });
              const data = await response.json().catch(() => null);
              if (!response.ok) throw new Error(data?.error?.message ?? "The recovery link could not be created.");
              setRecoveryPath(String(data.acceptPath));
            } catch (error) {
              setRecoveryError(error instanceof Error ? error.message : "The recovery link could not be created.");
            } finally {
              setRecoveryBusy(false);
            }
          }}><label className="text-sm font-bold">Reason<textarea required minLength={2} maxLength={500} value={recoveryReason} onChange={(event) => setRecoveryReason(event.target.value)} placeholder="Example: New phone; old passkey unavailable" className={`${fieldClass} mt-2 min-h-24 py-3`} /></label><p className="mt-3 text-xs leading-5 text-[#6d747e]">Group leaders can recover ordinary members and unit leaders in their own group. App admins recover group leaders and global roles.</p><div className="mt-5 flex flex-wrap justify-end gap-2"><button type="button" onClick={() => setRecoveryTarget(null)} className={buttonSecondary}>Cancel</button><button type="submit" disabled={recoveryBusy || recoveryReason.trim().length < 2} className={buttonPrimary}>{recoveryBusy ? "Creating…" : "Create 15-minute link"}</button></div></form>}
        </div>}
      </Modal>
    </div>
  );
}
