import type { AgeGroupRecord, ArchivePreview, DeletePreview, InviteRecord, ManagementSnapshot, MemberRecord, NewInvitation, PartnerManagementClient } from "./types";
import { partnerFetch } from "@/lib/partner/client-http";

type Row = Record<string, unknown>;

async function api<T>(path: string, init?: RequestInit): Promise<T> {
  return partnerFetch<T>(path, init, { fallbackMessage: "The change could not be completed." });
}

const initials = (name: string) => name.split(/\s+/).slice(0, 2).map((part) => part[0]).join("").toUpperCase();
const dateLabel = (value: string) => new Intl.DateTimeFormat("en", { month: "short", day: "numeric" }).format(new Date(value));

export const partnerManagementClient: PartnerManagementClient = {
  async load() {
    const [me, organization] = await Promise.all([
      api<{ user: { displayName: string }; memberships: Array<{ role: string; ageGroupId: string | null; groupId: string | null; unitId: string | null }>; scopes: { isAppAdmin: boolean; managedGroupIds: string[]; managedUnitIds: string[]; companionEnabled?: boolean; companionAgeGroupId?: string | null } }>("/api/partner/me"),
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
    const visible = me.scopes.isAppAdmin ? ageGroups : ageGroups.filter((age) => me.memberships.some((membership) => membership.ageGroupId === age.id));
    const memberScopes = me.scopes.isAppAdmin
      ? visible.map((age) => ({ age, query: "" }))
      : visible.flatMap((age) => {
        const groupScopes = age.groups
          .filter((group) => me.scopes.managedGroupIds.includes(group.id))
          .map((group) => ({ age, query: `&groupId=${encodeURIComponent(group.id)}` }));
        const coveredUnits = new Set(
          age.groups
            .filter((group) => me.scopes.managedGroupIds.includes(group.id))
            .flatMap((group) => group.units.map((unit) => unit.id)),
        );
        const unitScopes = age.groups
          .flatMap((group) => group.units)
          .filter((unit) => me.scopes.managedUnitIds.includes(unit.id) && !coveredUnits.has(unit.id))
          .map((unit) => ({ age, query: `&unitId=${encodeURIComponent(unit.id)}` }));
        return [...groupScopes, ...unitScopes];
      });
    const memberResponses = await Promise.all(memberScopes.map(({ age, query }) =>
      api<{ members: Row[] }>(
        `/api/partner/members?ageGroupId=${encodeURIComponent(age.id)}${query}&includeInactive=1&identity=selection`,
      )));
    const members: MemberRecord[] = memberResponses.flatMap((response, index) => response.members.map((member) => {
      const age = memberScopes[index].age;
      const group = member.group as Row;
      const unit = member.unit as Row | null;
      return { id: String(member.id), membershipId: String(member.membershipId), name: String(member.displayName), title: member.title as MemberRecord["title"], initials: initials(String(member.displayName)), ageGroupId: age.id, ageGroupName: age.name, groupId: String(group.id), groupName: String(group.name), unitId: unit ? String(unit.id) : undefined, unitName: unit ? String(unit.name) : undefined, role: member.role as MemberRecord["role"], globalRoles: (member.globalRoles as string[] | undefined) ?? [], scopedRoles: (member.scopedRoles as MemberRecord["scopedRoles"]) ?? [], status: member.status === "inactive" ? "inactive" as const : "active" as const };
    }));
    for (const age of ageGroups) {
      const scoped = members.filter((member) => member.ageGroupId === age.id);
      age.memberCount = scoped.length;
      for (const group of age.groups) {
        const inGroup = scoped.filter((member) => member.groupId === group.id);
        group.memberCount = inGroup.length;
        for (const unit of group.units) unit.memberCount = inGroup.filter((member) => member.unitId === unit.id).length;
      }
    }
    const inviteResponses = await Promise.all(visible.map((age) => api<{ invitations: Row[] }>(`/api/partner/invitations?ageGroupId=${encodeURIComponent(age.id)}`)));
    const invitations: InviteRecord[] = inviteResponses.flatMap((response) => response.invitations.map((invite) => {
      const placement = invite.placement as Row;
      const age = placement.ageGroup as Row;
      const group = placement.group as Row;
      const unit = placement.unit as Row | null;
      return { id: String(invite.id), recipient: typeof invite.recipientLabel === "string" ? invite.recipientLabel : "Shareable invite link", title: invite.recipientTitle as InviteRecord["title"], role: invite.role as InviteRecord["role"], ageGroupId: String(age.id), ageGroupName: String(age.name), groupId: String(group.id), groupName: String(group.name), unitId: unit ? String(unit.id) : undefined, unitName: unit ? String(unit.name) : undefined, status: invite.status as InviteRecord["status"], sentAt: dateLabel(String(invite.createdAt)), expiresAt: dateLabel(String(invite.expiresAt)) };
    }));
    const role = me.scopes.isAppAdmin ? "app_admin" : (me.memberships[0]?.role ?? "unit_leader");
    const primaryMembership = me.memberships[0] as (typeof me.memberships)[number] & { groupId?: string | null; unitId?: string | null };
    return {
      viewer: {
        name: me.user.displayName,
        role: role as ManagementSnapshot["viewer"]["role"],
        scopeLabel: me.scopes.isAppAdmin ? "All age groups" : visible[0]?.name ?? "Assigned scope",
        companionEnabled: me.scopes.companionEnabled === true,
        companionAgeGroupId: me.scopes.companionAgeGroupId ?? undefined,
        groupId: primaryMembership?.groupId ?? undefined,
        unitId: primaryMembership?.unitId ?? undefined,
      },
      ageGroups,
      members,
      invitations,
    };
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
  async previewDelete({ kind, id }) { return api<DeletePreview>("/api/partner/organization/delete-impact", { method: "POST", body: JSON.stringify({ type: kind.replace("-", "_"), id }) }); },
  async deleteNode({ kind, id, confirmName }) { await api("/api/partner/organization/delete", { method: "DELETE", body: JSON.stringify({ type: kind.replace("-", "_"), id, confirmName }) }); },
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
  async deactivateMember({ membershipId, reason }) { await api(`/api/partner/memberships/${encodeURIComponent(String(membershipId))}/deactivate`, { method: "POST", body: JSON.stringify({ reason }) }); },
  async restoreMember({ membershipId, reason, ageGroupId, groupId, unitId }) { await api(`/api/partner/memberships/${encodeURIComponent(String(membershipId))}/restore`, { method: "POST", body: JSON.stringify({ reason, ageGroupId, groupId, unitId }) }); },
  async previewDeleteMember(membershipId) { return api<DeletePreview>(`/api/partner/members/${encodeURIComponent(membershipId)}/delete-impact`, { method: "POST" }); },
  async deleteMember(membershipId, confirmName) { await api(`/api/partner/members/${encodeURIComponent(membershipId)}/delete`, { method: "DELETE", body: JSON.stringify({ confirmName }) }); },
  async appointLeader({ role, groupId, unitId, memberId, replaceCurrent }) { await api("/api/partner/leaders/appoint", { method: "POST", body: JSON.stringify({ role, groupId, unitId, memberId, replaceCurrent }) }); return { leaderName: "Assigned leader" }; },
  async endLeader(appointmentId) { await api(`/api/partner/leaders/${encodeURIComponent(appointmentId)}/end`, { method: "POST" }); },
};
