"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { BuildingIcon, CopyIcon, LayersIcon, LinkIcon, PlusIcon, ShareIcon, ShieldIcon, UsersIcon } from "./icons";
import { InvitationsPanel } from "./InvitationsPanel";
import { OverviewPanel } from "./OverviewPanel";
import { PeoplePanel } from "./PeoplePanel";
import { StructurePanel, type ArchiveTarget } from "./StructurePanel";
import { partnerManagementClient } from "./client";
import { buttonPrimary, buttonSecondary, Feedback, fieldClass, LoadingWorkspace, Modal } from "./ui";
import type { InviteRecord, ManagementSnapshot, NewInvitation, OrganizationRole, PartnerManagementClient } from "./types";

type Tab = "overview" | "structure" | "people" | "invitations";
type AddTarget = { kind: "age-group" | "group" | "unit"; ageGroupId?: string; groupId?: string; contextLabel?: string };
type InvitePreset = Partial<Pick<NewInvitation, "role" | "ageGroupId" | "groupId" | "unitId" | "replacementForAppointmentId">> & {
  currentLeaderName?: string;
};

const TABS: { id: Tab; label: string; icon: typeof BuildingIcon }[] = [
  { id: "overview", label: "Overview", icon: BuildingIcon },
  { id: "structure", label: "Structure", icon: LayersIcon },
  { id: "people", label: "People", icon: UsersIcon },
  { id: "invitations", label: "Invitations", icon: LinkIcon },
];

