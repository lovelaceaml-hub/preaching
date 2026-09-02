import { partnerFetch } from "@/lib/partner/client-http";
import type { AgeGroupRecord, ArchivePreview, InviteRecord, ManagementCoreSnapshot, ManagementLegacySnapshot, ManagementSnapshot, MemberRecord, MemberTitle, NewInvitation, PartnerManagementClient } from "./types";

type Row = Record<string, unknown>;
type ManagementSession = {
  user: { displayName: string };
  memberships: Array<{ id?: string; role: string; ageGroupId: string | null; groupId: string | null; unitId: string | null }>;
  scopes: {
    isAppAdmin: boolean;
    ageGroupIds: string[];
    managedGroupIds: string[];
    managedUnitIds: string[];
    companionEnabled?: boolean;
    companionAgeGroupId?: string | null;
  };
};

async function api<T>(path: string, init?: RequestInit): Promise<T> {
  return partnerFetch<T>(path, init, { fallbackMessage: "The change could not be completed." });
}

const initials = (name: string) => name.split(/\s+/).slice(0, 2).map((part) => part[0]).join("").toUpperCase();
const dateLabel = (value: string) => new Intl.DateTimeFormat("en", { month: "short", day: "numeric" }).format(new Date(value));

function stringIds(value: unknown, label: string): string[] {
  if (!Array.isArray(value) || value.some((item) => typeof item !== "string")) {
    throw new Error(`Administrator ${label} scope could not be verified.`);
  }
  return value;
}

export function managementViewerFromSession(
  me: ManagementSession,
  ageGroups: AgeGroupRecord[],
): ManagementSnapshot["viewer"] {
  const ageGroupIds = stringIds(me.scopes.ageGroupIds, "age group");
  const managedGroupIds = stringIds(me.scopes.managedGroupIds, "group");
  const managedUnitIds = stringIds(me.scopes.managedUnitIds, "unit");
  if (me.scopes.isAppAdmin) {
    return {
      name: me.user.displayName,
      role: "app_admin",
      scopeLabel: "All age groups",
      companionEnabled: me.scopes.companionEnabled === true,
      companionAgeGroupId: me.scopes.companionAgeGroupId ?? undefined,
    };
  }

  const groupMemberships = me.memberships
    .filter((membership) => membership.role === "group_leader" && membership.groupId !== null && managedGroupIds.includes(membership.groupId))
  const unitMemberships = me.memberships
    .filter((membership) => membership.role === "unit_leader" && membership.unitId !== null && managedUnitIds.includes(membership.unitId))
  if (groupMemberships.length + unitMemberships.length !== 1) {
    throw new Error("Administrator scope could not be verified.");
  }
  const selected = groupMemberships[0] ?? unitMemberships[0];
  if (!selected || !selected.ageGroupId) {
    throw new Error("Administrator scope could not be verified.");
  }
  const role = selected.role === "group_leader" ? "group_leader" : "unit_leader";
  const scopeAgeGroup = ageGroups.find((ageGroup) => ageGroup.id === selected.ageGroupId && ageGroupIds.includes(ageGroup.id));
  if (!scopeAgeGroup || scopeAgeGroup.archived) {
    throw new Error("Administrator scope could not be verified.");
  }
  return {
    name: me.user.displayName,
    role,
    scopeLabel: scopeAgeGroup.name,
    ageGroupId: scopeAgeGroup.id,
    companionEnabled: me.scopes.companionEnabled === true,
    companionAgeGroupId: me.scopes.companionAgeGroupId ?? undefined,
    groupId: selected.groupId ?? undefined,
    unitId: role === "unit_leader" ? selected.unitId ?? undefined : undefined,
  };
}

export type MemberSaveResult =
  | { kind: "complete" }
  | { kind: "partial"; placementError: unknown }
  | { kind: "partial_refresh_failed"; placementError: unknown; refreshError: unknown };

export async function beginManagementLoad(client: Pick<PartnerManagementClient, "load" | "loadCore" | "loadLegacy">): Promise<{
  core: ManagementCoreSnapshot;
  legacy: Promise<ManagementLegacySnapshot> | null;
}> {
  const core = client.loadCore ? await client.loadCore() : await client.load();
  return { core, legacy: client.loadLegacy ? client.loadLegacy(core) : null };
}

