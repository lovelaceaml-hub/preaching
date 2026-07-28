export type MemberStatus = "active" | "pending" | "inactive";
export type InviteStatus = "pending" | "setting_up" | "accepted" | "expired" | "revoked";
export type OrganizationRole = "member" | "unit_leader" | "group_leader";

export interface UnitRecord {
  id: string;
  name: string;
  memberCount: number;
  leaderName?: string;
  archived?: boolean;
}

export interface GroupRecord {
  id: string;
  name: string;
  memberCount: number;
  leaderName?: string;
  leaderAppointmentId?: string;
  units: UnitRecord[];
  archived?: boolean;
}

export interface AgeGroupRecord {
  id: string;
  name: string;
  memberCount: number;
  groups: GroupRecord[];
  archived?: boolean;
}

export interface MemberRecord {
  id: string;
  name: string;
  initials: string;
  ageGroupId: string;
  ageGroupName: string;
  groupId: string;
  groupName: string;
  unitId?: string;
  unitName?: string;
  role: OrganizationRole;
  status: MemberStatus;
  email?: string;
}

export interface InviteRecord {
  id: string;
  recipient: string;
  role: OrganizationRole;
  ageGroupId: string;
  ageGroupName: string;
  groupId: string;
  groupName: string;
  unitId?: string;
  unitName?: string;
  status: InviteStatus;
  sentAt: string;
  expiresAt: string;
  acceptPath?: string;
}

export interface ManagementSnapshot {
  viewer: {
    name: string;
    role: "app_admin" | "group_leader" | "unit_leader";
    scopeLabel: string;
    groupId?: string;
    unitId?: string;
  };
  ageGroups: AgeGroupRecord[];
  members: MemberRecord[];
  invitations: InviteRecord[];
}

export interface NewInvitation {
  recipient: string;
  role: OrganizationRole;
  ageGroupId: string;
  groupId: string;
  unitId?: string;
  replacementForAppointmentId?: string;
}

export interface PartnerManagementClient {
  load(): Promise<ManagementSnapshot>;
  createInvitation(input: NewInvitation): Promise<InviteRecord>;
  resendInvitation(id: string): Promise<InviteRecord>;
  revokeInvitation(id: string): Promise<InviteRecord>;
  archiveNode(input: { kind: "age-group" | "group" | "unit"; id: string }): Promise<void>;
  createNode(input: {
    kind: "age-group" | "group" | "unit";
    name: string;
    ageGroupId?: string;
    groupId?: string;
  }): Promise<void>;
  appointLeader(input: {
    groupId: string;
    memberId: string;
    replaceCurrent: boolean;
  }): Promise<{ leaderName: string }>;
}