export function ManagementApp({ client = partnerManagementClient }: { client?: PartnerManagementClient }) {
  const [snapshot, setSnapshot] = useState<ManagementSnapshot | null>(null);
  const [loadError, setLoadError] = useState("");
  const [tab, setTab] = useState<Tab>("overview");
  const [selectedAgeGroupId, setSelectedAgeGroupId] = useState("");
  const [feedback, setFeedback] = useState<{ kind: "success" | "error"; text: string } | null>(null);
  const [archiveTarget, setArchiveTarget] = useState<ArchiveTarget | null>(null);
  const [addTarget, setAddTarget] = useState<AddTarget | null>(null);
  const [appointGroupId, setAppointGroupId] = useState<string | null>(null);
  const [invitePreset, setInvitePreset] = useState<InvitePreset | null>(null);
  const [revokeInvite, setRevokeInvite] = useState<InviteRecord | null>(null);
  const [replaceInvite, setReplaceInvite] = useState<InviteRecord | null>(null);
  const [busyId, setBusyId] = useState("");
  const [createdInvite, setCreatedInvite] = useState<{ path: string; recipient: string } | null>(null);

  const load = useCallback(async () => {
    try {
      const data = await client.load();
      setSnapshot(data);
      setSelectedAgeGroupId((current) => current || data.ageGroups.find((item) => !item.archived)?.id || "");
    } catch (error) {
      setLoadError(error instanceof Error ? error.message : "Organization data could not be loaded.");
    }
  }, [client]);

  useEffect(() => {
    void client.load().then((data) => {
      setSnapshot(data);
      setSelectedAgeGroupId(data.ageGroups.find((item) => !item.archived)?.id || "");
    }).catch((error: unknown) => {
      setLoadError(error instanceof Error ? error.message : "Organization data could not be loaded.");
    });
  }, [client]);

  const navigate = (nextTab: "structure" | "people" | "invitations") => setTab(nextTab);

  if (!snapshot && !loadError) return <LoadingWorkspace />;
  if (!snapshot) return (
    <div className="mx-auto max-w-xl rounded-[24px] border border-rose-200 bg-white p-6 text-center"><h1 className="text-xl font-bold text-[#2c3440]">Organization could not be loaded</h1><p role="alert" className="mt-2 text-sm leading-6 text-rose-800">{loadError}</p><button type="button" onClick={() => { setLoadError(""); void load(); }} className={`${buttonPrimary} mt-5`}>Try again</button></div>
  );
  const visibleTabs = snapshot.viewer.role === "unit_leader" ? TABS.filter((item) => item.id !== "structure") : TABS;
  const roleLabel = snapshot.viewer.role === "app_admin" ? "App admin" : snapshot.viewer.role === "group_leader" ? "Group leader" : "Unit leader";

  async function runAction(action: () => Promise<void>, successText: string) {
    setFeedback(null);
    try {
      await action();
      await load();
      setFeedback({ kind: "success", text: successText });
      return true;
    } catch (error) {
      setFeedback({ kind: "error", text: error instanceof Error ? error.message : "The change could not be saved." });
      return false;
    }
  }

  return (
    <div className="mx-auto max-w-[1180px] space-y-5 pb-8 text-[#2c3440]">
      <header className="flex flex-col justify-between gap-4 sm:flex-row sm:items-start">
        <div><p className="text-sm font-semibold text-[#8f5a45]">Preaching Partner Scheduling</p><h1 className="mt-1 text-2xl font-bold tracking-[-0.03em] sm:text-3xl">Organization</h1><p className="mt-1 text-sm text-[#777e88]">Signed in as {snapshot.viewer.name} · {roleLabel}</p></div>
        <div className="inline-flex items-center gap-2 self-start rounded-2xl border border-[#e4e5e2] bg-white px-3 py-2 text-sm font-bold text-[#535b66]"><ShieldIcon className="h-4 w-4 text-[#9b624c]" />{snapshot.viewer.scopeLabel}</div>
      </header>

      <nav aria-label="Organization sections" className="grid grid-cols-4 gap-1 rounded-[18px] border border-[#e4e5e2] bg-white p-1.5 shadow-[0_1px_3px_rgba(44,52,64,0.05)]">
        {visibleTabs.map((item) => { const Icon = item.icon; const openInvites = snapshot.invitations.filter((invite) => invite.status === "pending" || invite.status === "setting_up"); return <button key={item.id} type="button" aria-current={tab === item.id ? "page" : undefined} onClick={() => setTab(item.id)} className={`flex min-h-11 min-w-0 items-center justify-center gap-2 rounded-[13px] px-2 text-xs font-bold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#8f5844] sm:text-sm ${tab === item.id ? "bg-[#f5e4dc] text-[#75412e]" : "text-[#707782] hover:bg-[#f6f6f4]"}`}><Icon className="hidden h-4 w-4 sm:block" /><span className="truncate">{item.label}</span>{item.id === "invitations" && openInvites.length > 0 && <span className="hidden min-w-5 rounded-full bg-[#a84f35] px-1.5 py-0.5 text-[10px] text-white md:inline">{openInvites.length}</span>}</button>; })}
      </nav>

      {feedback && <Feedback kind={feedback.kind} onDismiss={() => setFeedback(null)}>{feedback.text}</Feedback>}

      {tab === "overview" && <OverviewPanel snapshot={snapshot} onNavigate={navigate} onSelectAgeGroup={setSelectedAgeGroupId} />}
      {tab === "structure" && <StructurePanel ageGroups={snapshot.ageGroups} selectedAgeGroupId={selectedAgeGroupId} viewerRole={snapshot.viewer.role} viewerGroupId={snapshot.viewer.groupId} onSelectAgeGroup={setSelectedAgeGroupId} onAdd={(kind, context) => setAddTarget({ kind, ...context })} onAppoint={setAppointGroupId} onArchive={setArchiveTarget} />}
      {tab === "people" && <PeoplePanel members={snapshot.members} ageGroups={snapshot.ageGroups} viewerRole={snapshot.viewer.role} onInvite={() => setInvitePreset({})} />}
      {tab === "invitations" && <InvitationsPanel invitations={snapshot.invitations} onCreate={() => setInvitePreset({})} onResend={setReplaceInvite} onRevoke={setRevokeInvite} busyId={busyId} />}

      {addTarget && <AddNodeDialog key={`${addTarget.kind}-${addTarget.groupId ?? addTarget.ageGroupId ?? "root"}`} target={addTarget} onClose={() => setAddTarget(null)} onSubmit={async (name) => { const success = await runAction(() => client.createNode({ ...addTarget, name }), `${name} was added.`); if (success) setAddTarget(null); }} />}
      <ArchiveDialog target={archiveTarget} onClose={() => setArchiveTarget(null)} onConfirm={async () => { if (!archiveTarget) return; const success = await runAction(() => client.archiveNode({ kind: archiveTarget.kind, id: archiveTarget.id }), `${archiveTarget.name} was archived. Its history remains available.`); if (success) setArchiveTarget(null); }} />
      {appointGroupId && <LeaderDialog groupId={appointGroupId} snapshot={snapshot} onClose={() => setAppointGroupId(null)} onInvite={(preset) => { setAppointGroupId(null); setInvitePreset(preset); }} onConfirm={async (memberId, replaceCurrent) => { const member = snapshot.members.find((item) => item.id === memberId); const success = await runAction(async () => { await client.appointLeader({ groupId: appointGroupId, memberId, replaceCurrent }); }, `${member?.name ?? "The selected member"} is now the group leader.`); if (success) setAppointGroupId(null); }} />}
      {invitePreset && <InviteDialog key={`${invitePreset.role ?? "general"}-${invitePreset.groupId ?? "open"}`} preset={invitePreset} snapshot={snapshot} viewerRole={snapshot.viewer.role} viewerGroupId={snapshot.viewer.groupId} viewerUnitId={snapshot.viewer.unitId} onClose={() => setInvitePreset(null)} onConfirm={async (input) => { let path = ""; const success = await runAction(async () => { const invite = await client.createInvitation(input); if (!invite.acceptPath) throw new Error("The invitation was created, but its private link was not returned."); path = invite.acceptPath; }, `Invitation created for ${input.recipient}.`); if (success) { setInvitePreset(null); setCreatedInvite({ path, recipient: input.recipient }); setTab("invitations"); } }} />}
      <InviteLinkDialog key={createdInvite?.path ?? "closed"} invite={createdInvite} inviterName={snapshot.viewer.name} onClose={() => setCreatedInvite(null)} />
      <Modal open={Boolean(replaceInvite)} title="Replace invitation link?" description="The existing link will stop working immediately." onClose={() => setReplaceInvite(null)}>{replaceInvite && <div><div className="rounded-2xl bg-[#f6f6f4] p-4"><p className="font-bold">{replaceInvite.recipient}</p><p className="mt-1 text-sm text-[#707782]">{replaceInvite.ageGroupName} · {replaceInvite.groupName}{replaceInvite.unitName ? ` · ${replaceInvite.unitName}` : ""}</p></div><p className="mt-4 text-sm leading-6 text-[#6d747e]">{replaceInvite.status === "setting_up" ? "This person has started passkey setup. Replacing the link cancels that setup, and they must begin again with the new link." : "Use this when the original link expired, was shared incorrectly, or should no longer be trusted."}</p><div className="mt-5 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end"><button type="button" onClick={() => setReplaceInvite(null)} className={buttonSecondary}>Keep existing link</button><button type="button" disabled={busyId === replaceInvite.id} onClick={async () => { const invite = replaceInvite; setBusyId(invite.id); let path = ""; const success = await runAction(async () => { const fresh = await client.resendInvitation(invite.id); if (!fresh.acceptPath) throw new Error("The replacement invitation was created, but its private link was not returned."); path = fresh.acceptPath; }, `A replacement invitation link was created for ${invite.recipient}.`); setBusyId(""); if (success) { setReplaceInvite(null); setCreatedInvite({ path, recipient: invite.recipient }); } }} className={buttonPrimary}><LinkIcon className="h-4 w-4" />{busyId === replaceInvite.id ? "Replacing…" : "Replace link"}</button></div></div>}</Modal>
      <Modal open={Boolean(revokeInvite)} title="Revoke invitation?" description="The existing invitation link will stop working immediately." onClose={() => setRevokeInvite(null)}>{revokeInvite && <div><div className="rounded-2xl bg-[#f6f6f4] p-4"><p className="font-bold">{revokeInvite.recipient}</p><p className="mt-1 text-sm text-[#707782]">{revokeInvite.ageGroupName} · {revokeInvite.groupName}{revokeInvite.unitName ? ` · ${revokeInvite.unitName}` : ""}</p></div><p className="mt-4 text-sm leading-6 text-[#6d747e]">No accepted membership or history will be removed. You can create a corrected invitation later.</p><div className="mt-5 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end"><button type="button" onClick={() => setRevokeInvite(null)} className={buttonSecondary}>Keep invitation</button><button type="button" onClick={async () => { const invite = revokeInvite; setBusyId(invite.id); const success = await runAction(async () => { await client.revokeInvitation(invite.id); }, `Invitation to ${invite.recipient} was revoked.`); setBusyId(""); if (success) setRevokeInvite(null); }} className="inline-flex min-h-11 items-center justify-center rounded-2xl bg-rose-700 px-4 py-2.5 text-sm font-bold text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-700 focus-visible:ring-offset-2">Revoke invitation</button></div></div>}</Modal>
    </div>
  );
}

