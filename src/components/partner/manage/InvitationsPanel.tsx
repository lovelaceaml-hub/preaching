"use client";

import { useEffect, useMemo, useState } from "react";
import { CopyIcon, LinkIcon, LockIcon, PlusIcon, RefreshIcon, SearchIcon } from "./icons";
import { buttonPrimary, buttonSecondary, EmptyState, fieldClass, ScopeCue, StatusBadge } from "./ui";
import type { AgeGroupRecord, InviteRecord, ManagementSnapshot } from "./types";
import { partnerFetch } from "@/lib/partner/client-http";

const ROLE_LABELS = { member: "Member", unit_leader: "Unit leader", group_leader: "Group leader" };
const TITLE_LABELS = { pastor: "P.", elder: "E.", missionary: "M.", deacon: "D.", brother: "B.", sister: "S." };

export function InvitationsPanel({ invitations, ageGroups, viewer, onCreate, onResend, onRevoke, busyId }: { invitations: InviteRecord[]; ageGroups: AgeGroupRecord[]; viewer: ManagementSnapshot["viewer"]; onCreate: () => void; onResend: (invite: InviteRecord) => void; onRevoke: (invite: InviteRecord) => void; busyId?: string }) {
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState("all");
  const filtered = useMemo(() => invitations.filter((invite) => (status === "all" || invite.status === status) && (!query.trim() || `${invite.recipient} ${invite.ageGroupName} ${invite.groupName} ${invite.unitName ?? ""}`.toLowerCase().includes(query.trim().toLowerCase()))), [invitations, query, status]);

  return (
    <div className="space-y-5">
      {viewer.companionEnabled && <ReusableJoinSection ageGroups={ageGroups} viewer={viewer} />}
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

type JoinApplication = {
  id: string;
  name: string;
  title: string;
  ageGroupName: string;
  groupName: string;
  unitName: string | null;
  createdAt: string;
};

function ReusableJoinSection({
  ageGroups,
  viewer,
}: {
  ageGroups: AgeGroupRecord[];
  viewer: ManagementSnapshot["viewer"];
}) {
  const availableGroups = ageGroups
    .filter((ageGroup) => ageGroup.id === viewer.companionAgeGroupId)
    .flatMap((ageGroup) =>
    ageGroup.groups
      .filter((group) => !group.archived && (viewer.role === "app_admin" || group.id === viewer.groupId))
      .map((group) => ({ ...group, ageGroupName: ageGroup.name })),
    );
  const initialGroup = availableGroups[0];
  const [groupId, setGroupId] = useState(initialGroup?.id ?? "");
  const selectedGroup = availableGroups.find((group) => group.id === groupId) ?? initialGroup;
  const availableUnits = selectedGroup?.units.filter((unit) =>
    !unit.archived && (viewer.role !== "unit_leader" || unit.id === viewer.unitId)
  ) ?? [];
  const [unitId, setUnitId] = useState(viewer.role === "unit_leader" ? viewer.unitId ?? "" : "");
  const [link, setLink] = useState("");
  const [applications, setApplications] = useState<JoinApplication[]>([]);
  const [reasonById, setReasonById] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState("");
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  async function loadApplications() {
    try {
      const result = await partnerFetch<{ applications: JoinApplication[] }>(
        "/api/partner/join-applications",
        undefined,
        { fallbackMessage: "Join requests could not be loaded." },
      );
      setApplications(result.applications);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Join requests could not be loaded.");
    }
  }

  useEffect(() => {
    let active = true;
    partnerFetch<{ applications: JoinApplication[] }>(
      "/api/partner/join-applications",
      undefined,
      { fallbackMessage: "Join requests could not be loaded." },
    ).then((result) => {
      if (active) setApplications(result.applications);
    }).catch((reason: unknown) => {
      if (active) {
        setError(reason instanceof Error ? reason.message : "Join requests could not be loaded.");
      }
    });
    return () => {
      active = false;
    };
  }, []);

  async function createLink() {
    if (!selectedGroup) return;
    setBusy("link");
    setError("");
    try {
      const result = await partnerFetch<{ path: string }>(
        "/api/partner/group-join-links",
        {
          method: "POST",
          body: JSON.stringify({
            groupId: selectedGroup.id,
            unitId: unitId || null,
          }),
        },
        { fallbackMessage: "Reusable join link could not be created." },
      );
      setLink(`${window.location.origin}${result.path}`);
      setMessage("Reusable join link created. The previous link for this exact group or unit is now revoked.");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Reusable join link could not be created.");
    } finally {
      setBusy("");
    }
  }

  async function decide(application: JoinApplication, decision: "approved" | "declined") {
    const reason = reasonById[application.id]?.trim() ?? "";
    if (reason.length < 2) {
      setError("Record a short reason before approving or declining.");
      return;
    }
    setBusy(application.id);
    setError("");
    try {
      await partnerFetch(
        `/api/partner/join-applications/${encodeURIComponent(application.id)}/review`,
        { method: "POST", body: JSON.stringify({ decision, reason }) },
        { fallbackMessage: "The join request could not be reviewed." },
      );
      setMessage(decision === "approved" ? `${application.name} can now continue secure account setup.` : `${application.name} was not approved.`);
      await loadApplications();
    } catch (reasonValue) {
      setError(reasonValue instanceof Error ? reasonValue.message : "The join request could not be reviewed.");
    } finally {
      setBusy("");
    }
  }

  return (
    <section className="rounded-[22px] border border-[#e2d8cf] bg-[#fffaf6] p-5">
      <ScopeCue>Reusable group signup</ScopeCue>
      <h2 className="mt-3 text-xl font-bold">Member join link</h2>
      <p className="mt-2 text-sm leading-6 text-[#6d747e]">Share one reusable link with the whole group. Every person submits their own name, then a group or unit leader approves them before secure account setup.</p>
      {error && <p role="alert" className="mt-3 rounded-xl bg-rose-50 p-3 text-sm text-rose-800">{error}</p>}
      {message && <p role="status" className="mt-3 rounded-xl bg-emerald-50 p-3 text-sm text-emerald-900">{message}</p>}
      <div className="mt-4 grid gap-3 sm:grid-cols-[1fr_1fr_auto]">
        <label className="text-sm font-bold">Group<select value={selectedGroup?.id ?? ""} onChange={(event) => { setGroupId(event.target.value); setUnitId(""); }} className={`${fieldClass} mt-2`}>{availableGroups.map((group) => <option key={group.id} value={group.id}>{group.ageGroupName} · {group.name}</option>)}</select></label>
        <label className="text-sm font-bold">Unit (optional)<select value={unitId} onChange={(event) => setUnitId(event.target.value)} className={`${fieldClass} mt-2`}><option value="">Whole group</option>{availableUnits.map((unit) => <option key={unit.id} value={unit.id}>{unit.name}</option>)}</select></label>
        <button type="button" disabled={busy === "link" || !selectedGroup} onClick={() => void createLink()} className={`${buttonPrimary} self-end`}><LinkIcon className="h-4 w-4" />{link ? "Replace link" : "Create link"}</button>
      </div>
      {link && <div className="mt-3 flex gap-2"><input readOnly value={link} aria-label="Reusable group join link" className={`${fieldClass} min-w-0 flex-1 text-xs`} /><button type="button" onClick={() => void navigator.clipboard.writeText(link).then(() => setMessage("Reusable join link copied."))} className={buttonSecondary}><CopyIcon className="h-4 w-4" />Copy</button></div>}
      <div className="mt-6 border-t border-[#e4ddd5] pt-5">
        <h3 className="font-bold">Waiting for approval <span className="ml-1 rounded-full bg-[#a84f35] px-2 py-0.5 text-xs text-white">{applications.length}</span></h3>
        <div className="mt-3 space-y-3">
          {applications.map((application) => <article key={application.id} className="rounded-2xl border border-[#e4ddd5] bg-white p-4"><div className="flex flex-wrap items-start justify-between gap-3"><div><p className="font-bold">{application.name}</p><p className="mt-1 text-xs text-[#707782]">{application.title.replaceAll("_", " ")} · {application.ageGroupName} · {application.groupName}{application.unitName ? ` · ${application.unitName}` : ""}</p></div><time className="text-xs text-[#7b828b]">{new Date(application.createdAt).toLocaleDateString()}</time></div><label className="mt-3 block text-sm font-bold">Review reason<input value={reasonById[application.id] ?? ""} onChange={(event) => setReasonById((current) => ({ ...current, [application.id]: event.target.value }))} maxLength={500} placeholder="Example: Confirmed member of this group" className={`${fieldClass} mt-2`} /></label><div className="mt-3 flex flex-wrap gap-2"><button type="button" disabled={busy === application.id} onClick={() => void decide(application, "approved")} className={buttonPrimary}>Approve</button><button type="button" disabled={busy === application.id} onClick={() => void decide(application, "declined")} className={buttonSecondary}>Decline</button></div></article>)}
          {!applications.length && <p className="rounded-2xl bg-white p-4 text-sm text-[#707782]">No member join requests are waiting.</p>}
        </div>
      </div>
    </section>
  );
}
