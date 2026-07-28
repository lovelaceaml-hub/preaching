import type { AgeGroupRecord, InviteRecord, ManagementSnapshot, MemberRecord, NewInvitation, PartnerManagementClient } from "./types";

type Row = Record<string, unknown>;

async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, { cache: "no-store", ...init, headers: init?.body ? { "Content-Type": "application/json", ...init.headers } : init?.headers });
  const data = await response.json().catch(() => null);
  if (!response.ok) {
    if (data?.error?.code === "step_up_required" && typeof window !== "undefined") {
      const returnTo = `${window.location.pathname}${window.location.search}`;
      window.location.assign(`/partner/access?stepUp=1&returnTo=${encodeURIComponent(returnTo)}`);
    }
    throw new Error(data?.error?.message ?? "The change could not be completed.");
  }
  return data as T;
}

const initials = (name: string) => name.split(/\s+/).slice(0, 2).map((part) => part[0]).join("").toUpperCase();
const dateLabel = (value: string) => new Intl.DateTimeFormat("en", { month: "short", day: "numeric" }).format(new Date(value));

export const partnerManagementClient: PartnerManagementClient = {
  async load() {
    const [me, organization] = await Promise.all([
      api<{ user: { displayName: string }; memberships: Array<{ role: string; ageGroupId: string | null; groupId: string | null; unitId: string | null }>; scopes: { isAppAdmin: boolean } }>("/api/partner/me"),
      api<{ ageGroups: Row[] }>("/api/partner/organization?includeArchived=1"),
    ]);
    const ageGroups: AgeGroupRecord[] = organization.ageGroups.map((age) => ({
      id: String(age.id), name: String(age.name), memberCount: 0, archived: Boolean(age.archived),
      groups: ((age.groups as Row[]) ?? []).map((group) => ({
        id: String(group.id), name: String(group.name), memberCount: 0, archived: Boolean(group.archived),
        leaderName: ((group.leader as Row | null)?.displayName as string | undefined),
        leaderAppointmentId: ((group.leader as Row | null)?.appointmentId as string | undefined),
        units: ((group.units as Row[]) ?? []).map((unit) => ({ id: String(unit.id), name: String(unit.name), memberCount: 0, archived: Boolean(unit.archived) })),
      })),
    }));
    const visible = me.scopes.isAppAdmin ? ageGroups : ageGroups.filter((age) => me.memberships.some((membership) => membership.ageGroupId === age.id));
    const memberResponses = await Promise.all(visible.map((age) => api<{ members: Row[] }>(`/api/partner/members?ageGroupId=${encodeURIComponent(age.id)}`)));
    const members: MemberRecord[] = memberResponses.flatMap((response, index) => response.members.map((member) => {
      const age = visible[index];
      const group = member.group as Row;
      const unit = member.unit as Row | null;
      return { id: String(member.id), name: String(member.displayName), initials: initials(String(member.displayName)), ageGroupId: age.id, ageGroupName: age.name, groupId: String(group.id), groupName: String(group.name), unitId: unit ? String(unit.id) : undefined, unitName: unit ? String(unit.name) : undefined, role: member.role as MemberRecord["role"], status: "active" as const };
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
      return { id: String(invite.id), recipient: typeof invite.recipientLabel === "string" ? invite.recipientLabel : "Shareable invite link", role: invite.role as InviteRecord["role"], ageGroupId: String(age.id), ageGroupName: String(age.name), groupId: String(group.id), groupName: String(group.name), unitId: unit ? String(unit.id) : undefined, unitName: unit ? String(unit.name) : undefined, status: invite.status as InviteRecord["status"], sentAt: dateLabel(String(invite.createdAt)), expiresAt: dateLabel(String(invite.expiresAt)) };
    }));
    const role = me.scopes.isAppAdmin ? "app_admin" : (me.memberships[0]?.role ?? "unit_leader");
    const primaryMembership = me.memberships[0] as (typeof me.memberships)[number] & { groupId?: string | null; unitId?: string | null };
    return { viewer: { name: me.user.displayName, role: role as ManagementSnapshot["viewer"]["role"], scopeLabel: me.scopes.isAppAdmin ? "All age groups" : visible[0]?.name ?? "Assigned scope", groupId: primaryMembership?.groupId ?? undefined, unitId: primaryMembership?.unitId ?? undefined }, ageGroups, members, invitations };
  },
  async createInvitation(input: NewInvitation) {
    const result = await api<{ invitation: Row; acceptPath: string }>("/api/partner/invitations", { method: "POST", body: JSON.stringify({ recipientLabel: input.recipient, role: input.role, ageGroupId: input.ageGroupId, groupId: input.groupId, unitId: input.unitId, replacementForAppointmentId: input.replacementForAppointmentId, expiresInHours: 72 }) });
    return { id: String(result.invitation.id), recipient: input.recipient, role: input.role, ageGroupId: input.ageGroupId, ageGroupName: "", groupId: input.groupId, groupName: "", unitId: input.unitId, status: "pending", sentAt: "Today", expiresAt: "In 72 hours", acceptPath: result.acceptPath };
  },
  async resendInvitation(id) {
    const result = await api<{ invitation: Row; acceptPath: string }>(`/api/partner/invitations/${encodeURIComponent(id)}/resend`, { method: "POST" });
    return { id: String(result.invitation.id), recipient: typeof result.invitation.recipientLabel === "string" ? result.invitation.recipientLabel : "Shareable invite link", role: result.invitation.role as InviteRecord["role"], ageGroupId: String(result.invitation.ageGroupId), ageGroupName: "", groupId: String(result.invitation.groupId), groupName: "", unitId: result.invitation.unitId ? String(result.invitation.unitId) : undefined, status: "pending", sentAt: "Today", expiresAt: dateLabel(String(result.invitation.expiresAt)), acceptPath: result.acceptPath };
  },
  async revokeInvitation(id) {
    await api(`/api/partner/invitations/${encodeURIComponent(id)}/revoke`, { method: "POST" });
    return { id, recipient: "Verified recipient", role: "member", ageGroupId: "", ageGroupName: "", groupId: "", groupName: "", status: "revoked", sentAt: "", expiresAt: "" };
  },
  async archiveNode({ kind, id }) { await api("/api/partner/organization/archive", { method: "POST", body: JSON.stringify({ type: kind.replace("-", "_"), id }) }); },
  async createNode({ kind, name, ageGroupId, groupId }) { await api("/api/partner/organization", { method: "POST", body: JSON.stringify({ type: kind.replace("-", "_"), name, ageGroupId, groupId }) }); },
  async appointLeader({ groupId, memberId, replaceCurrent }) { await api("/api/partner/leaders/appoint", { method: "POST", body: JSON.stringify({ groupId, memberId, replaceCurrent }) }); return { leaderName: "Assigned leader" }; },
};
