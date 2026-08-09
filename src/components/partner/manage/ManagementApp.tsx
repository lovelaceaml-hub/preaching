"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import type { ComponentType } from "react";
import { LoaderCircle, MessageCircle } from "lucide-react";
import { useSearchParams } from "next/navigation";
import { BuildingIcon, CopyIcon, LayersIcon, LinkIcon, PlusIcon, ShareIcon, ShieldIcon, UserCogIcon, UsersIcon } from "./icons";
import { InvitationsPanel } from "./InvitationsPanel";
import { MembersAccessPanel } from "./MembersAccessPanel";
import { OverviewPanel } from "./OverviewPanel";
import { PeoplePanel } from "./PeoplePanel";
import { StructurePanel, type ArchiveTarget, type EditStructureTarget, type LeaderTarget } from "./StructurePanel";
import { SupportPanel } from "./SupportPanel";
import { partnerManagementClient } from "./client";
import { buttonPrimary, buttonSecondary, Feedback, fieldClass, LoadingWorkspace, Modal } from "./ui";
import type { GroupRecord, InviteRecord, ManagementSnapshot, MemberRecord, MemberTitle, NewInvitation, OrganizationRole, PartnerManagementClient, UnitRecord } from "./types";
import { generatedGroupNames, generatedUnitNames } from "@/lib/partner/organization-names";
import { useWebShare } from "@/lib/use-web-share";

type Tab = "overview" | "structure" | "people" | "invitations" | "support" | "access";
type AddTarget = { kind: "age-group" | "group" | "unit"; ageGroupId?: string; groupId?: string; contextLabel?: string; startAt?: number };
type AddNodePayload =
  | { kind: "age-group"; name: string }
  | { kind: "group"; groups: Array<{ name: string; units: string[] }> }
  | { kind: "unit"; names: string[] };
type InvitePreset = Partial<Pick<NewInvitation, "role" | "ageGroupId" | "groupId" | "unitId" | "replacementForAppointmentId">> & {
  currentLeaderName?: string;
};

const TABS: { id: Tab; label: string; icon: ComponentType<{ className?: string }> }[] = [
  { id: "overview", label: "Overview", icon: BuildingIcon },
  { id: "structure", label: "Structure", icon: LayersIcon },
  { id: "people", label: "People", icon: UsersIcon },
  { id: "invitations", label: "Invitations", icon: LinkIcon },
  { id: "access", label: "Members & access", icon: UserCogIcon },
  { id: "support", label: "Support", icon: MessageCircle },
];