function InviteLinkDialog({
  invite,
  inviterName,
  onClose,
}: {
  invite: { path: string; recipient: string } | null;
  inviterName: string;
  onClose: () => void;
}) {
  const [feedback, setFeedback] = useState<{ kind: "success" | "error"; text: string } | null>(null);
  const absoluteUrl = invite && typeof window !== "undefined"
    ? `${window.location.origin}${invite.path}`
    : invite?.path ?? "";
  const shareText = invite
    ? `${inviterName} created a private Preaching Partner invitation for ${invite.recipient}. Open this one-use link within 72 hours.`
    : "";
  const canShare = typeof navigator !== "undefined" && typeof navigator.share === "function";

  async function copyLink() {
    try {
      await navigator.clipboard.writeText(absoluteUrl);
      setFeedback({ kind: "success", text: "Invitation link copied. Paste it into a text or trusted messaging app." });
    } catch {
      setFeedback({ kind: "error", text: "The link could not be copied. Select the link above and copy it manually." });
    }
  }

  async function shareLink() {
    try {
      await navigator.share({
        title: "Preaching Partner invitation",
        text: shareText,
        url: absoluteUrl,
      });
      setFeedback({ kind: "success", text: "The invitation was handed to your device’s share menu." });
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") return;
      setFeedback({ kind: "error", text: "The share menu could not open. Copy the link and send it in your preferred app." });
    }
  }

  return (
    <Modal
      open={Boolean(invite)}
      title="Private invitation ready"
      description="Send it by text, Signal, WhatsApp, or another trusted channel. Email is not required."
      onClose={onClose}
    >
      {invite && (
        <>
          <div className="rounded-2xl border border-[#ddd6ce] bg-[#f6f3ef] p-4">
            <p className="text-xs font-bold uppercase tracking-[0.08em] text-[#7b5a4e]">For {invite.recipient}</p>
            <p className="mt-2 break-all text-sm text-[#343a43]">{absoluteUrl}</p>
          </div>
          <p className="mt-3 text-xs leading-5 text-[#6d747e]">
            This link works once and expires after 72 hours. Send it only to {invite.recipient}, not to a group chat.
          </p>
          {feedback && <div className="mt-4"><Feedback kind={feedback.kind}>{feedback.text}</Feedback></div>}
          <div className="mt-5 grid gap-2 sm:grid-cols-[auto_1fr_1fr]">
            <button type="button" onClick={onClose} className={buttonSecondary}>Done</button>
            <button type="button" onClick={() => void copyLink()} className={buttonSecondary}>
              <CopyIcon className="h-4 w-4" />
              Copy link
            </button>
            {canShare && (
              <button type="button" onClick={() => void shareLink()} className={buttonPrimary}>
                <ShareIcon className="h-4 w-4" />
                Share invitation
              </button>
            )}
          </div>
        </>
      )}
    </Modal>
  );
}

