import { MOCK_MANAGEMENT_SNAPSHOT } from "./mock-data";
import type {
  InviteRecord,
  ManagementSnapshot,
  NewInvitation,
  PartnerManagementClient,
} from "./types";

const delay = (ms = 180) => new Promise((resolve) => setTimeout(resolve, ms));

function cloneSnapshot(): ManagementSnapshot {
  return structuredClone(MOCK_MANAGEMENT_SNAPSHOT);
}

const memorySnapshot = cloneSnapshot();

/**
 * Replace this adapter with an authenticated server client when the partner
 * scheduling API is ready. Components depend only on PartnerManagementClient.
 */
export const mockPartnerManagementClient: PartnerManagementClient = {
  async load() {
    await delay(260);
    return structuredClone(memorySnapshot);
  },
  async createInvitation(input: NewInvitation) {
    await delay();
    const ageGroup = memorySnapshot.ageGroups.find((item) => item.id === input.ageGroupId);
    const group = ageGroup?.groups.find((item) => item.id === input.groupId);
    const unit = group?.units.find((item) => item.id === input.unitId);
    if (!ageGroup || !group) throw new Error("The selected placement is no longer available.");
    const invitation: InviteRecord = {
      id: `invite-${Date.now()}`,
      recipient: input.recipient,
      role: input.role,
      ageGroupId: ageGroup.id,
      ageGroupName: ageGroup.name,
      groupId: group.id,
      groupName: group.name,
      unitId: unit?.id,
      unitName: unit?.name,
      status: "pending",
      sentAt: "Today",
      expiresAt: "In 7 days",
    };
    memorySnapshot.invitations = [invitation, ...memorySnapshot.invitations];
    return structuredClone(invitation);
  },
  async resendInvitation(id) {
    await delay();
    const invite = memorySnapshot.invitations.find((item) => item.id === id);
    if (!invite || invite.status === "accepted" || invite.status === "revoked") {
      throw new Error("This invitation can no longer be resent.");
    }
    invite.status = "pending";
    invite.sentAt = "Today";
    invite.expiresAt = "In 7 days";
    return structuredClone(invite);
  },
  async revokeInvitation(id) {
    await delay();
    const invite = memorySnapshot.invitations.find((item) => item.id === id);
    if (!invite || invite.status !== "pending") throw new Error("Only pending invitations can be revoked.");
    invite.status = "revoked";
    return structuredClone(invite);
  },
  async archiveNode({ kind, id }) {
    await delay();
    for (const ageGroup of memorySnapshot.ageGroups) {
      if (kind === "age-group" && ageGroup.id === id) ageGroup.archived = true;
      for (const group of ageGroup.groups) {
        if (kind === "group" && group.id === id) group.archived = true;
        for (const unit of group.units) {
          if (kind === "unit" && unit.id === id) unit.archived = true;
        }
      }
    }
  },
  async createNode({ kind, name, ageGroupId, groupId }) {
    await delay();
    const id = `${kind}-${Date.now()}`;
    if (kind === "age-group") {
      memorySnapshot.ageGroups.push({ id, name, memberCount: 0, groups: [] });
      return;
    }
    const ageGroup = memorySnapshot.ageGroups.find((item) => item.id === ageGroupId);
    if (!ageGroup) throw new Error("Select an age group first.");
    if (kind === "group") {
      ageGroup.groups.push({ id, name, memberCount: 0, units: [] });
      return;
    }
    const group = ageGroup.groups.find((item) => item.id === groupId);
    if (!group) throw new Error("Select a group first.");
    group.units.push({ id, name, memberCount: 0 });
  },
  async appointLeader({ groupId, memberId }) {
    await delay();
    const member = memorySnapshot.members.find((item) => item.id === memberId);
    if (!member) throw new Error("That member is no longer available.");
    for (const ageGroup of memorySnapshot.ageGroups) {
      const group = ageGroup.groups.find((item) => item.id === groupId);
      if (group) {
        group.leaderName = member.name;
        return { leaderName: member.name };
      }
    }
    throw new Error("That group is no longer available.");
  },
};

export const partnerManagementClient = mockPartnerManagementClient;