export async function saveMemberChanges({
  client,
  member,
  displayName,
  title,
  ageGroupId,
  groupId,
  unitId,
  placementChanged,
  refresh,
}: {
  client: Pick<PartnerManagementClient, "updateMember" | "moveMember">;
  member: MemberRecord;
  displayName: string;
  title: MemberTitle;
  ageGroupId: string;
  groupId: string;
  unitId?: string;
  placementChanged: boolean;
  refresh: () => Promise<unknown>;
}): Promise<MemberSaveResult> {
  await client.updateMember({ membershipId: member.membershipId, displayName, title });
  if (!placementChanged) return { kind: "complete" };
  try {
    await client.moveMember({ membershipId: member.membershipId, ageGroupId, groupId, unitId });
  } catch (placementError) {
    try {
      await refresh();
    } catch (refreshError) {
      return { kind: "partial_refresh_failed", placementError, refreshError };
    }
    return { kind: "partial", placementError };
  }
  return { kind: "complete" };
}

async function loadCoreSnapshot(): Promise<ManagementCoreSnapshot> {
    const [me, organization] = await Promise.all([
      api<ManagementSession>("/api/partner/me"),
      api<{ ageGroups: Row[] }>("/api/partner/organization?includeArchived=1"),
    ]);
    const ageGroups: AgeGroupRecord[] = organization.ageGroups.map((age) => ({
      id: String(age.id), name: String(age.name), memberCount: 0, archived: Boolean(age.archived),
      groups: ((age.groups as Row[]) ?? []).map((group) => ({
        id: String(group.id), name: String(group.name), memberCount: 0, archived: Boolean(group.archived),
        leaderName: ((group.leader as Row | null)?.displayName as string | undefined),
        leaderTitle: ((group.leader as Row | null)?.title as AgeGroupRecord["groups"][number]["leaderTitle"]),
        leaderAppointmentId: ((group.leader as Row | null)?.appointmentId as string | undefined),
        units: ((group.units as Row[]) ?? []).map((unit) => ({
          id: String(unit.id),
          name: String(unit.name),
          memberCount: 0,
          archived: Boolean(unit.archived),
          leaderName: ((unit.leader as Row | null)?.displayName as string | undefined),
          leaderTitle: ((unit.leader as Row | null)?.title as AgeGroupRecord["groups"][number]["units"][number]["leaderTitle"]),
          leaderAppointmentId: ((unit.leader as Row | null)?.appointmentId as string | undefined),
        })),
      })),
    }));
    const viewer = managementViewerFromSession(me, ageGroups);
    const scopedAgeGroups = me.scopes.isAppAdmin
      ? ageGroups
      : ageGroups
        .filter((age) => age.id === viewer.ageGroupId)
        .map((age) => ({
          ...age,
          groups: age.groups
            .filter((group) => viewer.role === "group_leader" ? group.id === viewer.groupId : group.units.some((unit) => unit.id === viewer.unitId))
            .map((group) => viewer.role === "unit_leader"
              ? { ...group, units: group.units.filter((unit) => unit.id === viewer.unitId) }
              : group),
        }));
    return { viewer, ageGroups: scopedAgeGroups };
}