function AddNodeDialog({ target, onClose, onSubmit }: { target: AddTarget; onClose: () => void; onSubmit: (name: string) => Promise<void> }) {
  const [name, setName] = useState("");
  const label = target.kind === "age-group" ? "age group" : target.kind;
  return <Modal open title={`Add ${label}`} description={target.contextLabel ? `This will be added inside ${target.contextLabel}.` : "Create a flexible organization level without changing code."} onClose={onClose}><form onSubmit={(event) => { event.preventDefault(); if (name.trim()) void onSubmit(name.trim()); }}><label className="text-sm font-bold" htmlFor="node-name">Name</label><input id="node-name" autoFocus value={name} onChange={(event) => setName(event.target.value)} placeholder={target.kind === "age-group" ? "Example: Male Young Adults" : target.kind === "group" ? "Example: Group 4" : "Example: Unit B"} className={`${fieldClass} mt-2`} /><p className="mt-2 text-xs leading-5 text-[#7b828c]">Use the organization’s familiar spoken name. The name can be changed later without losing history.</p><div className="mt-5 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end"><button type="button" onClick={onClose} className={buttonSecondary}>Cancel</button><button type="submit" disabled={!name.trim()} className={buttonPrimary}><PlusIcon className="h-4 w-4" />Add {label}</button></div></form></Modal>;
}