export function ManagementApp({ client = partnerManagementClient }: { client?: PartnerManagementClient }) {
  const searchParams = useSearchParams();
  const [snapshot, setSnapshot] = useState<ManagementSnapshot | null>(null);
  const [loadError, setLoadError] = useState("");
  const [tab, setTab] = useState<Tab>(() => searchParams.get("tab") === "support" ? "support" : searchParams.get("tab") === "access" ? "access" : "overview");
  const [selectedAgeGroupId, setSelectedAgeGroupId] = useState("");
  const [feedback, setFeedback] = useState<{ kind: "success" | "error"; text: string } | null>(null);
  const [archiveTarget, setArchiveTarget] = useState<ArchiveTarget | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<ArchiveTarget | null>(null);
  const [addTarget, setAddTarget] = useState<AddTarget | null>(null);
  const [editStructure, setEditStructure] = useState<EditStructureTarget | null>(null);
  const [editMember, setEditMember] = useState<MemberRecord | null>(null);
  const [leaderTarget, setLeaderTarget] = useState<LeaderTarget | null>(null);
  const [invitePreset, setInvitePreset] = useState<InvitePreset | null>(null);
  const [revokeInvite, setRevokeInvite] = useState<InviteRecord | null>(null);
  const [replaceInvite, setReplaceInvite] = useState<InviteRecord | null>(null);
  const [repairInviteTitle, setRepairInviteTitle] = useState<InviteRecord | null>(null);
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

  const manageableMembers = useMemo(() => {
    if (!snapshot) return [];
    if (snapshot.viewer.role === "app_admin") return snapshot.members;
    if (snapshot.viewer.role === "group_leader") {
      return snapshot.members.filter(
        (member) =>
          member.groupId === snapshot.viewer.groupId &&
          (member.role === "member" || member.role === "unit_leader"),
      );
    }
    return snapshot.members.filter(
      (member) =>
        member.role === "member" &&
        member.unitId === snapshot.viewer.unitId,
    );
  }, [snapshot]);

  const navigate = (nextTab: "structure" | "people" | "invitations") => setTab(nextTab);

  if (!snapshot && !loadError) return <LoadingWorkspace />;
  if (!snapshot) return (
    <div className="mx-auto max-w-xl rounded-[24px] border border-rose-200 bg-white p-6 text-center"><h1 className="text-xl font-bold text-[#2c3440]">Organization could not be loaded</h1><p role="alert" className="mt-2 text-sm leading-6 text-rose-800">{loadError}</p><button type="button" onClick={() => { setLoadError(""); void load(); }} className={`${buttonPrimary} mt-5`}>Try again</button></div>
  );
  const visibleTabs = snapshot.viewer.role === "app_admin"
    ? TABS
    : snapshot.viewer.role === "unit_leader"
      ? TABS.filter((item) => item.id !== "structure" && item.id !== "support" && item.id !== "access")
      : TABS.filter((item) => item.id !== "support" && item.id !== "access");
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
        <div><p className="text-sm font-semibold text-[#8f5a45]">Preaching Companion</p><h1 className="mt-1 text-2xl font-bold tracking-[-0.03em] sm:text-3xl">Organization</h1><p className="mt-1 text-sm text-[#777e88]">Signed in as {snapshot.viewer.name} · {roleLabel}</p></div>
        <div className="inline-flex items-center gap-2 self-start rounded-2xl border border-[#e4e5e2] bg-white px-3 py-2 text-sm font-bold text-[#535b66]"><ShieldIcon className="h-4 w-4 text-[#9b624c]" />{snapshot.viewer.scopeLabel}</div>
      </header>

      <nav aria-label="Organization sections" style={{ gridTemplateColumns: `repeat(${visibleTabs.length}, minmax(0, 1fr))` }} className="grid gap-1 rounded-[18px] border border-[#e4e5e2] bg-white p-1.5 shadow-[0_1px_3px_rgba(44,52,64,0.05)]">
        {visibleTabs.map((item) => { const Icon = item.icon; const openInvites = snapshot.invitations.filter((invite) => invite.status === "pending" || invite.status === "setting_up"); return <button key={item.id} type="button" aria-current={tab === item.id ? "page" : undefined} onClick={() => setTab(item.id)} className={`flex min-h-11 min-w-0 items-center justify-center gap-2 rounded-[13px] px-2 text-xs font-bold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#8f5844] sm:text-sm ${tab === item.id ? "bg-[#f5e4dc] text-[#75412e]" : "text-[#707782] hover:bg-[#f6f6f4]"}`}><Icon className="hidden h-4 w-4 sm:block" /><span className="truncate">{item.label}</span>{item.id === "invitations" && openInvites.length > 0 && <span className="hidden min-w-5 rounded-full bg-[#a84f35] px-1.5 py-0.5 text-[10px] text-white md:inline">{openInvites.length}</span>}</button>; })}
      </nav>

      {feedback && <Feedback kind={feedback.kind} onDismiss={() => setFeedback(null)}>{feedback.text}</Feedback>}

      {tab === "overview" && <OverviewPanel snapshot={snapshot} onNavigate={navigate} onSelectAgeGroup={setSelectedAgeGroupId} />}
      {tab === "structure" && <StructurePanel ageGroups={snapshot.ageGroups} selectedAgeGroupId={selectedAgeGroupId} viewerRole={snapshot.viewer.role} viewerGroupId={snapshot.viewer.groupId} onSelectAgeGroup={setSelectedAgeGroupId} onAdd={(kind, context) => {
        const ageGroup = snapshot.ageGroups.find((item) => item.id === context?.ageGroupId);
        const group = ageGroup?.groups.find((item) => item.id === context?.groupId);
        setAddTarget({
          kind,
          ...context,
          startAt: kind === "group"
            ? (ageGroup?.groups.filter((item) => !item.archived).length ?? 0) + 1
            : kind === "unit"
              ? group?.units.filter((item) => !item.archived).length ?? 0
              : 0,
        });
      }} onEdit={setEditStructure} onAppoint={setLeaderTarget} onArchive={setArchiveTarget} onDelete={setDeleteTarget} onRestore={async (target) => { await runAction(() => client.restoreNode(target), `${target.name} was restored.`); }} />}
      {tab === "people" && <PeoplePanel members={manageableMembers} ageGroups={snapshot.ageGroups} viewerRole={snapshot.viewer.role} viewerGroupId={snapshot.viewer.groupId} viewerUnitId={snapshot.viewer.unitId} onInvite={() => setInvitePreset({})} onEdit={setEditMember} />}
      {tab === "invitations" && <InvitationsPanel invitations={snapshot.invitations} ageGroups={snapshot.ageGroups} viewer={snapshot.viewer} onCreate={() => setInvitePreset({})} onResend={(invite) => { if (invite.title) setReplaceInvite(invite); else setRepairInviteTitle(invite); }} onRevoke={setRevokeInvite} busyId={busyId} />}
      {tab === "access" && snapshot.viewer.role === "app_admin" && <MembersAccessPanel />}
      {tab === "support" && snapshot.viewer.role === "app_admin" && <SupportPanel />}

      {addTarget && <AddNodeDialog key={`${addTarget.kind}-${addTarget.groupId ?? addTarget.ageGroupId ?? "root"}`} target={addTarget} onClose={() => setAddTarget(null)} onSubmit={async (payload) => {
        if (payload.kind === "age-group") {
          await client.createNode({ ...addTarget, name: payload.name });
        } else if (payload.kind === "group" && addTarget.ageGroupId) {
          await client.createNodes({ kind: "group", ageGroupId: addTarget.ageGroupId, groups: payload.groups });
        } else if (payload.kind === "unit" && addTarget.groupId) {
          await client.createNodes({ kind: "unit", groupId: addTarget.groupId, names: payload.names });
        }
        await load();
        const count = payload.kind === "group" ? payload.groups.length : payload.kind === "unit" ? payload.names.length : 1;
        setFeedback({ kind: "success", text: `${count} ${payload.kind === "age-group" ? "age group" : payload.kind}${count === 1 ? "" : "s"} added.` });
        setAddTarget(null);
      }} />}
      <ArchiveDialog key={archiveTarget?.id ?? "no-archive"} target={archiveTarget} client={client} onClose={() => setArchiveTarget(null)} onNavigate={(next) => { setArchiveTarget(null); setTab(next); }} onArchived={async (target) => { await load(); setArchiveTarget(null); setFeedback({ kind: "success", text: `${target.name} was archived. Its history remains available.` }); }} />
      <DeleteStructureDialog key={deleteTarget?.id ?? "no-delete"} target={deleteTarget} client={client} onClose={() => setDeleteTarget(null)} onDeleted={async (target) => { await load(); setDeleteTarget(null); setFeedback({ kind: "success", text: `${target.name} was permanently deleted. Historical references are anonymous.` }); }} />
      <EditNodeDialog key={editStructure?.id ?? "no-structure-edit"} target={editStructure} client={client} onClose={() => setEditStructure(null)} onSaved={async (name) => { await load(); setEditStructure(null); setFeedback({ kind: "success", text: `${name} was updated.` }); }} />
      <EditMemberDialog key={editMember?.id ?? "no-member-edit"} member={editMember} ageGroups={snapshot.ageGroups} client={client} onClose={() => setEditMember(null)} onSaved={async (name) => { await load(); setEditMember(null); setFeedback({ kind: "success", text: `${name} was updated.` }); }} />
      {leaderTarget && <LeaderDialog target={leaderTarget} snapshot={snapshot} client={client} onClose={() => setLeaderTarget(null)} onInvite={(preset) => { setLeaderTarget(null); setInvitePreset(preset); }} onSaved={async (message) => { await load(); setLeaderTarget(null); setFeedback({ kind: "success", text: message }); }} />}
      {invitePreset && <InviteDialog key={`${invitePreset.role ?? "general"}-${invitePreset.groupId ?? "open"}`} preset={invitePreset} snapshot={snapshot} viewerRole={snapshot.viewer.role} viewerGroupId={snapshot.viewer.groupId} viewerUnitId={snapshot.viewer.unitId} onClose={() => setInvitePreset(null)} onCreateNode={(input) => client.createNode(input)} onCreateNodes={(input) => client.createNodes(input)} onConfirm={async (input) => { let path = ""; const success = await runAction(async () => { const invite = await client.createInvitation(input); if (!invite.acceptPath) throw new Error("The invitation was created, but its private link was not returned."); path = invite.acceptPath; }, `Invitation created for ${input.recipient}.`); if (success) { setInvitePreset(null); setCreatedInvite({ path, recipient: input.recipient }); setTab("invitations"); } }} />}
      <InviteLinkDialog key={createdInvite?.path ?? "closed"} invite={createdInvite} inviterName={snapshot.viewer.name} onClose={() => setCreatedInvite(null)} />
      <RepairInviteTitleDialog key={repairInviteTitle?.id ?? "no-title-repair"} invite={repairInviteTitle} busy={Boolean(repairInviteTitle && busyId === repairInviteTitle.id)} onClose={() => setRepairInviteTitle(null)} onReplace={async (title) => { const invite = repairInviteTitle; if (!invite) return; setBusyId(invite.id); let path = ""; const success = await runAction(async () => { const fresh = await client.resendInvitation(invite.id, title); if (!fresh.acceptPath) throw new Error("The replacement invitation was created, but its private link was not returned."); path = fresh.acceptPath; }, `A titled replacement invitation was created for ${invite.recipient}.`); setBusyId(""); if (success) { setRepairInviteTitle(null); setCreatedInvite({ path, recipient: invite.recipient }); } }} />
      <Modal open={Boolean(replaceInvite)} title="Replace invitation link?" description="The existing link will stop working immediately." onClose={() => setReplaceInvite(null)}>{replaceInvite && <div><div className="rounded-2xl bg-[#f6f6f4] p-4"><p className="font-bold">{replaceInvite.recipient}</p><p className="mt-1 text-sm text-[#707782]">{replaceInvite.ageGroupName} · {replaceInvite.groupName}{replaceInvite.unitName ? ` · ${replaceInvite.unitName}` : ""}</p></div><p className="mt-4 text-sm leading-6 text-[#6d747e]">{replaceInvite.status === "setting_up" ? "This person has started account setup. Replacing the link cancels that setup, and they must begin again with the new link." : "Use this when the original link expired, was shared incorrectly, or should no longer be trusted."}</p><div className="mt-5 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end"><button type="button" onClick={() => setReplaceInvite(null)} className={buttonSecondary}>Keep existing link</button><button type="button" disabled={busyId === replaceInvite.id} onClick={async () => { const invite = replaceInvite; setBusyId(invite.id); let path = ""; const success = await runAction(async () => { const fresh = await client.resendInvitation(invite.id); if (!fresh.acceptPath) throw new Error("The replacement invitation was created, but its private link was not returned."); path = fresh.acceptPath; }, `A replacement invitation link was created for ${invite.recipient}.`); setBusyId(""); if (success) { setReplaceInvite(null); setCreatedInvite({ path, recipient: invite.recipient }); } }} className={buttonPrimary}><LinkIcon className="h-4 w-4" />{busyId === replaceInvite.id ? "Replacing…" : "Replace link"}</button></div></div>}</Modal>
      <Modal open={Boolean(revokeInvite)} title="Revoke invitation?" description="The existing invitation link will stop working immediately." onClose={() => setRevokeInvite(null)}>{revokeInvite && <div><div className="rounded-2xl bg-[#f6f6f4] p-4"><p className="font-bold">{revokeInvite.recipient}</p><p className="mt-1 text-sm text-[#707782]">{revokeInvite.ageGroupName} · {revokeInvite.groupName}{revokeInvite.unitName ? ` · ${revokeInvite.unitName}` : ""}</p></div><p className="mt-4 text-sm leading-6 text-[#6d747e]">No accepted membership or history will be removed. You can create a corrected invitation later.</p><div className="mt-5 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end"><button type="button" onClick={() => setRevokeInvite(null)} className={buttonSecondary}>Keep invitation</button><button type="button" onClick={async () => { const invite = revokeInvite; setBusyId(invite.id); const success = await runAction(async () => { await client.revokeInvitation(invite.id); }, `Invitation to ${invite.recipient} was revoked.`); setBusyId(""); if (success) setRevokeInvite(null); }} className="inline-flex min-h-11 items-center justify-center rounded-2xl bg-rose-700 px-4 py-2.5 text-sm font-bold text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-700 focus-visible:ring-offset-2">Revoke invitation</button></div></div>}</Modal>
    </div>
  );
}