async function loadLegacySnapshot(core: ManagementCoreSnapshot): Promise<ManagementLegacySnapshot> {
    const { viewer, ageGroups } = core;
    const memberScopes = viewer.role === "app_admin"
      ? ageGroups.map((age) => ({ age, query: "" }))
      : ageGroups.flatMap((age) => {
        if (viewer.role === "group_leader" && viewer.groupId) {
          return age.groups.some((group) => group.id === viewer.groupId)
            ? [{ age, query: `&groupId=${encodeURIComponent(viewer.groupId)}` }]
            : [];
        }
        if (viewer.role === "unit_leader" && viewer.unitId) {
          return age.groups.some((group) => group.units.some((unit) => unit.id === viewer.unitId))
            ? [{ age, query: `&unitId=${encodeURIComponent(viewer.unitId)}` }]
            : [];
        }
        return [];
      });
    let legacyDataUnavailable = false;
    const memberResponses = await Promise.all(memberScopes.map(async ({ age, query }) => {
      try {
        return await api<{ members: Row[] }>(
          `/api/partner/members?ageGroupId=${encodeURIComponent(age.id)}${query}&includeInactive=1&identity=selection`,
        );
      } catch {
        legacyDataUnavailable = true;
        return { members: [] };
      }
    }));
    const members: MemberRecord[] = memberResponses.flatMap((response, index) => response.members.map((member) => {
      const age = memberScopes[index].age;
      const group = member.group as Row;
      const unit = member.unit as Row | null;
      return { id: String(member.id), membershipId: String(member.membershipId), name: String(member.displayName), title: member.title as MemberRecord["title"], initials: initials(String(member.displayName)), ageGroupId: age.id, ageGroupName: age.name, groupId: String(group.id), groupName: String(group.name), unitId: unit ? String(unit.id) : undefined, unitName: unit ? String(unit.name) : undefined, role: member.role as MemberRecord["role"], globalRoles: (member.globalRoles as string[] | undefined) ?? [], scopedRoles: (member.scopedRoles as MemberRecord["scopedRoles"]) ?? [], status: member.status === "inactive" ? "inactive" as const : member.status === "pending" ? "pending" as const : "active" as const };
    }));
    const countedAgeGroups = ageGroups.map((age) => ({
      ...age,
      groups: age.groups.map((group) => ({
        ...group,
        units: group.units.map((unit) => ({ ...unit })),
      })),
    }));
    for (const age of countedAgeGroups) {
      const scoped = members.filter((member) => member.ageGroupId === age.id);
      age.memberCount = scoped.length;
      for (const group of age.groups) {
        const inGroup = scoped.filter((member) => member.groupId === group.id);
        group.memberCount = inGroup.length;
        for (const unit of group.units) unit.memberCount = inGroup.filter((member) => member.unitId === unit.id).length;
      }
    }
    const inviteResponses = await Promise.all(ageGroups.map(async (age) => {
      try {
        return await api<{ invitations: Row[] }>(`/api/partner/invitations?ageGroupId=${encodeURIComponent(age.id)}`);
      } catch {
        legacyDataUnavailable = true;
        return { invitations: [] };
      }
    }));
    const invitations: InviteRecord[] = inviteResponses.flatMap((response) => response.invitations.map((invite) => {
      const placement = invite.placement as Row;
      const age = placement.ageGroup as Row;
      const group = placement.group as Row;
      const unit = placement.unit as Row | null;
      return { id: String(invite.id), recipient: typeof invite.recipientLabel === "string" ? invite.recipientLabel : "Shareable invite link", title: invite.recipientTitle as InviteRecord["title"], role: invite.role as InviteRecord["role"], ageGroupId: String(age.id), ageGroupName: String(age.name), groupId: String(group.id), groupName: String(group.name), unitId: unit ? String(unit.id) : undefined, unitName: unit ? String(unit.name) : undefined, status: invite.status as InviteRecord["status"], sentAt: dateLabel(String(invite.createdAt)), expiresAt: dateLabel(String(invite.expiresAt)) };
    }));
    return {
      ageGroups: countedAgeGroups,
      members,
      invitations,
      legacyDataUnavailable,
    };
}