function ArchiveDialog({ target, onClose, onConfirm }: { target: ArchiveTarget | null; onClose: () => void; onConfirm: () => Promise<void> }) {
  return <Modal open={Boolean(target)} title={`Archive ${target?.name ?? "item"}?`} description="Archiving hides this from active placement choices but preserves its history." onClose={onClose}>{target && <div><div className="rounded-2xl border border-amber-200 bg-amber-50 p-4 text-amber-950"><p className="text-sm font-bold">Review the effect before continuing</p><ul className="mt-2 space-y-1 text-sm leading-6"><li>{target.memberCount} members currently placed here</li><li>{target.leaderCount} active leader assignments</li><li>Pending invitations and future assignments must be reviewed by the server workflow</li></ul></div><p className="mt-4 text-sm leading-6 text-[#6d747e]">Nothing is permanently deleted. Restore will be available from archived organization records once the backend is connected.</p><div className="mt-5 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end"><button type="button" onClick={onClose} className={buttonSecondary}>Keep active</button><button type="button" onClick={() => void onConfirm()} className="inline-flex min-h-11 items-center justify-center rounded-2xl bg-[#82442f] px-4 py-2.5 text-sm font-bold text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#82442f] focus-visible:ring-offset-2">Archive {target.kind}</button></div></div>}</Modal>;
}

