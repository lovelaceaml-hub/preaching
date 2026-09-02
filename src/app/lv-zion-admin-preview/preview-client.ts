import type {
  AgeGroupRecord,
  ArchivePreview,
  GroupRecord,
  InviteRecord,
  ManagementSnapshot,
  MemberRecord,
  NewInvitation,
  PartnerManagementClient,
  UnitRecord,
} from "@/components/partner/manage/types";

type NodeKind = "age-group" | "group" | "unit";

const initialSnapshot: ManagementSnapshot = {
  viewer: {
    name: "Morgan Reed",
    role: "app_admin",
    scopeLabel: "All age groups",
    companionEnabled: false,
  },
  ageGroups: [
    {
      id: "age-young-adults",
      name: "Young Adults",
      memberCount: 0,
      groups: [
        {
          id: "group-north-circle",
          name: "North Circle",
          memberCount: 0,
          leaderName: "Jordan Bell",
          leaderTitle: "missionary",
          leaderAppointmentId: "appointment-group-north",
          units: [
            {
              id: "unit-north-a",
              name: "Unit A",
              memberCount: 0,
              leaderName: "Casey Vale",
              leaderTitle: "elder",
              leaderAppointmentId: "appointment-unit-north-a",
            },
            { id: "unit-north-b", name: "Unit B", memberCount: 0 },
          ],
        },
        {
          id: "group-south-circle",
          name: "South Circle",
          memberCount: 0,
          units: [{ id: "unit-south-a", name: "Unit A", memberCount: 0 }],
        },
        {
          id: "group-harbor-circle",
          name: "Harbor Circle",
          memberCount: 0,
          leaderName: "Riley Chen",
          leaderTitle: "deacon",
          leaderAppointmentId: "appointment-group-harbor",
          units: [{ id: "unit-harbor-a", name: "Unit A", memberCount: 0, leaderName: "Taylor Park", leaderTitle: "sister", leaderAppointmentId: "appointment-unit-harbor-a" }],
        },
        {
          id: "group-quiet-circle",
          name: "Quiet Circle",
          memberCount: 0,
          units: [{ id: "unit-quiet-a", name: "Unit A", memberCount: 0 }],
        },
      ],
    },
    {
      id: "age-families",
      name: "Families",
      memberCount: 0,
      groups: [
        {
          id: "group-family-one",
          name: "Family One",
          memberCount: 0,
          leaderName: "Avery Morgan",
          leaderTitle: "elder",
          leaderAppointmentId: "appointment-group-family-one",
          units: [
            { id: "unit-family-one-a", name: "Unit A", memberCount: 0 },
            { id: "unit-family-one-b", name: "Unit B", memberCount: 0 },
          ],
        },
        { id: "group-family-two", name: "Family Two", memberCount: 0, units: [{ id: "unit-family-two-a", name: "Unit A", memberCount: 0 }] },
      ],
    },
    {
      id: "age-community-care",
      name: "Community Care",
      memberCount: 0,
      archived: true,
      groups: [
        {
          id: "group-community-care",
          name: "Community Care",
          memberCount: 0,
          archived: true,
          units: [{ id: "unit-community-care", name: "Unit A", memberCount: 0, archived: true }],
        },
      ],
    },
  ],
  members: [
    {
      id: "member-jordan-bell",
      membershipId: "membership-jordan-bell",
      name: "Jordan Bell",
      title: "missionary",
      initials: "JB",
      ageGroupId: "age-young-adults",
      ageGroupName: "Young Adults",
      groupId: "group-north-circle",
      groupName: "North Circle",
      unitId: "unit-north-a",
      unitName: "Unit A",
      role: "group_leader",
      globalRoles: [],
      scopedRoles: [{ role: "group_leader", ageGroupId: "age-young-adults", groupId: "group-north-circle" }],
      status: "active",
      email: "jordan.bell@example.test",
    },
    {
      id: "member-casey-vale",
      membershipId: "membership-casey-vale",
      name: "Casey Vale",
      title: "elder",
      initials: "CV",
      ageGroupId: "age-young-adults",
      ageGroupName: "Young Adults",
      groupId: "group-north-circle",
      groupName: "North Circle",
      unitId: "unit-north-a",
      unitName: "Unit A",
      role: "unit_leader",
      globalRoles: [],
      scopedRoles: [{ role: "unit_leader", ageGroupId: "age-young-adults", groupId: "group-north-circle", unitId: "unit-north-a" }],
      status: "active",
      email: "casey.vale@example.test",
    },
    {
      id: "member-harper-quinn",
      membershipId: "membership-harper-quinn",
      name: "Harper Quinn",
      title: "sister",
      initials: "HQ",
      ageGroupId: "age-young-adults",
      ageGroupName: "Young Adults",
      groupId: "group-north-circle",
      groupName: "North Circle",
      unitId: "unit-north-a",
      unitName: "Unit A",
      role: "member",
      status: "active",
      email: "harper.quinn@example.test",
    },
    {
      id: "member-riley-chen",
      membershipId: "membership-riley-chen",
      name: "Riley Chen",
      title: "deacon",
      initials: "RC",
      ageGroupId: "age-young-adults",
      ageGroupName: "Young Adults",
      groupId: "group-harbor-circle",
      groupName: "Harbor Circle",
      unitId: "unit-harbor-a",
      unitName: "Unit A",
      role: "group_leader",
      status: "active",
      email: "riley.chen@example.test",
    },
    {
      id: "member-taylor-park",
      membershipId: "membership-taylor-park",
      name: "Taylor Park",
      title: "sister",
      initials: "TP",
      ageGroupId: "age-young-adults",
      ageGroupName: "Young Adults",
      groupId: "group-harbor-circle",
      groupName: "Harbor Circle",
      unitId: "unit-harbor-a",
      unitName: "Unit A",
      role: "unit_leader",
      status: "active",
      email: "taylor.park@example.test",
    },
    {
      id: "member-milo-grant",
      membershipId: "membership-milo-grant",
      name: "Milo Grant",
      title: "brother",
      initials: "MG",
      ageGroupId: "age-young-adults",
      ageGroupName: "Young Adults",
      groupId: "group-south-circle",
      groupName: "South Circle",
      unitId: "unit-south-a",
      unitName: "Unit A",
      role: "member",
      status: "active",
      email: "milo.grant@example.test",
    },
    {
      id: "member-asha-kim",
      membershipId: "membership-asha-kim",
      name: "Asha Kim",
      title: "sister",
      initials: "AK",
      ageGroupId: "age-young-adults",
      ageGroupName: "Young Adults",
      groupId: "group-south-circle",
      groupName: "South Circle",
      unitId: "unit-south-a",
      unitName: "Unit A",
      role: "member",
      status: "pending",
      email: "asha.kim@example.test",
    },
    {
      id: "member-avery-morgan",
      membershipId: "membership-avery-morgan",
      name: "Avery Morgan",
      title: "elder",
      initials: "AM",
      ageGroupId: "age-families",
      ageGroupName: "Families",
      groupId: "group-family-one",
      groupName: "Family One",
      unitId: "unit-family-one-a",
      unitName: "Unit A",
      role: "group_leader",
      status: "active",
      email: "avery.morgan@example.test",
    },
  ],
  invitations: [
    {
      id: "invite-alex-morgan",
      recipient: "Alex Morgan",
      title: "brother",
      role: "member",
      ageGroupId: "age-young-adults",
      ageGroupName: "Young Adults",
      groupId: "group-north-circle",
      groupName: "North Circle",
      unitId: "unit-north-b",
      unitName: "Unit B",
      status: "pending",
      sentAt: "Aug 31, 2026",
      expiresAt: "Sep 3, 2026",
      acceptPath: "/lv-zion-admin-preview?previewInvite=invite-alex-morgan",
    },
    {
      id: "invite-jamie-rivers",
      recipient: "Jamie Rivers",
      title: "sister",
      role: "unit_leader",
      ageGroupId: "age-young-adults",
      ageGroupName: "Young Adults",
      groupId: "group-south-circle",
      groupName: "South Circle",
      unitId: "unit-south-a",
      unitName: "Unit A",
      status: "setting_up",
      sentAt: "Aug 30, 2026",
      expiresAt: "Sep 2, 2026",
      acceptPath: "/lv-zion-admin-preview?previewInvite=invite-jamie-rivers",
    },
    {
      id: "invite-robin-gray",
      recipient: "Robin Gray",
      role: "member",
      ageGroupId: "age-families",
      ageGroupName: "Families",
      groupId: "group-family-two",
      groupName: "Family Two",
      unitId: "unit-family-two-a",
      unitName: "Unit A",
      status: "expired",
      sentAt: "Aug 20, 2026",
      expiresAt: "Aug 23, 2026",
    },
    {
      id: "invite-cameron-lee",
      recipient: "Cameron Lee",
      title: "brother",
      role: "member",
      ageGroupId: "age-families",
      ageGroupName: "Families",
      groupId: "group-family-one",
      groupName: "Family One",
      unitId: "unit-family-one-b",
      unitName: "Unit B",
      status: "accepted",
      sentAt: "Aug 14, 2026",
      expiresAt: "Aug 17, 2026",
    },
    {
      id: "invite-skyler-james",
      recipient: "Skyler James",
      title: "sister",
      role: "member",
      ageGroupId: "age-young-adults",
      ageGroupName: "Young Adults",
      groupId: "group-quiet-circle",
      groupName: "Quiet Circle",
      unitId: "unit-quiet-a",
      unitName: "Unit A",
      status: "revoked",
      sentAt: "Aug 12, 2026",
      expiresAt: "Aug 15, 2026",
    },
  ],
};