export const partnerManagementClient: PartnerManagementClient = {
  async loadCore() {
    return loadCoreSnapshot();
  },
  async loadLegacy(core) {
    return loadLegacySnapshot(core);
  },
  async load() {
    const core = await loadCoreSnapshot();
    return { ...core, ...(await loadLegacySnapshot(core)) };
  },
  async createInvitation(input: NewInvitation) {
    const result = await api<{ invitation: Row; acceptPath: string }>("/api/partner/invitations", { method: "POST", body: JSON.stringify({ recipientLabel: input.recipient, recipientTitle: input.title, role: input.role, ageGroupId: input.ageGroupId, groupId: input.groupId, unitId: input.unitId, replacementForAppointmentId: input.replacementForAppointmentId, groupReplacementForAppointmentId: input.groupReplacementForAppointmentId, unitReplacementForAppointmentId: input.unitReplacementForAppointmentId, grantAppAdmin: input.grantAppAdmin, grantGroupLeader: input.grantGroupLeader, grantUnitLeader: input.grantUnitLeader, email: input.email, phone: input.phone, expiresInHours: 72 }) });
    return { id: String(result.invitation.id), recipient: input.recipient, title: input.title, role: input.role, ageGroupId: input.ageGroupId, ageGroupName: "", groupId: input.groupId, groupName: "", unitId: input.unitId, status: "pending", sentAt: "Today", expiresAt: "In 72 hours", acceptPath: result.acceptPath };
  },
  async resendInvitation(id, title) {
    const result = await api<{ invitation: Row; acceptPath: string }>(`/api/partner/invitations/${encodeURIComponent(id)}/resend`, { method: "POST", body: JSON.stringify({ recipientTitle: title }) });
    return { id: String(result.invitation.id), recipient: typeof result.invitation.recipientLabel === "string" ? result.invitation.recipientLabel : "Shareable invite link", title: result.invitation.recipientTitle as InviteRecord["title"], role: result.invitation.role as InviteRecord["role"], ageGroupId: String(result.invitation.ageGroupId), ageGroupName: "", groupId: String(result.invitation.groupId), groupName: "", unitId: result.invitation.unitId ? String(result.invitation.unitId) : undefined, status: "pending", sentAt: "Today", expiresAt: dateLabel(String(result.invitation.expiresAt)), acceptPath: result.acceptPath };
  },
  async revokeInvitation(id) {
    await api(`/api/partner/invitations/${encodeURIComponent(id)}/revoke`, { method: "POST" });
    return { id, recipient: "Verified recipient", role: "member", ageGroupId: "", ageGroupName: "", groupId: "", groupName: "", status: "revoked", sentAt: "", expiresAt: "" };
  },
  async previewArchive({ kind, id }) { return api<ArchivePreview>("/api/partner/organization/archive/preview", { method: "POST", body: JSON.stringify({ type: kind.replace("-", "_"), id }) }); },
  async archiveNode({ kind, id }) { await api("/api/partner/organization/archive", { method: "POST", body: JSON.stringify({ type: kind.replace("-", "_"), id }) }); },
  async restoreNode({ kind, id }) { await api("/api/partner/organization/restore", { method: "POST", body: JSON.stringify({ type: kind.replace("-", "_"), id }) }); },
  async createNode({ kind, name, ageGroupId, groupId }) { return api<{ id: string; name: string }>("/api/partner/organization", { method: "POST", body: JSON.stringify({ type: kind.replace("-", "_"), name, ageGroupId, groupId }) }); },
  async createNodes(input) {
    return api<
      | { type: "group"; groups: Array<{ id: string; name: string; units: Array<{ id: string; name: string }> }> }
      | { type: "unit"; units: Array<{ id: string; name: string }> }
    >("/api/partner/organization/bulk", {
      method: "POST",
      body: JSON.stringify(input.kind === "group"
        ? { type: "group", ageGroupId: input.ageGroupId, groups: input.groups }
        : { type: "unit", groupId: input.groupId, names: input.names }),
    });
  },
  async updateNode({ kind, id, name }) { await api("/api/partner/organization", { method: "PATCH", body: JSON.stringify({ type: kind.replace("-", "_"), id, name }) }); },
  async updateMember({ membershipId, displayName, title }) { await api(`/api/partner/members/${encodeURIComponent(String(membershipId))}`, { method: "PATCH", body: JSON.stringify({ displayName, title }) }); },
  async moveMember({ membershipId, ageGroupId, groupId, unitId }) { await api(`/api/partner/memberships/${encodeURIComponent(String(membershipId))}/placement`, { method: "PATCH", body: JSON.stringify({ ageGroupId, groupId, unitId }) }); },
  async appointLeader({ role, groupId, unitId, memberId, replaceCurrent }) { await api("/api/partner/leaders/appoint", { method: "POST", body: JSON.stringify({ role, groupId, unitId, memberId, replaceCurrent }) }); return { leaderName: "Assigned leader" }; },
  async endLeader(appointmentId) { await api(`/api/partner/leaders/${encodeURIComponent(appointmentId)}/end`, { method: "POST" }); },
};