function LeaderDialog({ groupId, snapshot, onClose, onInvite, onConfirm }: { groupId: string; snapshot: ManagementSnapshot; onClose: () => void; onInvite: (preset: InvitePreset) => void; onConfirm: (memberId: string, replaceCurrent: boolean) => Promise<void> }) {
  const [memberId, setMemberId] = useState("");
  const found = useMemo(() => snapshot.ageGroups.flatMap((ageGroup) => ageGroup.groups.map((group) => ({ ageGroup, group }))).find((item) => item.group.id === groupId), [groupId, snapshot.ageGroups]);
  const candidates = snapshot.members.filter((member) => member.groupId === groupId && member.status === "active");
  const invitePreset: InvitePreset | null = found ? { role: "group_leader", ageGroupId: found.ageGroup.id, groupId: found.group.id, replacementForAppointmentId: found.group.leaderAppointmentId, currentLeaderName: found.group.leaderName } : null;
  return <Modal open={Boolean(groupId)} title={found?.group.leaderName ? "Manage group leader" : "Add group leader"} description={found ? `${found.ageGroup.name} · ${found.group.name}. Choose an existing member or send a private invitation link.` : undefined} onClose={onClose}><form onSubmit={(event) => { event.preventDefault(); if (memberId) void onConfirm(memberId, Boolean(found?.group.leaderName)); }}><div className="rounded-2xl bg-[#f3f6fa] p-4"><p className="text-xs font-bold uppercase tracking-[0.08em] text-[#6b7890]">Current leader</p><p className="mt-1 text-sm font-bold text-[#34465f]">{found?.group.leaderName ?? "No leader appointed"}</p></div><fieldset className="mt-4"><legend className="text-sm font-bold">Choose an existing member</legend><div className="mt-2 space-y-2">{candidates.length === 0 && <p className="rounded-2xl border border-dashed border-[#d8d9d6] bg-[#fafaf8] p-4 text-sm leading-6 text-[#6d747e]">There are no active members in this group yet. Invite the leader with a private link instead.</p>}{candidates.map((member) => <label key={member.id} className={`flex min-h-14 cursor-pointer items-center gap-3 rounded-2xl border p-3 ${memberId === member.id ? "border-[#c9856b] bg-[#fff7f3]" : "border-[#dedfdc] bg-white"}`}><input type="radio" name="leader" value={member.id} checked={memberId === member.id} onChange={() => setMemberId(member.id)} className="h-4 w-4 accent-[#a66349]" /><span><span className="block text-sm font-bold">{member.name}</span><span className="mt-0.5 block text-xs text-[#747b85]">{member.groupName} · {member.unitName ?? "No unit"}</span></span></label>)}</div></fieldset><div className="mt-4 rounded-2xl border border-[#e4d2ca] bg-[#fff7f3] p-4"><p className="text-sm font-bold text-[#5c382b]">Invite someone new</p><p className="mt-1 text-xs leading-5 text-[#7b5a4e]">Only their name is needed. You can send the private link by text, Signal, WhatsApp, or another trusted app.</p><button type="button" onClick={() => invitePreset && onInvite(invitePreset)} disabled={!invitePreset} className={`${buttonSecondary} mt-3 w-full sm:w-auto`}><LinkIcon className="h-4 w-4" />Invite new leader</button></div>{found?.group.leaderName && <p className="mt-4 text-sm leading-6 text-[#6d747e]">For a direct appointment, the current leader’s role ends when you save. For an invitation, the current leader stays active until the replacement finishes secure setup.</p>}<div className="mt-5 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end"><button type="button" onClick={onClose} className={buttonSecondary}>Cancel</button><button type="submit" disabled={!memberId} className={buttonPrimary}>Confirm existing member</button></div></form></Modal>;
}