function RepairInviteTitleDialog({
  invite,
  busy,
  onClose,
  onReplace,
}: {
  invite: InviteRecord | null;
  busy: boolean;
  onClose: () => void;
  onReplace: (title: MemberTitle) => Promise<void>;
}) {
  const [title, setTitle] = useState<MemberTitle | "">("");
  return (
    <Modal
      open={Boolean(invite)}
      title="Choose title before replacing"
      description="This invitation was created before titles were required. The old link will stop working."
      onClose={onClose}
    >
      {invite && (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            if (title) void onReplace(title);
          }}
        >
          <div className="rounded-2xl bg-[#f6f6f4] p-4">
            <p className="font-bold">{invite.recipient}</p>
            <p className="mt-1 text-sm text-[#707782]">
              {invite.ageGroupName} · {invite.groupName}
              {invite.unitName ? ` · ${invite.unitName}` : ""}
            </p>
          </div>
          <label className="mt-4 block text-sm font-bold">
            Member title
            <select
              required
              autoFocus
              value={title}
              onChange={(event) => setTitle(event.target.value as MemberTitle)}
              className={`${fieldClass} mt-2 font-normal`}
            >
              <option value="">Choose title</option>
              {TITLE_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          </label>
          <div className="mt-5 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <button type="button" onClick={onClose} className={buttonSecondary}>
              Keep existing link
            </button>
            <button type="submit" disabled={busy || !title} className={buttonPrimary}>
              <LinkIcon className="h-4 w-4" />
              {busy ? "Replacing…" : "Replace with titled link"}
            </button>
          </div>
        </form>
      )}
    </Modal>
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
    ? `${inviterName} created a private Preaching Companion invitation for ${invite.recipient}. Open this one-use link within 72 hours.`
    : "";
  const canShare = useWebShare();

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
        title: "Preaching Companion invitation",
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

function AddNodeDialog({ target, onClose, onSubmit }: { target: AddTarget; onClose: () => void; onSubmit: (payload: AddNodePayload) => Promise<void> }) {
  const [name, setName] = useState("");
  const [count, setCount] = useState(1);
  const [unitsPerGroup, setUnitsPerGroup] = useState(target.kind === "group" ? 1 : 0);
  const [groupNames, setGroupNames] = useState<Record<number, string>>({});
  const [unitNames, setUnitNames] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const label = target.kind === "age-group" ? "age group" : target.kind;
  const groups = generatedGroupNames(count, target.startAt || 1).map((generated, groupIndex) => ({
    name: groupNames[groupIndex] ?? generated,
    units: generatedUnitNames(unitsPerGroup).map((unit, unitIndex) => unitNames[`${groupIndex}-${unitIndex}`] ?? unit),
  }));
  const units = generatedUnitNames(count, target.startAt ?? 0).map((generated, index) => unitNames[String(index)] ?? generated);
  const valid = target.kind === "age-group"
    ? name.trim().length >= 2
    : target.kind === "group"
      ? groups.every((group) => group.name.trim().length >= 2 && group.units.every((unit) => unit.trim().length >= 2))
      : units.every((unit) => unit.trim().length >= 2);
  return <Modal open title={`Add ${label}`} description={target.contextLabel ? `This will be added inside ${target.contextLabel}.` : "Create a flexible organization level without changing code."} onClose={onClose}><form onSubmit={async (event) => { event.preventDefault(); if (!valid || busy) return; setBusy(true); setError(""); try { await onSubmit(target.kind === "age-group" ? { kind: "age-group", name: name.trim() } : target.kind === "group" ? { kind: "group", groups: groups.map((group) => ({ name: group.name.trim(), units: group.units.map((unit) => unit.trim()) })) } : { kind: "unit", names: units.map((unit) => unit.trim()) }); } catch (reason) { setError(reason instanceof Error ? reason.message : `The ${label} could not be created.`); } finally { setBusy(false); } }}>
    {error && <div className="mb-4"><Feedback kind="error">{error}</Feedback></div>}
    {target.kind === "age-group" ? <><label className="text-sm font-bold" htmlFor="node-name">Name</label><input id="node-name" autoFocus disabled={busy} value={name} onChange={(event) => setName(event.target.value)} placeholder="Example: Male Young Adults" className={`${fieldClass} mt-2`} /></> : <>
      <div className={`grid gap-3 ${target.kind === "group" ? "sm:grid-cols-2" : ""}`}>
        <NumberStepper label={target.kind === "group" ? "How many groups?" : "How many units?"} value={count} min={1} max={target.kind === "group" ? 25 : 52} onChange={setCount} />
        {target.kind === "group" && <NumberStepper label="Units per group" value={unitsPerGroup} min={0} max={26} onChange={setUnitsPerGroup} />}
      </div>
      <div className="mt-4 max-h-[42dvh] space-y-3 overflow-y-auto rounded-2xl border border-[#e4e5e2] bg-[#fafaf8] p-3">
        {target.kind === "group" ? groups.map((group, groupIndex) => <div key={groupIndex} className="rounded-xl bg-white p-3"><label className="text-xs font-bold text-[#616873]">Group {groupIndex + 1} name<input value={group.name} onChange={(event) => setGroupNames((current) => ({ ...current, [groupIndex]: event.target.value }))} className={`${fieldClass} mt-1`} /></label>{group.units.length > 0 && <div className="mt-2 grid gap-2 sm:grid-cols-2">{group.units.map((unit, unitIndex) => <label key={unitIndex} className="text-xs font-bold text-[#777e88]">Unit {unitIndex + 1}<input value={unit} onChange={(event) => setUnitNames((current) => ({ ...current, [`${groupIndex}-${unitIndex}`]: event.target.value }))} className={`${fieldClass} mt-1`} /></label>)}</div>}</div>) : units.map((unit, index) => <label key={index} className="block text-xs font-bold text-[#616873]">Unit {index + 1} name<input value={unit} onChange={(event) => setUnitNames((current) => ({ ...current, [String(index)]: event.target.value }))} className={`${fieldClass} mt-1`} /></label>)}
      </div>
    </>}
    <p className="mt-2 text-xs leading-5 text-[#7b828c]">Generated names are editable. Everything shown here is created together, or nothing is changed.</p>
    <div className="mt-5 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end"><button type="button" disabled={busy} onClick={onClose} className={buttonSecondary}>Cancel</button><button type="submit" disabled={busy || !valid} aria-busy={busy} className={buttonPrimary}>{busy ? <LoaderCircle className="h-4 w-4 animate-spin" aria-hidden="true" /> : <PlusIcon className="h-4 w-4" />}{busy ? `Creating ${label}${count > 1 ? "s" : ""}…` : `Add ${target.kind === "age-group" ? "age group" : `${count} ${label}${count > 1 ? "s" : ""}`}`}</button></div>
  </form></Modal>;
}

function NumberStepper({ label, value, min, max, onChange }: { label: string; value: number; min: number; max: number; onChange: (value: number) => void }) {
  return <label className="text-sm font-bold">{label}<input type="number" inputMode="numeric" min={min} max={max} value={value} onChange={(event) => onChange(Math.max(min, Math.min(max, Number(event.target.value) || min)))} className={`${fieldClass} mt-2`} /></label>;
}

function ArchiveDialog({ target, client, onClose, onNavigate, onArchived }: { target: ArchiveTarget | null; client: PartnerManagementClient; onClose: () => void; onNavigate: (tab: "people" | "invitations" | "structure") => void; onArchived: (target: ArchiveTarget) => Promise<void> }) {
  const [preview, setPreview] = useState<Awaited<ReturnType<PartnerManagementClient["previewArchive"]>> | null>(null);
  const [busy, setBusy] = useState(Boolean(target));
  const [error, setError] = useState("");
  useEffect(() => {
    if (!target) return;
    let active = true;
    void client.previewArchive({ kind: target.kind, id: target.id })
      .then((result) => { if (active) setPreview(result); })
      .catch((reason: unknown) => { if (active) setError(reason instanceof Error ? reason.message : "Archive impact could not be checked."); })
      .finally(() => { if (active) setBusy(false); });
    return () => { active = false; };
  }, [client, target]);

  async function confirm() {
    if (!target || !preview?.canArchive) return;
    setBusy(true);
    setError("");
    try {
      await client.archiveNode({ kind: target.kind, id: target.id });
      await onArchived(target);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "The record could not be archived.");
      try {
        setPreview(await client.previewArchive({ kind: target.kind, id: target.id }));
      } catch {
        // Keep the actionable commit error visible in the dialog.
      }
    } finally {
      setBusy(false);
    }
  }

  return <Modal open={Boolean(target)} title={`Archive ${target?.name ?? "item"}?`} description="The impact is checked again when you confirm, so this action cannot fail silently." onClose={onClose}>{target && <div>{busy && !preview && <p role="status" className="rounded-2xl bg-[#f3f6fa] p-4 text-sm font-semibold text-[#536b8f]">Checking people, leaders, invitations, and empty child records…</p>}{error && <Feedback kind="error">{error}</Feedback>}{preview && <>{preview.blockers.length > 0 ? <div className="rounded-2xl border border-amber-200 bg-amber-50 p-4 text-amber-950"><p className="text-sm font-bold">Archive is blocked</p><div className="mt-3 space-y-3">{preview.blockers.map((blocker) => <div key={blocker.kind} className="flex flex-col justify-between gap-2 rounded-xl bg-white/70 p-3 sm:flex-row sm:items-center"><div><p className="text-sm font-bold">{blocker.count} {blocker.kind}</p><p className="text-xs leading-5">{blocker.message}</p></div><button type="button" onClick={() => onNavigate(blocker.action === "review_people" ? "people" : blocker.action === "review_invitations" ? "invitations" : "structure")} className={buttonSecondary}>{blocker.action === "review_people" ? "Review people" : blocker.action === "review_invitations" ? "Review invitations" : "Edit leader"}</button></div>)}</div></div> : <div className="rounded-2xl border border-emerald-200 bg-emerald-50 p-4 text-emerald-950"><p className="text-sm font-bold">Ready to archive</p><p className="mt-1 text-sm leading-6">No active people, leaders, or setup invitations remain.</p></div>}{preview.emptyDescendants.length > 0 && <div className="mt-4 rounded-2xl bg-[#f6f6f4] p-4"><p className="text-sm font-bold">Archived together</p><ul className="mt-2 space-y-1 text-sm text-[#606873]">{preview.emptyDescendants.map((item) => <li key={item.id}>{item.name} ({item.type})</li>)}</ul></div>}</>}<p className="mt-4 text-sm leading-6 text-[#6d747e]">Nothing is permanently deleted. Restore is available from Archived records; parents must be restored before children.</p><div className="mt-5 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end"><button type="button" onClick={onClose} className={buttonSecondary}>Keep active</button><button type="button" disabled={busy || !preview?.canArchive} onClick={() => void confirm()} className="inline-flex min-h-11 items-center justify-center rounded-2xl bg-[#82442f] px-4 py-2.5 text-sm font-bold text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#82442f] focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50">{busy ? "Archiving…" : `Archive ${target.kind}`}</button></div></div>}</Modal>;
}

