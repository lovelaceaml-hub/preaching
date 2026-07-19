"use client";

import { useMemo, useState } from "react";
import { MailIcon, SearchIcon, UsersIcon } from "./icons";
import { buttonPrimary, EmptyState, fieldClass, ScopeCue, StatusBadge } from "./ui";
import type { AgeGroupRecord, MemberRecord } from "./types";

const ROLE_LABELS = { member: "Member", unit_leader: "Unit leader", group_leader: "Group leader" };

export function PeoplePanel({ members, ageGroups, onInvite }: { members: MemberRecord[]; ageGroups: AgeGroupRecord[]; onInvite: () => void }) {
  const [query, setQuery] = useState("");
  const [ageGroupId, setAgeGroupId] = useState("all");
  const [status, setStatus] = useState("active");
  const filtered = useMemo(() => {
    const normalized = query.trim().toLowerCase();
    return members.filter((member) => (ageGroupId === "all" || member.ageGroupId === ageGroupId) && (status === "all" || member.status === status) && (!normalized || `${member.name} ${member.ageGroupName} ${member.groupName} ${member.unitName ?? ""}`.toLowerCase().includes(normalized)));
  }, [ageGroupId, members, query, status]);

  return (
    <div className="space-y-5">
      <section className="rounded-[22px] border border-[#e9e4e0] bg-[#fff8f4] p-5">
        <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end"><div><ScopeCue>Display-safe organization roster</ScopeCue><h2 className="mt-4 text-2xl font-bold tracking-[-0.03em]">People and placement</h2><p className="mt-2 max-w-2xl text-sm leading-6 text-[#6d747e]">Review each person’s age group, group, unit, role, and account status. Placement changes should be audited when the server workflow is connected.</p></div><button type="button" onClick={onInvite} className={buttonPrimary}><MailIcon className="h-4 w-4" />Invite person</button></div>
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
              <div className="flex min-w-0 items-center gap-3"><span aria-hidden="true" className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-[#dfe8f5] text-sm font-extrabold text-[#3f5e8c]">{member.initials}</span><div className="min-w-0"><h3 className="truncate text-sm font-bold text-[#2c3440]">{member.name}</h3><p className="mt-0.5 truncate text-xs text-[#767d87]">{member.email ?? "No delivery address"}</p></div></div>
              <div><p className="text-sm font-semibold text-[#4d5560]">{member.ageGroupName} · {member.groupName}</p><p className="mt-1 text-xs text-[#7b828b]">{member.unitName ?? "No unit"} · {ROLE_LABELS[member.role]}</p></div>
              <div className="flex items-center justify-between gap-3 sm:justify-end"><StatusBadge status={member.status} /><button type="button" className="min-h-11 rounded-xl px-2 text-sm font-bold text-[#8a513c] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#8f5844]">View</button></div>
            </article>)}
          </div>
        )}
      </section>

      <section className="flex items-start gap-3 rounded-[20px] border border-[#e3e5e8] bg-[#f3f6fa] p-4"><UsersIcon className="mt-0.5 h-5 w-5 shrink-0 text-[#536b8f]" /><div><h3 className="text-sm font-bold text-[#34465f]">What leaders can see</h3><p className="mt-1 text-sm leading-6 text-[#5e6d81]">Members and leaders can browse display-safe names within their own age group. Another age group’s names, counts, searches, and invitation details are not included in their data.</p></div></section>
    </div>
  );
}