function clone<T>(value: T): T {
  return structuredClone(value);
}

function refreshCounts(snapshot: ManagementSnapshot): void {
  for (const ageGroup of snapshot.ageGroups) {
    const ageMembers = snapshot.members.filter((member) => member.ageGroupId === ageGroup.id);
    ageGroup.memberCount = ageMembers.length;
    for (const group of ageGroup.groups) {
      const groupMembers = ageMembers.filter((member) => member.groupId === group.id);
      group.memberCount = groupMembers.length;
      for (const unit of group.units) unit.memberCount = groupMembers.filter((member) => member.unitId === unit.id).length;
    }
  }
}

function inviteMatches(invite: InviteRecord, kind: NodeKind, id: string): boolean {
  if (kind === "age-group") return invite.ageGroupId === id;
  if (kind === "group") return invite.groupId === id;
  return invite.unitId === id;
}

function memberMatches(member: MemberRecord, kind: NodeKind, id: string): boolean {
  if (kind === "age-group") return member.ageGroupId === id;
  if (kind === "group") return member.groupId === id;
  return member.unitId === id;
}

function initialState(): ManagementSnapshot {
  const snapshot = clone(initialSnapshot);
  refreshCounts(snapshot);
  return snapshot;
}

export function createPreviewClient(): PartnerManagementClient {
  const snapshot = initialState();
  let sequence = 0;

  function nextId(prefix: string): string {
    sequence += 1;
    return `preview-${prefix}-${sequence}`;
  }

  function findGroup(id: string): { ageGroup: AgeGroupRecord; group: GroupRecord } | undefined {
    for (const ageGroup of snapshot.ageGroups) {
      const group = ageGroup.groups.find((item) => item.id === id);
      if (group) return { ageGroup, group };
    }
    return undefined;
  }

  function findUnit(id: string): { ageGroup: AgeGroupRecord; group: GroupRecord; unit: UnitRecord } | undefined {
    for (const ageGroup of snapshot.ageGroups) {
      for (const group of ageGroup.groups) {
        const unit = group.units.find((item) => item.id === id);
        if (unit) return { ageGroup, group, unit };
      }
    }
    return undefined;
  }

  function archivePreview(kind: NodeKind, id: string): ArchivePreview {
    const relevantMembers = snapshot.members.filter((member) => memberMatches(member, kind, id));
    const relevantInvitations = snapshot.invitations.filter((invite) =>
      inviteMatches(invite, kind, id) && (invite.status === "pending" || invite.status === "setting_up"),
    );
    const leaders = kind === "age-group"
      ? snapshot.ageGroups.find((item) => item.id === id)?.groups.flatMap((group) => [group.leaderName, ...group.units.map((unit) => unit.leaderName)]).filter(Boolean).length ?? 0
      : kind === "group"
        ? findGroup(id)?.group.units.reduce((count, unit) => count + (unit.leaderName ? 1 : 0), findGroup(id)?.group.leaderName ? 1 : 0) ?? 0
        : findUnit(id)?.unit.leaderName ? 1 : 0;
    const blockers: ArchivePreview["blockers"] = [];
    if (relevantMembers.length > 0) blockers.push({ kind: "people", count: relevantMembers.length, message: "Move or deactivate these accounts before archiving this record.", action: "review_people" });
    if (leaders > 0) blockers.push({ kind: "leaders", count: leaders, message: "End or move every leadership appointment before archiving this record.", action: "edit_leader" });
    if (relevantInvitations.length > 0) blockers.push({ kind: "invitations", count: relevantInvitations.length, message: "Review open invitations before archiving this record.", action: "review_invitations" });

    const emptyDescendants: ArchivePreview["emptyDescendants"] = [];
    if (kind === "age-group") {
      const ageGroup = snapshot.ageGroups.find((item) => item.id === id);
      for (const group of ageGroup?.groups ?? []) {
        if (!group.memberCount && !group.leaderName && !snapshot.invitations.some((invite) => invite.groupId === group.id && (invite.status === "pending" || invite.status === "setting_up"))) emptyDescendants.push({ type: "group", id: group.id, name: group.name });
        for (const unit of group.units) {
          if (!unit.memberCount && !unit.leaderName && !snapshot.invitations.some((invite) => invite.unitId === unit.id && (invite.status === "pending" || invite.status === "setting_up"))) emptyDescendants.push({ type: "unit", id: unit.id, name: unit.name });
        }
      }
    } else if (kind === "group") {
      const found = findGroup(id);
      for (const unit of found?.group.units ?? []) if (!unit.memberCount && !unit.leaderName && !snapshot.invitations.some((invite) => invite.unitId === unit.id && (invite.status === "pending" || invite.status === "setting_up"))) emptyDescendants.push({ type: "unit", id: unit.id, name: unit.name });
    }
    return { canArchive: blockers.length === 0, emptyDescendants, blockers };
  }

  const client: PartnerManagementClient = {
    async load() {
      return clone(snapshot);
    },

    async createInvitation(input: NewInvitation) {
      const ageGroup = snapshot.ageGroups.find((item) => item.id === input.ageGroupId);
      const group = ageGroup?.groups.find((item) => item.id === input.groupId);
      const unit = group?.units.find((item) => item.id === input.unitId);
      if (!ageGroup || !group || (input.unitId && !unit)) throw new Error("Choose an active preview placement before creating an invitation.");
      const invite: InviteRecord = {
        id: nextId("invite"),
        recipient: input.recipient,
        title: input.title,
        role: input.role,
        ageGroupId: ageGroup.id,
        ageGroupName: ageGroup.name,
        groupId: group.id,
        groupName: group.name,
        unitId: unit?.id,
        unitName: unit?.name,
        status: "pending",
        sentAt: "Preview now",
        expiresAt: "Preview in 72 hours",
        acceptPath: `/lv-zion-admin-preview?previewInvite=${nextId("link")}`,
      };
      snapshot.invitations = [invite, ...snapshot.invitations];
      return clone(invite);
    },

    async resendInvitation(id, title) {
      const current = snapshot.invitations.find((invite) => invite.id === id);
      if (!current) throw new Error("The preview invitation could not be found.");
      if (title) current.title = title;
      current.status = "pending";
      current.sentAt = "Preview now";
      current.expiresAt = "Preview in 72 hours";
      current.acceptPath = `/lv-zion-admin-preview?previewInvite=${nextId("link")}`;
      return clone(current);
    },

    async revokeInvitation(id) {
      const current = snapshot.invitations.find((invite) => invite.id === id);
      if (!current) throw new Error("The preview invitation could not be found.");
      current.status = "revoked";
      current.acceptPath = undefined;
      return clone(current);
    },

    async previewArchive(input) {
      return clone(archivePreview(input.kind, input.id));
    },

    async archiveNode(input) {
      const impact = archivePreview(input.kind, input.id);
      if (!impact.canArchive) throw new Error("Archive is blocked until the listed people, leaders, or invitations are resolved.");
      if (input.kind === "age-group") {
        const ageGroup = snapshot.ageGroups.find((item) => item.id === input.id);
        if (!ageGroup) throw new Error("The preview age group could not be found.");
        ageGroup.archived = true;
        ageGroup.groups.forEach((group) => { group.archived = true; group.units.forEach((unit) => { unit.archived = true; }); });
      } else if (input.kind === "group") {
        const group = findGroup(input.id)?.group;
        if (!group) throw new Error("The preview group could not be found.");
        group.archived = true;
        group.units.forEach((unit) => { unit.archived = true; });
      } else {
        const unit = findUnit(input.id)?.unit;
        if (!unit) throw new Error("The preview unit could not be found.");
        unit.archived = true;
      }
    },

    async restoreNode(input) {
      if (input.kind === "age-group") {
        const ageGroup = snapshot.ageGroups.find((item) => item.id === input.id);
        if (!ageGroup) throw new Error("The preview age group could not be found.");
        ageGroup.archived = false;
        return;
      }
      if (input.kind === "group") {
        const found = findGroup(input.id);
        if (!found || found.ageGroup.archived) throw new Error("Restore the parent age group first.");
        found.group.archived = false;
        return;
      }
      const found = findUnit(input.id);
      if (!found || found.ageGroup.archived || found.group.archived) throw new Error("Restore the parent record first.");
      found.unit.archived = false;
    },

    async createNode(input) {
      if (input.name.trim().length < 2) throw new Error("Preview names must contain at least two characters.");
      if (input.kind === "age-group") {
        const node: AgeGroupRecord = { id: nextId("age-group"), name: input.name.trim(), memberCount: 0, groups: [] };
        snapshot.ageGroups.push(node);
        return { id: node.id, name: node.name };
      }
      if (input.kind === "group") {
        if (!input.ageGroupId) throw new Error("Choose an age group for this preview group.");
        const ageGroup = snapshot.ageGroups.find((item) => item.id === input.ageGroupId);
        if (!ageGroup || ageGroup.archived) throw new Error("Choose an active preview age group.");
        const node: GroupRecord = { id: nextId("group"), name: input.name.trim(), memberCount: 0, units: [] };
        ageGroup.groups.push(node);
        return { id: node.id, name: node.name };
      }
      if (!input.groupId) throw new Error("Choose a group for this preview unit.");
      const found = findGroup(input.groupId);
      if (!found || found.ageGroup.archived || found.group.archived) throw new Error("Choose an active preview group.");
      const node: UnitRecord = { id: nextId("unit"), name: input.name.trim(), memberCount: 0 };
      found.group.units.push(node);
      return { id: node.id, name: node.name };
    },

    async createNodes(input) {
      if (input.kind === "group") {
        const ageGroup = snapshot.ageGroups.find((item) => item.id === input.ageGroupId);
        if (!ageGroup || ageGroup.archived) throw new Error("Choose an active preview age group.");
        const groups = input.groups.map((groupInput) => {
          const group: GroupRecord = {
            id: nextId("group"), name: groupInput.name.trim(), memberCount: 0,
            units: groupInput.units.map((name) => ({ id: nextId("unit"), name: name.trim(), memberCount: 0 })),
          };
          ageGroup.groups.push(group);
          return { id: group.id, name: group.name, units: group.units.map((unit) => ({ id: unit.id, name: unit.name })) };
        });
        return { type: "group", groups };
      }
      const found = findGroup(input.groupId);
      if (!found || found.ageGroup.archived || found.group.archived) throw new Error("Choose an active preview group.");
      const units = input.names.map((name) => {
        const unit: UnitRecord = { id: nextId("unit"), name: name.trim(), memberCount: 0 };
        found.group.units.push(unit);
        return { id: unit.id, name: unit.name };
      });
      return { type: "unit", units };
    },

    async updateNode(input) {
      const name = input.name.trim();
      if (name.length < 2) throw new Error("Preview names must contain at least two characters.");
      let oldName = "";
      if (input.kind === "age-group") {
        const ageGroup = snapshot.ageGroups.find((item) => item.id === input.id);
        if (!ageGroup) throw new Error("The preview age group could not be found.");
        oldName = ageGroup.name;
        ageGroup.name = name;
        snapshot.members.forEach((member) => { if (member.ageGroupId === input.id) member.ageGroupName = name; });
        snapshot.invitations.forEach((invite) => { if (invite.ageGroupId === input.id) invite.ageGroupName = name; });
      } else if (input.kind === "group") {
        const found = findGroup(input.id);
        if (!found) throw new Error("The preview group could not be found.");
        oldName = found.group.name;
        found.group.name = name;
        snapshot.members.forEach((member) => { if (member.groupId === input.id) member.groupName = name; });
        snapshot.invitations.forEach((invite) => { if (invite.groupId === input.id) invite.groupName = name; });
      } else {
        const found = findUnit(input.id);
        if (!found) throw new Error("The preview unit could not be found.");
        oldName = found.unit.name;
        found.unit.name = name;
        snapshot.members.forEach((member) => { if (member.unitId === input.id) member.unitName = name; });
        snapshot.invitations.forEach((invite) => { if (invite.unitId === input.id) invite.unitName = name; });
      }
      if (!oldName) throw new Error("The preview record could not be renamed.");
    },

    async updateMember(input) {
      const member = snapshot.members.find((item) => item.membershipId === input.membershipId);
      if (!member) throw new Error("The preview member could not be found.");
      const previousName = member.name;
      member.name = input.displayName.trim();
      member.title = input.title;
      member.initials = member.name.split(/\s+/).slice(0, 2).map((part) => part[0]).join("").toUpperCase();
      for (const ageGroup of snapshot.ageGroups) for (const group of ageGroup.groups) {
        if (group.leaderName === previousName) { group.leaderName = member.name; group.leaderTitle = member.title; }
        for (const unit of group.units) if (unit.leaderName === previousName) { unit.leaderName = member.name; unit.leaderTitle = member.title; }
      }
    },

    async moveMember(input) {
      const member = snapshot.members.find((item) => item.membershipId === input.membershipId);
      const ageGroup = snapshot.ageGroups.find((item) => item.id === input.ageGroupId);
      const group = ageGroup?.groups.find((item) => item.id === input.groupId);
      const unit = group?.units.find((item) => item.id === input.unitId);
      if (!member || !ageGroup || !group || (input.unitId && !unit)) throw new Error("Choose a valid active preview placement.");
      member.ageGroupId = ageGroup.id;
      member.ageGroupName = ageGroup.name;
      member.groupId = group.id;
      member.groupName = group.name;
      member.unitId = unit?.id;
      member.unitName = unit?.name;
      refreshCounts(snapshot);
    },

    async appointLeader(input) {
      const member = snapshot.members.find((item) => item.id === input.memberId && item.status === "active");
      if (!member) throw new Error("Choose an active preview member.");
      if (input.role === "group_leader") {
        const found = input.groupId ? findGroup(input.groupId) : undefined;
        if (!found || found.ageGroup.archived || found.group.archived) throw new Error("Choose an active preview group.");
        if (found.group.leaderName && !input.replaceCurrent) throw new Error("Review the current group leader before replacing the role.");
        const previousName = found.group.leaderName;
        if (previousName) {
          const previous = snapshot.members.find((item) => item.name === previousName);
          if (previous) previous.role = "member";
        }
        found.group.leaderName = member.name;
        found.group.leaderTitle = member.title;
        found.group.leaderAppointmentId = nextId("appointment");
        member.role = "group_leader";
      } else {
        const found = input.unitId ? findUnit(input.unitId) : undefined;
        if (!found || found.ageGroup.archived || found.group.archived || found.unit.archived) throw new Error("Choose an active preview unit.");
        if (found.unit.leaderName && !input.replaceCurrent) throw new Error("Review the current unit leader before replacing the role.");
        const previousName = found.unit.leaderName;
        if (previousName) {
          const previous = snapshot.members.find((item) => item.name === previousName);
          if (previous) previous.role = "member";
        }
        found.unit.leaderName = member.name;
        found.unit.leaderTitle = member.title;
        found.unit.leaderAppointmentId = nextId("appointment");
        member.role = "unit_leader";
      }
      return { leaderName: member.name };
    },

    async endLeader(appointmentId) {
      for (const ageGroup of snapshot.ageGroups) for (const group of ageGroup.groups) {
        if (group.leaderAppointmentId === appointmentId) {
          const former = group.leaderName;
          group.leaderName = undefined;
          group.leaderTitle = undefined;
          group.leaderAppointmentId = undefined;
          if (former) {
            const previous = snapshot.members.find((item) => item.name === former);
            if (previous) previous.role = "member";
          }
          return;
        }
        for (const unit of group.units) if (unit.leaderAppointmentId === appointmentId) {
          const former = unit.leaderName;
          unit.leaderName = undefined;
          unit.leaderTitle = undefined;
          unit.leaderAppointmentId = undefined;
          if (former) {
            const previous = snapshot.members.find((item) => item.name === former);
            if (previous) previous.role = "member";
          }
          return;
        }
      }
      throw new Error("The preview leadership appointment could not be found.");
    },
  };

  return client;
}

export const previewClient = createPreviewClient();