function DeleteStructureDialog({ target, client, onClose, onDeleted }: { target: ArchiveTarget | null; client: PartnerManagementClient; onClose: () => void; onDeleted: (target: ArchiveTarget) => Promise<void> }) {
  const [preview, setPreview] = useState<Awaited<ReturnType<PartnerManagementClient["previewDelete"]>> | null>(null);
  const [confirmName, setConfirmName] = useState("");
  const [busy, setBusy] = useState(Boolean(target));
  const [error, setError] = useState("");
  useEffect(() => {
    if (!target) return;
    let active = true;
    void client.previewDelete({ kind: target.kind, id: target.id })
      .then((result) => { if (active) setPreview(result); })
      .catch((reason: unknown) => { if (active) setError(reason instanceof Error ? reason.message : "Delete impact could not be checked."); })
      .finally(() => { if (active) setBusy(false); });
    return () => { active = false; };
  }, [client, target]);
  async function confirm() {
    if (!target || !preview?.canDelete) return;
    setBusy(true);
    setError("");
    try {
      await client.deleteNode({ kind: target.kind, id: target.id, confirmName: confirmName.trim() || undefined });
      await onDeleted(target);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Permanent deletion could not be completed.");
    } finally {
      setBusy(false);
    }
  }
  const confirmed = Boolean(preview && (!preview.requiresTypedName || confirmName.trim() === preview.name));
  return <Modal open={Boolean(target)} title={`Permanently delete ${target?.name ?? "record"}?`} description="This cannot be undone. The impact is checked again when you confirm." onClose={onClose}>{target && <div>{busy && !preview && <p role="status" className="rounded-2xl bg-[#f3f6fa] p-4 text-sm font-semibold">Checking accounts, roles, invitations, and history…</p>}{error && <Feedback kind="error">{error}</Feedback>}{preview && <><div className={`rounded-2xl border p-4 ${preview.canDelete ? "border-rose-200 bg-rose-50" : "border-amber-200 bg-amber-50"}`}><p className="text-sm font-bold">{preview.canDelete ? "Permanent deletion is available" : "Deletion is blocked"}</p><p className="mt-2 text-sm leading-6">{preview.warning}</p><dl className="mt-3 grid grid-cols-2 gap-2 text-xs">{Object.entries(preview.impact).filter(([, count]) => Number(count) > 0).map(([label, count]) => <div key={label} className="rounded-xl bg-white/75 p-2"><dt className="capitalize text-[#6d747e]">{label}</dt><dd className="mt-0.5 text-base font-bold">{count}</dd></div>)}</dl></div>{preview.requiresTypedName && preview.canDelete && <label className="mt-4 block text-sm font-bold">Type <span className="text-rose-700">{preview.name}</span> to confirm<input value={confirmName} onChange={(event) => setConfirmName(event.target.value)} autoComplete="off" className={`${fieldClass} mt-2`} /></label>}</>}<div className="mt-5 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end"><button type="button" disabled={busy} onClick={onClose} className={buttonSecondary}>Cancel</button><button type="button" disabled={busy || !preview?.canDelete || !confirmed} onClick={() => void confirm()} className="min-h-11 rounded-2xl bg-rose-700 px-4 text-sm font-bold text-white disabled:opacity-50">{busy ? "Deleting…" : "Delete permanently"}</button></div></div>}</Modal>;
}

