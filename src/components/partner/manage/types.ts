export type MemberStatus = "active" | "pending" | "inactive";
export type InviteStatus = "pending" | "setting_up" | "accepted" | "expired" | "revoked";
export type OrganizationRole = "member" | "unit_leader" | "group_leader";
export type MemberTitle = "pastor" | "elder" | "missionary" | "deacon" | "brother" | "sister";

export interface UnitRecord {
  id: string;
  name: string;
  memberCount: number;
  leaderName?: string;
  leaderTitle?: MemberTitle;
  leaderAppointmentId?: string;
  archived?: boolean;
}

export interface GroupRecord {
  id: string;
  name: string;
  memberCount: number;
  leaderName?: string;
  leaderTitle?: MemberTitle;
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
  membershipId?: string;
  name: string;
  title?: MemberTitle;
  initials: string;
  ageGroupId: string;
  ageGroupName: string;
  groupId: string;
  groupName: string;
  unitId?: string;
  unitName?: string;
  role: OrganizationRole;
  globalRoles?: string[];
  scopedRoles?: Array<{ role: string; ageGroupId: string; groupId: string; unitId?: string | null }>;
  status: MemberStatus;
  email?: string;
}

export interface InviteRecord {
  id: string;
  recipient: string;
  title?: MemberTitle;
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
    companionEnabled: boolean;
    companionAgeGroupId?: string;
    groupId?: string;
    unitId?: string;
  };
  ageGroups: AgeGroupRecord[];
  members: MemberRecord[];
  invitations: InviteRecord[];
}

export interface NewInvitation {
  recipient: string;
  title: MemberTitle;
  role: OrganizationRole;
  ageGroupId: string;
  groupId: string;
  unitId?: string;
  replacementForAppointmentId?: string;
  groupReplacementForAppointmentId?: string;
  unitReplacementForAppointmentId?: string;
  grantAppAdmin?: boolean;
  grantGroupLeader?: boolean;
  grantUnitLeader?: boolean;
  email?: string;
  phone?: string;
}

export interface PartnerManagementClient {
  load(): Promise<ManagementSnapshot>;
  createInvitation(input: NewInvitation): Promise<InviteRecord>;
  resendInvitation(id: string, title?: MemberTitle): Promise<InviteRecord>;
  revokeInvitation(id: string): Promise<InviteRecord>;
  previewArchive(input: { kind: "age-group" | "group" | "unit"; id: string }): Promise<ArchivePreview>;
  archiveNode(input: { kind: "age-group" | "group" | "unit"; id: string }): Promise<void>;
  restoreNode(input: { kind: "age-group" | "group" | "unit"; id: string }): Promise<void>;
  previewDelete(input: { kind: "age-group" | "group" | "unit"; id: string }): Promise<DeletePreview>;
  deleteNode(input: { kind: "age-group" | "group" | "unit"; id: string; confirmName?: string }): Promise<void>;
  createNode(input: {
    kind: "age-group" | "group" | "unit";
    name: string;
    ageGroupId?: string;
    groupId?: string;
  }): Promise<{ id: string; name: string }>;
  createNodes(input:
    | { kind: "group"; ageGroupId: string; groups: Array<{ name: string; units: string[] }> }
    | { kind: "unit"; groupId: string; names: string[] }
  ): Promise<
    | { type: "group"; groups: Array<{ id: string; name: string; units: Array<{ id: string; name: string }> }> }
    | { type: "unit"; units: Array<{ id: string; name: string }> }
  >;
  updateNode(input: {
    kind: "age-group" | "group" | "unit";
    id: string;
    name: string;
  }): Promise<void>;
  updateMember(input: {
    membershipId?: string;
    displayName: string;
    title: MemberTitle;
  }): Promise<void>;
  moveMember(input: {
    membershipId?: string;
    ageGroupId: string;
    groupId: string;
    unitId?: string;
  }): Promise<void>;
  deactivateMember(input: { membershipId?: string; reason: string }): Promise<void>;
  restoreMember(input: {
    membershipId?: string;
    reason: string;
    ageGroupId: string;
    groupId: string;
    unitId?: string;
  }): Promise<void>;
  previewDeleteMember(membershipId: string): Promise<DeletePreview>;
  deleteMember(membershipId: string, confirmName?: string): Promise<void>;
  appointLeader(input: {
    role: "group_leader" | "unit_leader";
    groupId?: string;
    unitId?: string;
    memberId: string;
    replaceCurrent: boolean;
  }): Promise<{ leaderName: string }>;
  endLeader(appointmentId: string): Promise<void>;
}

export interface ArchivePreview {
  canArchive: boolean;
  emptyDescendants: Array<{ type: "group" | "unit"; id: string; name: string }>;
  blockers: Array<{
    kind: "people" | "leaders" | "invitations";
    count: number;
    message: string;
    action: "review_people" | "edit_leader" | "review_invitations";
  }>;
}

export interface DeletePreview {
  id: string;
  type?: "age_group" | "group" | "unit";
  name: string;
  impact: {
    people?: number;
    leaders?: number;
    invitations?: number;
    assignments: number;
    audits: number;
    descendants?: number;
    globalRoles?: number;
    scopedRoles?: number;
  };
  requiresTypedName: boolean;
  canDelete: boolean;
  warning: string;
}
