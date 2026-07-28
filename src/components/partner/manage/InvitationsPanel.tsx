"use client";

import { useMemo, useState } from "react";
import { LinkIcon, LockIcon, PlusIcon, RefreshIcon, SearchIcon } from "./icons";
import { buttonPrimary, buttonSecondary, EmptyState, fieldClass, ScopeCue, StatusBadge } from "./ui";
import type { InviteRecord } from "./types";

const ROLE_LABELS = { member: "Member", unit_leader: "Unit leader", group_leader: "Group leader" };
const TITLE_LABELS = { pastor: "Pastor", elder: "Elder", missionary: "Missionary", deacon: "Deacon", brother: "Brother", sister: "Sister" };

export function InvitationsPanel({ invitations, onCreate, onResend, onRevoke, busyId }: { invitations: InviteRecord[]; onCreate: () => void; onResend: (invite: InviteRecord) => void; onRevoke: (invite: InviteRecord) => void; busyId?: string }) {
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState("all");
  const filtered = useMemo(() => invitations.filter((invite) => (status === "all" || invite.status === status) && (!query.trim() || `${invite.recipient} ${invite.ageGroupName} ${invite.groupName} ${invite.unitName ?? ""}`.toLowerCase().includes(query.trim().toLowerCase()))), [invitations, query, status]);

  return (
    <div className="space-y-5">
      <section className="rounded-[22px] border border-[#e9e4e0] bg-[#fff8f4] p-5"><div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end"><div><ScopeCue>Invites inherit your authorized scope</ScopeCue><h2 className="mt-4 text-2xl font-bold tracking-[-0.03em]">Invitations</h2><p className="mt-2 max-w-2xl text-sm leading-6 text-[#6d747e]">Each one-use invitation carries the person’s role and exact placement. Recipients review the placement; they do not choose a different age group or group.</p></div><button type="button" onClick={onCreate} className={buttonPrimary}><PlusIcon className="h-4 w-4" />Create invitation</button></div></section>

      <section className="rounded-[22px] border border-[#e5e6e3] bg-white p-4 sm:p-5">
        <div className="grid gap-3 sm:grid-cols-[1fr_180px]"><label className="relative"><span className="sr-only">Search invitations</span><SearchIcon className="pointer-events-none absolute left-3.5 top-3.5 h-4 w-4 text-[#858c95]" /><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search recipient or placement" className={`${fieldClass} pl-10`} /></label><label><span className="sr-only">Filter invitations by status</span><select value={status} onChange={(event) => setStatus(event.target.value)} className={fieldClass}><option value="all">All statuses</option><option value="pending">Pending</option><option value="setting_up">Setting up</option><option value="accepted">Accepted</option><option value="expired">Expired</option><option value="revoked">Revoked</option></select></label></div>
        <div className="mt-4 flex items-center justify-between border-b border-[#eeeeeb] pb-3"><p aria-live="polite" className="text-sm font-semibold text-[#626a75]">{filtered.length} {filtered.length === 1 ? "invitation" : "invitations"}</p></div>

        {filtered.length === 0 ? <div className="mt-4"><EmptyState title={invitations.length ? "No invitations match" : "No invitations yet"} body={invitations.length ? "Change the search or status filter to see other invitations." : "Create a private link to share by text, messaging app, or any trusted channel."} action={!invitations.length ? <button type="button" onClick={onCreate} className={buttonPrimary}><LinkIcon className="h-4 w-4" />Create first invite link</button> : undefined} /></div> : (
          <div className="mt-2 divide-y divide-[#efefec]">
            {filtered.map((invite) => <article key={invite.id} className="grid gap-3 py-4 lg:grid-cols-[minmax(210px,0.9fr)_minmax(260px,1.2fr)_120px_auto] lg:items-center">
              <div className="min-w-0"><h3 className="truncate text-sm font-bold text-[#2c3440]">{invite.title ? `${TITLE_LABELS[invite.title]} ${invite.recipient}` : invite.recipient}</h3><p className="mt-1 text-xs text-[#797f89]">{ROLE_LABELS[invite.role]}</p></div>
              <div><p className="text-sm font-semibold text-[#4d5560]">{invite.ageGroupName} · {invite.groupName}</p><p className="mt-1 text-xs text-[#7b828b]">{invite.unitName ?? "No unit"} · Created {invite.sentAt} · Expires {invite.expiresAt}</p></div>
              <div><StatusBadge status={invite.status} /></div>
              <div className="flex flex-wrap gap-2 lg:justify-end">{(invite.status === "pending" || invite.status === "setting_up" || invite.status === "expired") && <button type="button" disabled={busyId === invite.id} onClick={() => onResend(invite)} className={buttonSecondary}><RefreshIcon className="h-4 w-4" />Replace link</button>}{(invite.status === "pending" || invite.status === "setting_up") && <button type="button" disabled={busyId === invite.id} onClick={() => onRevoke(invite)} className="min-h-11 rounded-2xl px-3 text-sm font-bold text-rose-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-700">Revoke</button>}</div>
            </article>)}
          </div>
        )}
      </section>

      <section className="flex items-start gap-3 rounded-[20px] border border-[#e3e5e8] bg-[#f3f6fa] p-4"><LockIcon className="mt-0.5 h-5 w-5 shrink-0 text-[#536b8f]" /><div><h3 className="text-sm font-bold text-[#34465f]">Private by placement</h3><p className="mt-1 text-sm leading-6 text-[#5e6d81]">Invitation links must reveal no roster information when expired, revoked, already used, or opened by the wrong recipient. Revoking a pending invitation invalidates it immediately.</p></div></section>
    </div>
  );
}