function EditNodeDialog({ target, client, onClose, onSaved }: { target: EditStructureTarget | null; client: PartnerManagementClient; onClose: () => void; onSaved: (name: string) => Promise<void> }) {
  const [name, setName] = useState(target?.name ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  return <Modal open={Boolean(target)} title={`Edit ${target?.kind.replace("-", " ") ?? "record"}`} description="Renaming keeps placements, schedules, and history connected." onClose={onClose}>{target && <form onSubmit={async (event) => { event.preventDefault(); setBusy(true); setError(""); try { await client.updateNode({ kind: target.kind, id: target.id, name: name.trim() }); await onSaved(name.trim()); } catch (reason) { setError(reason instanceof Error ? reason.message : "The name could not be saved."); } finally { setBusy(false); } }}>{error && <div className="mb-4"><Feedback kind="error">{error}</Feedback></div>}<label className="text-sm font-bold" htmlFor="edit-node-name">Name</label><input id="edit-node-name" autoFocus value={name} onChange={(event) => setName(event.target.value)} className={`${fieldClass} mt-2`} /><div className="mt-5 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end"><button type="button" onClick={onClose} className={buttonSecondary}>Cancel</button><button type="submit" disabled={busy || name.trim().length < 2} className={buttonPrimary}>{busy ? "Saving…" : "Save changes"}</button></div></form>}</Modal>;
}

const TITLE_OPTIONS: Array<{ value: MemberTitle; label: string }> = [
  { value: "pastor", label: "Pastor" },
  { value: "elder", label: "Elder" },
  { value: "missionary", label: "Missionary" },
  { value: "deacon", label: "Deacon" },
  { value: "brother", label: "Brother" },
  { value: "sister", label: "Sister" },
];

function EditMemberDialog({ member, ageGroups, client, onClose, onSaved }: { member: MemberRecord | null; ageGroups: ManagementSnapshot["ageGroups"]; client: PartnerManagementClient; onClose: () => void; onSaved: (name: string) => Promise<void> }) {
  const [name, setName] = useState(member?.name ?? "");
  const [title, setTitle] = useState<MemberTitle | "">(member?.title ?? "");
  const [ageGroupId, setAgeGroupId] = useState(member?.ageGroupId ?? "");
  const [groupId, setGroupId] = useState(member?.groupId ?? "");
  const [unitId, setUnitId] = useState(member?.unitId ?? "");
  const [status, setStatus] = useState<"active" | "inactive">(member?.status === "inactive" ? "inactive" : "active");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [deletePreview, setDeletePreview] = useState<Awaited<ReturnType<PartnerManagementClient["previewDeleteMember"]>> | null>(null);
  const [deleteName, setDeleteName] = useState("");
  const ageGroup = ageGroups.find((item) => item.id === ageGroupId);
  const groups = ageGroup?.groups.filter((item) => !item.archived) ?? [];
  const units = groups.find((item) => item.id === groupId)?.units.filter((item) => !item.archived) ?? [];
  return <Modal open={Boolean(member)} title="Edit member" description="Update the title, name, placement, or account status. Active leaders must be ended or replaced before they move." onClose={onClose}>{member && <form className="space-y-4" onSubmit={async (event) => { event.preventDefault(); if (!title) return; setBusy(true); setError(""); try { await client.updateMember({ membershipId: member.membershipId, displayName: name.trim(), title }); const placementChanged = ageGroupId !== member.ageGroupId || groupId !== member.groupId || (unitId || undefined) !== member.unitId; if (member.status === "inactive" && status === "active") { await client.restoreMember({ membershipId: member.membershipId, reason: "Account status changed in member editor", ageGroupId, groupId, unitId: unitId || undefined }); } else if (placementChanged) { await client.moveMember({ membershipId: member.membershipId, ageGroupId, groupId, unitId: unitId || undefined }); } if (status === "inactive") await client.deactivateMember({ membershipId: member.membershipId, reason: "Account status changed in member editor" }); await onSaved(name.trim()); } catch (reason) { setError(reason instanceof Error ? reason.message : "The member could not be updated."); } finally { setBusy(false); } }}>{error && <Feedback kind="error">{error}</Feedback>}<div className="grid gap-3 sm:grid-cols-[180px_1fr]"><label className="text-sm font-bold">Title<select required value={title} onChange={(event) => setTitle(event.target.value as MemberTitle)} className={`${fieldClass} mt-2 font-normal`}><option value="">Choose title</option>{TITLE_OPTIONS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}</select></label><label className="text-sm font-bold">Full name<input required minLength={2} maxLength={80} value={name} onChange={(event) => setName(event.target.value)} className={`${fieldClass} mt-2 font-normal`} /></label></div><div className="grid gap-3 sm:grid-cols-2"><label className="text-sm font-bold">Age group<select value={ageGroupId} onChange={(event) => { const next = ageGroups.find((item) => item.id === event.target.value); setAgeGroupId(event.target.value); setGroupId(next?.groups.find((item) => !item.archived)?.id ?? ""); setUnitId(""); }} className={`${fieldClass} mt-2 font-normal`}>{ageGroups.filter((item) => !item.archived).map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label><label className="text-sm font-bold">Group<select value={groupId} onChange={(event) => { setGroupId(event.target.value); setUnitId(""); }} className={`${fieldClass} mt-2 font-normal`}>{groups.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label></div><div className="grid gap-3 sm:grid-cols-2"><label className="text-sm font-bold">Unit<select value={unitId} onChange={(event) => setUnitId(event.target.value)} className={`${fieldClass} mt-2 font-normal`}><option value="">No unit</option>{units.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label><label className="text-sm font-bold">Account status<select value={status} onChange={(event) => setStatus(event.target.value as "active" | "inactive")} className={`${fieldClass} mt-2 font-normal`}><option value="active">Active</option><option value="inactive">Inactive</option></select></label></div>{!member.title && <p className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm font-semibold text-amber-900">Title needed: choose the person’s correct title before saving.</p>}{deletePreview ? <div className="rounded-2xl border border-rose-200 bg-rose-50 p-4"><p className="text-sm font-bold">{deletePreview.canDelete ? "Permanent deletion" : "Deletion blocked"}</p><p className="mt-1 text-sm leading-6">{deletePreview.warning}</p>{deletePreview.requiresTypedName && deletePreview.canDelete && <label className="mt-3 block text-sm font-bold">Type {deletePreview.name}<input value={deleteName} onChange={(event) => setDeleteName(event.target.value)} className={`${fieldClass} mt-2 bg-white`} /></label>}<div className="mt-3 flex flex-wrap justify-end gap-2"><button type="button" onClick={() => { setDeletePreview(null); setDeleteName(""); }} className={buttonSecondary}>Keep member</button><button type="button" disabled={busy || !deletePreview.canDelete || (deletePreview.requiresTypedName && deleteName.trim() !== deletePreview.name)} onClick={async () => { if (!member.membershipId) return; setBusy(true); setError(""); try { await client.deleteMember(member.membershipId, deleteName.trim() || undefined); await onSaved("Deleted member"); } catch (reason) { setError(reason instanceof Error ? reason.message : "The member could not be deleted."); } finally { setBusy(false); } }} className="min-h-11 rounded-2xl bg-rose-700 px-4 text-sm font-bold text-white disabled:opacity-50">{busy ? "Deleting…" : "Delete permanently"}</button></div></div> : <button type="button" disabled={busy || !member.membershipId} onClick={async () => { if (!member.membershipId) return; setBusy(true); setError(""); try { setDeletePreview(await client.previewDeleteMember(member.membershipId)); } catch (reason) { setError(reason instanceof Error ? reason.message : "Delete impact could not be checked."); } finally { setBusy(false); } }} className="min-h-11 rounded-xl text-left text-sm font-bold text-rose-700">Delete member permanently…</button>}<div className="flex flex-col-reverse gap-2 pt-1 sm:flex-row sm:justify-end"><button type="button" onClick={onClose} className={buttonSecondary}>Cancel</button><button type="submit" disabled={busy || !title || name.trim().length < 2 || !ageGroupId || !groupId} className={buttonPrimary}>{busy ? "Saving…" : "Save member"}</button></div></form>}</Modal>;
}

function LeaderDialog({ target, snapshot, client, onClose, onInvite, onSaved }: { target: LeaderTarget; snapshot: ManagementSnapshot; client: PartnerManagementClient; onClose: () => void; onInvite: (preset: InvitePreset) => void; onSaved: (message: string) => Promise<void> }) {
  const [memberId, setMemberId] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const found = useMemo(() => snapshot.ageGroups.flatMap((ageGroup) => ageGroup.groups.map((group) => ({ ageGroup, group, unit: group.units.find((unit) => unit.id === target.unitId) }))).find((item) => item.group.id === target.groupId), [snapshot.ageGroups, target.groupId, target.unitId]);
  const currentLeaderName = target.role === "group_leader" ? found?.group.leaderName : found?.unit?.leaderName;
  const currentAppointmentId = target.role === "group_leader" ? found?.group.leaderAppointmentId : found?.unit?.leaderAppointmentId;
  const candidates = snapshot.members.filter((member) => member.groupId === target.groupId && (target.role === "group_leader" || member.unitId === target.unitId) && member.status === "active");
  const invitePreset: InvitePreset | null = found ? { role: target.role, ageGroupId: found.ageGroup.id, groupId: found.group.id, unitId: target.unitId, replacementForAppointmentId: currentAppointmentId, currentLeaderName } : null;
  const roleLabel = target.role === "group_leader" ? "group leader" : "unit leader";
  return <Modal open title={currentLeaderName ? `Edit ${roleLabel}` : `Add ${roleLabel}`} description={found ? `${found.ageGroup.name} · ${found.group.name}${found.unit ? ` · ${found.unit.name}` : ""}. Appoint an existing member, invite someone new, replace the current leader, or end the role.` : undefined} onClose={onClose}><form onSubmit={async (event) => { event.preventDefault(); if (!memberId) return; setBusy(true); setError(""); try { await client.appointLeader({ role: target.role, groupId: target.groupId, unitId: target.unitId, memberId, replaceCurrent: Boolean(currentLeaderName) }); const member = snapshot.members.find((item) => item.id === memberId); await onSaved(`${member?.name ?? "The selected member"} is now the ${roleLabel}.`); } catch (reason) { setError(reason instanceof Error ? reason.message : "The leader could not be updated."); } finally { setBusy(false); } }}>{error && <div className="mb-4"><Feedback kind="error">{error}</Feedback></div>}<div className="rounded-2xl bg-[#f3f6fa] p-4"><p className="text-xs font-bold uppercase tracking-[0.08em] text-[#6b7890]">Current leader</p><p className="mt-1 text-sm font-bold text-[#34465f]">{currentLeaderName ?? "No leader appointed"}</p>{currentAppointmentId && <button type="button" disabled={busy} onClick={async () => { setBusy(true); setError(""); try { await client.endLeader(currentAppointmentId); await onSaved(`${currentLeaderName}'s ${roleLabel} role ended.`); } catch (reason) { setError(reason instanceof Error ? reason.message : "The role could not be ended."); } finally { setBusy(false); } }} className="mt-3 min-h-11 rounded-xl px-3 text-sm font-bold text-rose-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-700">End role</button>}</div><fieldset className="mt-4"><legend className="text-sm font-bold">Choose an existing member</legend><div className="mt-2 space-y-2">{candidates.length === 0 && <p className="rounded-2xl border border-dashed border-[#d8d9d6] bg-[#fafaf8] p-4 text-sm leading-6 text-[#6d747e]">There are no eligible active members in this scope. Invite the leader with a private link instead.</p>}{candidates.map((member) => <label key={member.id} className={`flex min-h-14 cursor-pointer items-center gap-3 rounded-2xl border p-3 ${memberId === member.id ? "border-[#c9856b] bg-[#fff7f3]" : "border-[#dedfdc] bg-white"}`}><input type="radio" name="leader" value={member.id} checked={memberId === member.id} onChange={() => setMemberId(member.id)} className="h-4 w-4 accent-[#a66349]" /><span><span className="block text-sm font-bold">{member.name}</span><span className="mt-0.5 block text-xs text-[#747b85]">{member.groupName} · {member.unitName ?? "No unit"}</span></span></label>)}</div></fieldset><div className="mt-4 rounded-2xl border border-[#e4d2ca] bg-[#fff7f3] p-4"><p className="text-sm font-bold text-[#5c382b]">Invite someone new</p><p className="mt-1 text-xs leading-5 text-[#7b5a4e]">The private invitation carries their title, role, and placement.</p><button type="button" onClick={() => invitePreset && onInvite(invitePreset)} disabled={!invitePreset} className={`${buttonSecondary} mt-3 w-full sm:w-auto`}><LinkIcon className="h-4 w-4" />Invite new leader</button></div>{currentLeaderName && <p className="mt-4 text-sm leading-6 text-[#6d747e]">A direct appointment ends the current role immediately. An invited replacement takes over only after completing account setup.</p>}<div className="mt-5 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end"><button type="button" onClick={onClose} className={buttonSecondary}>Cancel</button><button type="submit" disabled={busy || !memberId} className={buttonPrimary}>{busy ? "Saving…" : "Confirm existing member"}</button></div></form></Modal>;
}

function InviteDialog({ preset, snapshot, viewerRole, viewerGroupId, viewerUnitId, onClose, onCreateNode, onCreateNodes, onConfirm }: { preset: InvitePreset; snapshot: ManagementSnapshot; viewerRole: ManagementSnapshot["viewer"]["role"]; viewerGroupId?: string; viewerUnitId?: string; onClose: () => void; onCreateNode: PartnerManagementClient["createNode"]; onCreateNodes: PartnerManagementClient["createNodes"]; onConfirm: (input: NewInvitation) => Promise<void> }) {
  const initialAgeGroup = snapshot.ageGroups.find((item) => item.id === preset.ageGroupId) ?? snapshot.ageGroups.find((item) => !item.archived);
  const [recipient, setRecipient] = useState("");
  const [title, setTitle] = useState<MemberTitle | "">("");
  const [role, setRole] = useState<OrganizationRole>(preset.role ?? "member");
  const [ageGroupId, setAgeGroupId] = useState(preset.ageGroupId ?? initialAgeGroup?.id ?? "");
  const [groupId, setGroupId] = useState(preset.groupId ?? viewerGroupId ?? initialAgeGroup?.groups.find((item) => !item.archived)?.id ?? "");
  const [unitId, setUnitId] = useState(preset.role === "group_leader" ? "" : preset.unitId ?? viewerUnitId ?? "");
  const [grantAppAdmin, setGrantAppAdmin] = useState(false);
  const [grantGroupLeader, setGrantGroupLeader] = useState(false);
  const [grantUnitLeader, setGrantUnitLeader] = useState(false);
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [createdGroups, setCreatedGroups] = useState<Array<GroupRecord & { ageGroupId: string }>>([]);
  const [createdUnits, setCreatedUnits] = useState<Array<UnitRecord & { groupId: string }>>([]);
  const [creating, setCreating] = useState<"group" | "unit" | null>(null);
  const [newStructureName, setNewStructureName] = useState("");
  const [newGroupUnitCount, setNewGroupUnitCount] = useState(1);
  const [structureBusy, setStructureBusy] = useState(false);
  const [structureError, setStructureError] = useState("");
  const ageGroup = snapshot.ageGroups.find((item) => item.id === ageGroupId);
  const groups = [
    ...(ageGroup?.groups.filter((item) => !item.archived && (viewerRole === "app_admin" || item.id === viewerGroupId)) ?? []),
    ...createdGroups.filter((item) => item.ageGroupId === ageGroupId),
  ];
  const group = groups.find((item) => item.id === groupId);
  const units = [
    ...(group?.units.filter((item) => !item.archived) ?? []),
    ...createdUnits.filter((item) => item.groupId === groupId),
  ];
  const selectedUnit = units.find((item) => item.id === unitId);
  const isLeaderInvite = Boolean(preset.role);
  const valid = recipient.trim().length >= 2 && recipient.trim().length <= 80 && title && ageGroupId && groupId && ((role !== "unit_leader" && !grantUnitLeader) || unitId);
  async function createStructure() {
    if (!creating || newStructureName.trim().length < 2) return;
    setStructureBusy(true);
    setStructureError("");
    try {
      if (creating === "group") {
        const created = await onCreateNodes({
          kind: "group",
          ageGroupId,
          groups: [{
            name: newStructureName.trim(),
            units: generatedUnitNames(newGroupUnitCount),
          }],
        });
        if (created.type !== "group" || !created.groups[0]) {
          throw new Error("The group result could not be read.");
        }
        const group = created.groups[0];
        setCreatedGroups((current) => [...current, {
          id: group.id,
          name: group.name,
          ageGroupId,
          memberCount: 0,
          units: group.units.map((unit) => ({ ...unit, memberCount: 0 })),
        }]);
        setGroupId(group.id);
        setUnitId(group.units[0]?.id ?? "");
      } else {
        const created = await onCreateNode({ kind: "unit", name: newStructureName.trim(), ageGroupId, groupId });
        setCreatedUnits((current) => [...current, { id: created.id, name: created.name, groupId, memberCount: 0 }]);
        setUnitId(created.id);
      }
      setCreating(null);
      setNewStructureName("");
    } catch (reason) {
      setStructureError(reason instanceof Error ? reason.message : `The ${creating} could not be created.`);
    } finally {
      setStructureBusy(false);
    }
  }
  return (
    <Modal open title={grantAppAdmin ? "Invite app administrator" : preset.role ? `Invite ${role === "group_leader" ? "group leader" : "unit leader"}` : "Create invitation"} description="Contact details are optional. The invitation is preserved and can always be copied or shared if delivery is unavailable." onClose={onClose}>
      <form onSubmit={(event) => { event.preventDefault(); if (valid && title) void onConfirm({
        recipient: recipient.trim(),
        title,
        role,
        ageGroupId,
        groupId,
        unitId: role === "group_leader" && !grantUnitLeader ? undefined : unitId || undefined,
        replacementForAppointmentId:
          preset.replacementForAppointmentId ??
          (role === "group_leader"
            ? group?.leaderAppointmentId
            : role === "unit_leader"
              ? selectedUnit?.leaderAppointmentId
              : undefined),
        groupReplacementForAppointmentId:
          grantGroupLeader && role !== "group_leader"
            ? group?.leaderAppointmentId
            : undefined,
        unitReplacementForAppointmentId:
          grantUnitLeader && role !== "unit_leader"
            ? selectedUnit?.leaderAppointmentId
            : undefined,
        grantAppAdmin,
        grantGroupLeader,
        grantUnitLeader,
        email: email.trim() || undefined,
        phone: phone.trim() || undefined,
      }); }} className="space-y-4">
        <div className="grid gap-3 sm:grid-cols-[180px_1fr]">
          <label className="text-sm font-bold">Title<select required value={title} onChange={(event) => setTitle(event.target.value as MemberTitle)} className={`${fieldClass} mt-2 font-normal`}><option value="">Choose title</option>{TITLE_OPTIONS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}</select></label>
          <label htmlFor="invite-name" className="text-sm font-bold">Recipient name<input id="invite-name" type="text" autoComplete="off" autoFocus minLength={2} maxLength={80} value={recipient} onChange={(event) => setRecipient(event.target.value)} placeholder={preset.role ? "Leader name" : "Member name"} className={`${fieldClass} mt-2 font-normal`} /></label>
        </div>
        {!preset.role && <label htmlFor="invite-role" className="block text-sm font-bold">Role<select id="invite-role" value={role} onChange={(event) => { const nextRole = event.target.value as OrganizationRole; setRole(nextRole); if (nextRole === "group_leader") setUnitId(""); }} className={`${fieldClass} mt-2 font-normal`}><option value="member">Member</option><option value="unit_leader" disabled={viewerRole === "unit_leader"}>Unit leader</option><option value="group_leader" disabled={viewerRole !== "app_admin"}>Group leader</option></select></label>}
        {viewerRole === "app_admin" && <fieldset className="space-y-2 rounded-2xl border border-[#d9dde4] bg-[#f5f7fa] p-4"><legend className="px-1 text-sm font-bold">Additional authority</legend><label className="flex min-h-11 items-center gap-3 text-sm font-bold"><input type="checkbox" checked={grantAppAdmin} onChange={(event) => setGrantAppAdmin(event.target.checked)} className="size-4 accent-[#536b8f]" />App administrator</label><label className="flex min-h-11 items-center gap-3 text-sm font-bold"><input type="checkbox" checked={grantGroupLeader || role === "group_leader"} disabled={role === "group_leader"} onChange={(event) => setGrantGroupLeader(event.target.checked)} className="size-4 accent-[#536b8f]" />Group leader</label><label className="flex min-h-11 items-center gap-3 text-sm font-bold"><input type="checkbox" checked={grantUnitLeader || role === "unit_leader"} disabled={role === "unit_leader"} onChange={(event) => setGrantUnitLeader(event.target.checked)} className="size-4 accent-[#536b8f]" />Unit leader</label></fieldset>}
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="text-sm font-bold">Age group<select value={ageGroupId} disabled={Boolean(preset.ageGroupId)} onChange={(event) => { const nextAgeGroup = snapshot.ageGroups.find((item) => item.id === event.target.value); setAgeGroupId(event.target.value); setGroupId(nextAgeGroup?.groups.find((item) => !item.archived)?.id ?? ""); setUnitId(""); }} className={`${fieldClass} mt-2 font-normal`}><option value="">Choose age group</option>{snapshot.ageGroups.filter((item) => !item.archived).map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
          <div><label className="text-sm font-bold">Group<select value={groupId} disabled={Boolean(preset.groupId)} onChange={(event) => { setGroupId(event.target.value); setUnitId(""); }} className={`${fieldClass} mt-2 font-normal`}><option value="">Choose group</option>{groups.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>{viewerRole === "app_admin" && !preset.groupId && <button type="button" onClick={() => { setCreating("group"); setNewStructureName(""); setStructureError(""); }} className="mt-2 min-h-11 text-sm font-bold text-[#75412e] underline-offset-4 hover:underline">Create new group</button>}</div>
        </div>
        <div><label htmlFor="invite-unit" className="text-sm font-bold">Unit {role === "unit_leader" || grantUnitLeader ? "(required)" : "(optional)"}<select id="invite-unit" value={unitId} onChange={(event) => setUnitId(event.target.value)} disabled={(role === "group_leader" && !grantUnitLeader) || Boolean(preset.unitId)} className={`${fieldClass} mt-2 font-normal`}><option value="">No unit</option>{units.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>{(role !== "group_leader" || grantUnitLeader) && groupId && viewerRole !== "unit_leader" && !preset.unitId && <button type="button" onClick={() => { setCreating("unit"); setNewStructureName(""); setStructureError(""); }} className="mt-2 min-h-11 text-sm font-bold text-[#75412e] underline-offset-4 hover:underline">Create new unit</button>}</div>
        <div className="grid gap-3 sm:grid-cols-2"><label className="text-sm font-bold">Email (optional)<input type="email" autoComplete="email" value={email} onChange={(event) => setEmail(event.target.value)} className={`${fieldClass} mt-2 font-normal`} /></label><label className="text-sm font-bold">Phone (optional)<input type="tel" autoComplete="tel" value={phone} onChange={(event) => setPhone(event.target.value)} className={`${fieldClass} mt-2 font-normal`} /></label></div>
        {creating && <div className="rounded-2xl border border-[#e4d2ca] bg-[#fff7f3] p-4">{structureError && <div className="mb-3"><Feedback kind="error">{structureError}</Feedback></div>}<label className="text-sm font-bold">New {creating} name<input autoFocus value={newStructureName} onChange={(event) => setNewStructureName(event.target.value)} placeholder={creating === "group" ? "Example: Group 2" : "Example: Unit B"} className={`${fieldClass} mt-2 font-normal`} /></label>{creating === "group" && <label className="mt-3 block text-sm font-bold">Units in this group<input type="number" min={0} max={52} value={newGroupUnitCount} onChange={(event) => setNewGroupUnitCount(Math.max(0, Math.min(52, Number(event.target.value) || 0)))} className={`${fieldClass} mt-2 font-normal`} /><span className="mt-1 block text-xs font-normal text-[#7b5a4e]">{generatedUnitNames(newGroupUnitCount).join(", ") || "No units"}</span></label>}<div className="mt-3 flex flex-wrap justify-end gap-2"><button type="button" onClick={() => setCreating(null)} className={buttonSecondary}>Cancel</button><button type="button" disabled={structureBusy || newStructureName.trim().length < 2} onClick={() => void createStructure()} className={buttonPrimary}>{structureBusy ? "Creating…" : `Create ${creating}`}</button></div></div>}
        {isLeaderInvite && preset.currentLeaderName && <div className="rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm leading-6 text-amber-950"><span className="font-bold">{preset.currentLeaderName}</span> stays active until the invited replacement completes account setup.</div>}
        <div className="rounded-2xl border border-[#e4d2ca] bg-[#fff7f3] p-4"><p className="text-xs font-bold uppercase tracking-[0.08em] text-[#9a654f]">Invitation carries</p><p className="mt-2 text-sm font-bold text-[#5c382b]">{title ? TITLE_OPTIONS.find((item) => item.value === title)?.label : "Choose title"} {recipient.trim() || "Recipient"} · {ageGroup?.name ?? "Choose age group"} · {group?.name ?? "Choose group"}{unitId ? ` · ${units.find((unit) => unit.id === unitId)?.name}` : ""}</p><p className="mt-1 text-xs leading-5 text-[#7b5a4e]">{[grantAppAdmin && "App administrator", (grantGroupLeader || role === "group_leader") && "Group leader", (grantUnitLeader || role === "unit_leader") && "Unit leader", role === "member" && "Member"].filter(Boolean).join(" + ")}. The private link expires after 72 hours.</p></div>
        <div className="flex flex-col-reverse gap-2 pt-1 sm:flex-row sm:justify-end"><button type="button" onClick={onClose} className={buttonSecondary}>Cancel</button><button type="submit" disabled={!valid || structureBusy} className={buttonPrimary}><LinkIcon className="h-4 w-4" />Create invite link</button></div>
      </form>
    </Modal>
  );
  /*
  return <Modal open={open} title={isLeaderInvite ? "Invite group leader" : "Create invitation"} description="Create a private one-use link. No email address is needed; share it by text or another trusted app." onClose={onClose}><form onSubmit={(event) => { event.preventDefault(); if (valid) void onConfirm({ recipient: recipient.trim(), role, ageGroupId, groupId, unitId: role === "group_leader" ? undefined : unitId || undefined, replacementForAppointmentId: preset.replacementForAppointmentId }); }} className="space-y-4"><div><label htmlFor="invite-name" className="text-sm font-bold">Recipient name</label><input id="invite-name" type="text" autoComplete="off" autoFocus minLength={2} maxLength={80} value={recipient} onChange={(event) => setRecipient(event.target.value)} placeholder={isLeaderInvite ? "Leader name" : "Member name"} className={`${fieldClass} mt-2`} /><p className="mt-2 text-xs leading-5 text-[#7b5a4e]">This label helps leaders identify the link. It does not verify the person’s identity.</p></div>{!isLeaderInvite && <><div><label htmlFor="invite-role" className="text-sm font-bold">Role</label><select id="invite-role" value={role} onChange={(event) => { const nextRole = event.target.value as OrganizationRole; setRole(nextRole); if (nextRole === "group_leader") setUnitId(""); }} className={`${fieldClass} mt-2`}><option value="member">Member</option><option value="unit_leader" disabled={viewerRole === "unit_leader"}>Unit leader</option><option value="group_leader" disabled={viewerRole !== "app_admin"}>Group leader</option></select>{role === "group_leader" && <p className="mt-2 text-xs leading-5 text-[#7c5a4d]">Group-leader invitations are app-admin only. If this group already has a leader, use Manage leader instead.</p>}</div><div className="grid gap-3 sm:grid-cols-2"><label className="text-sm font-bold">Age group<select value={ageGroupId} onChange={(event) => { const nextAgeGroup = snapshot.ageGroups.find((item) => item.id === event.target.value); setAgeGroupId(event.target.value); setGroupId(nextAgeGroup?.groups.find((item) => !item.archived)?.id ?? ""); setUnitId(""); }} className={`${fieldClass} mt-2 font-normal`}><option value="">Choose age group</option>{snapshot.ageGroups.filter((item) => !item.archived).map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label><label className="text-sm font-bold">Group<select value={groupId} onChange={(event) => { setGroupId(event.target.value); setUnitId(""); }} className={`${fieldClass} mt-2 font-normal`}><option value="">Choose group</option>{groups.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label></div><div><label htmlFor="invite-unit" className="text-sm font-bold">Unit {role === "unit_leader" ? "(required)" : "(optional)"}</label><select id="invite-unit" value={unitId} onChange={(event) => setUnitId(event.target.value)} disabled={role === "group_leader"} className={`${fieldClass} mt-2`}><option value="">No unit</option>{units.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></div></>}{isLeaderInvite && preset.currentLeaderName && <div className="rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm leading-6 text-amber-950"><span className="font-bold">{preset.currentLeaderName}</span> stays active until the invited replacement finishes secure setup.</div>}<div className="rounded-2xl border border-[#e4d2ca] bg-[#fff7f3] p-4"><p className="text-xs font-bold uppercase tracking-[0.08em] text-[#9a654f]">Placement carried by this invite</p><p className="mt-2 text-sm font-bold text-[#5c382b]">{ageGroup?.name ?? "Choose age group"} · {group?.name ?? "Choose group"}{unitId ? ` · ${units.find((unit) => unit.id === unitId)?.name}` : ""}</p><p className="mt-1 text-xs leading-5 text-[#7b5a4e]">Role: {role === "member" ? "Member" : role === "unit_leader" ? "Unit leader" : "Group leader"}. Link expires after 72 hours and can be revoked before acceptance.</p></div><div className="flex flex-col-reverse gap-2 pt-1 sm:flex-row sm:justify-end"><button type="button" onClick={onClose} className={buttonSecondary}>Cancel</button><button type="submit" disabled={!valid} className={buttonPrimary}><LinkIcon className="h-4 w-4" />Create invite link</button></div></form></Modal>;
}
*/
}