function InviteDialog({ preset, snapshot, viewerRole, viewerGroupId, viewerUnitId, onClose, onConfirm }: { preset: InvitePreset; snapshot: ManagementSnapshot; viewerRole: ManagementSnapshot["viewer"]["role"]; viewerGroupId?: string; viewerUnitId?: string; onClose: () => void; onConfirm: (input: NewInvitation) => Promise<void> }) {
  const open = true;
  const initialAgeGroup = snapshot.ageGroups.find((item) => item.id === preset.ageGroupId) ?? snapshot.ageGroups.find((item) => !item.archived);
  const [recipient, setRecipient] = useState("");
  const [role, setRole] = useState<OrganizationRole>(preset.role ?? "member");
  const [ageGroupId, setAgeGroupId] = useState(preset.ageGroupId ?? initialAgeGroup?.id ?? "");
  const [groupId, setGroupId] = useState(preset.groupId ?? viewerGroupId ?? initialAgeGroup?.groups.find((item) => !item.archived)?.id ?? "");
  const [unitId, setUnitId] = useState(preset.role === "group_leader" ? "" : preset.unitId ?? viewerUnitId ?? "");
  const ageGroup = snapshot.ageGroups.find((item) => item.id === ageGroupId);
  const groups = ageGroup?.groups.filter((item) => !item.archived && (viewerRole === "app_admin" || item.id === viewerGroupId)) ?? [];
  const group = groups.find((item) => item.id === groupId);
  const units = group?.units.filter((item) => !item.archived) ?? [];
  const isLeaderInvite = preset.role === "group_leader";
  const valid = recipient.trim().length >= 2 && recipient.trim().length <= 80 && ageGroupId && groupId && (role !== "unit_leader" || unitId);
  return <Modal open={open} title={isLeaderInvite ? "Invite group leader" : "Create invitation"} description="Create a private one-use link. No email address is needed; share it by text or another trusted app." onClose={onClose}><form onSubmit={(event) => { event.preventDefault(); if (valid) void onConfirm({ recipient: recipient.trim(), role, ageGroupId, groupId, unitId: role === "group_leader" ? undefined : unitId || undefined, replacementForAppointmentId: preset.replacementForAppointmentId }); }} className="space-y-4"><div><label htmlFor="invite-name" className="text-sm font-bold">Recipient name</label><input id="invite-name" type="text" autoComplete="off" autoFocus minLength={2} maxLength={80} value={recipient} onChange={(event) => setRecipient(event.target.value)} placeholder={isLeaderInvite ? "Leader name" : "Member name"} className={`${fieldClass} mt-2`} /><p className="mt-2 text-xs leading-5 text-[#7b5a4e]">This label helps leaders identify the link. It does not verify the person’s identity.</p></div>{!isLeaderInvite && <><div><label htmlFor="invite-role" className="text-sm font-bold">Role</label><select id="invite-role" value={role} onChange={(event) => { const nextRole = event.target.value as OrganizationRole; setRole(nextRole); if (nextRole === "group_leader") setUnitId(""); }} className={`${fieldClass} mt-2`}><option value="member">Member</option><option value="unit_leader" disabled={viewerRole === "unit_leader"}>Unit leader</option><option value="group_leader" disabled={viewerRole !== "app_admin"}>Group leader</option></select>{role === "group_leader" && <p className="mt-2 text-xs leading-5 text-[#7c5a4d]">Group-leader invitations are app-admin only. If this group already has a leader, use Manage leader instead.</p>}</div><div className="grid gap-3 sm:grid-cols-2"><label className="text-sm font-bold">Age group<select value={ageGroupId} onChange={(event) => { const nextAgeGroup = snapshot.ageGroups.find((item) => item.id === event.target.value); setAgeGroupId(event.target.value); setGroupId(nextAgeGroup?.groups.find((item) => !item.archived)?.id ?? ""); setUnitId(""); }} className={`${fieldClass} mt-2 font-normal`}><option value="">Choose age group</option>{snapshot.ageGroups.filter((item) => !item.archived).map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label><label className="text-sm font-bold">Group<select value={groupId} onChange={(event) => { setGroupId(event.target.value); setUnitId(""); }} className={`${fieldClass} mt-2 font-normal`}><option value="">Choose group</option>{groups.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label></div><div><label htmlFor="invite-unit" className="text-sm font-bold">Unit {role === "unit_leader" ? "(required)" : "(optional)"}</label><select id="invite-unit" value={unitId} onChange={(event) => setUnitId(event.target.value)} disabled={role === "group_leader"} className={`${fieldClass} mt-2`}><option value="">No unit</option>{units.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></div></>}{isLeaderInvite && preset.currentLeaderName && <div className="rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm leading-6 text-amber-950"><span className="font-bold">{preset.currentLeaderName}</span> stays active until the invited replacement finishes secure setup.</div>}<div className="rounded-2xl border border-[#e4d2ca] bg-[#fff7f3] p-4"><p className="text-xs font-bold uppercase tracking-[0.08em] text-[#9a654f]">Placement carried by this invite</p><p className="mt-2 text-sm font-bold text-[#5c382b]">{ageGroup?.name ?? "Choose age group"} · {group?.name ?? "Choose group"}{unitId ? ` · ${units.find((unit) => unit.id === unitId)?.name}` : ""}</p><p className="mt-1 text-xs leading-5 text-[#7b5a4e]">Role: {role === "member" ? "Member" : role === "unit_leader" ? "Unit leader" : "Group leader"}. Link expires after 72 hours and can be revoked before acceptance.</p></div><div className="flex flex-col-reverse gap-2 pt-1 sm:flex-row sm:justify-end"><button type="button" onClick={onClose} className={buttonSecondary}>Cancel</button><button type="submit" disabled={!valid} className={buttonPrimary}><LinkIcon className="h-4 w-4" />Create invite link</button></div></form></Modal>;
}
