import type { ManagementSnapshot } from "./types";

export const MOCK_MANAGEMENT_SNAPSHOT: ManagementSnapshot = {
  viewer: {
    name: "Sample Administrator",
    role: "app_admin",
    scopeLabel: "All age groups",
    companionEnabled: true,
    companionAgeGroupId: "male-young-adult",
  },
  ageGroups: [
    {
      id: "female-young-adult",
      name: "Female Young Adults",
      memberCount: 24,
      groups: [
        {
          id: "fya-group-1",
          name: "Group 1",
          memberCount: 9,
          leaderName: "Missionary Ruth M.",
          units: [
            { id: "fya-g1-unit-a", name: "Unit A", memberCount: 5, leaderName: "Sis. Elena R." },
            { id: "fya-g1-unit-b", name: "Unit B", memberCount: 4 },
          ],
        },
        {
          id: "fya-group-2",
          name: "Group 2",
          memberCount: 8,
          leaderName: "Missionary Grace K.",
          units: [{ id: "fya-g2-unit-a", name: "Unit A", memberCount: 8, leaderName: "Sis. Naomi J." }],
        },
        {
          id: "fya-group-3",
          name: "Group 3",
          memberCount: 7,
          units: [{ id: "fya-g3-unit-a", name: "Unit A", memberCount: 7 }],
        },
      ],
    },
    {
      id: "male-adult",
      name: "Male Adults",
      memberCount: 31,
      groups: [
        {
          id: "ma-group-1",
          name: "Group 1",
          memberCount: 16,
          leaderName: "Deacon Daniel R.",
          units: [
            { id: "ma-g1-unit-a", name: "Unit A", memberCount: 8, leaderName: "Br. Caleb W." },
            { id: "ma-g1-unit-b", name: "Unit B", memberCount: 8 },
          ],
        },
        {
          id: "ma-group-2",
          name: "Group 2",
          memberCount: 15,
          leaderName: "Deacon Marcus J.",
          units: [{ id: "ma-g2-unit-a", name: "Unit A", memberCount: 15 }],
        },
      ],
    },
    {
      id: "female-adult",
      name: "Female Adults",
      memberCount: 28,
      groups: [
        {
          id: "fa-group-1",
          name: "Group 1",
          memberCount: 14,
          leaderName: "Missionary Sarah L.",
          units: [{ id: "fa-g1-unit-a", name: "Unit A", memberCount: 14 }],
        },
        {
          id: "fa-group-2",
          name: "Group 2",
          memberCount: 14,
          units: [{ id: "fa-g2-unit-a", name: "Unit A", memberCount: 14 }],
        },
      ],
    },
  ],
  members: [
    { id: "m-ruth", name: "Missionary Ruth M.", initials: "RM", ageGroupId: "female-young-adult", ageGroupName: "Female Young Adults", groupId: "fya-group-1", groupName: "Group 1", unitId: "fya-g1-unit-a", unitName: "Unit A", role: "group_leader", status: "active", email: "ruth@example.org" },
    { id: "m-elena", name: "Sis. Elena R.", initials: "ER", ageGroupId: "female-young-adult", ageGroupName: "Female Young Adults", groupId: "fya-group-1", groupName: "Group 1", unitId: "fya-g1-unit-a", unitName: "Unit A", role: "unit_leader", status: "active", email: "elena@example.org" },
    { id: "m-anna", name: "Sis. Anna P.", initials: "AP", ageGroupId: "female-young-adult", ageGroupName: "Female Young Adults", groupId: "fya-group-1", groupName: "Group 1", unitId: "fya-g1-unit-b", unitName: "Unit B", role: "member", status: "active", email: "anna@example.org" },
    { id: "m-grace", name: "Missionary Grace K.", initials: "GK", ageGroupId: "female-young-adult", ageGroupName: "Female Young Adults", groupId: "fya-group-2", groupName: "Group 2", unitId: "fya-g2-unit-a", unitName: "Unit A", role: "group_leader", status: "active", email: "grace@example.org" },
    { id: "m-naomi", name: "Sis. Naomi J.", initials: "NJ", ageGroupId: "female-young-adult", ageGroupName: "Female Young Adults", groupId: "fya-group-2", groupName: "Group 2", unitId: "fya-g2-unit-a", unitName: "Unit A", role: "unit_leader", status: "active", email: "naomi@example.org" },
    { id: "m-sophia", name: "Sis. Sophia T.", initials: "ST", ageGroupId: "female-young-adult", ageGroupName: "Female Young Adults", groupId: "fya-group-3", groupName: "Group 3", unitId: "fya-g3-unit-a", unitName: "Unit A", role: "member", status: "pending", email: "sophia@example.org" },
    { id: "m-daniel", name: "Deacon Daniel R.", initials: "DR", ageGroupId: "male-adult", ageGroupName: "Male Adults", groupId: "ma-group-1", groupName: "Group 1", unitId: "ma-g1-unit-a", unitName: "Unit A", role: "group_leader", status: "active", email: "daniel@example.org" },
    { id: "m-caleb", name: "Br. Caleb W.", initials: "CW", ageGroupId: "male-adult", ageGroupName: "Male Adults", groupId: "ma-group-1", groupName: "Group 1", unitId: "ma-g1-unit-a", unitName: "Unit A", role: "unit_leader", status: "inactive", email: "caleb@example.org" },
  ],
  invitations: [
    { id: "invite-1", recipient: "julia@example.org", role: "member", ageGroupId: "female-young-adult", ageGroupName: "Female Young Adults", groupId: "fya-group-1", groupName: "Group 1", unitId: "fya-g1-unit-b", unitName: "Unit B", status: "pending", sentAt: "Jul 16, 2026", expiresAt: "Jul 23, 2026" },
    { id: "invite-2", recipient: "michelle@example.org", role: "unit_leader", ageGroupId: "female-young-adult", ageGroupName: "Female Young Adults", groupId: "fya-group-3", groupName: "Group 3", unitId: "fya-g3-unit-a", unitName: "Unit A", status: "expired", sentAt: "Jul 5, 2026", expiresAt: "Jul 12, 2026" },
    { id: "invite-3", recipient: "andre@example.org", role: "member", ageGroupId: "male-adult", ageGroupName: "Male Adults", groupId: "ma-group-2", groupName: "Group 2", unitId: "ma-g2-unit-a", unitName: "Unit A", status: "accepted", sentAt: "Jul 10, 2026", expiresAt: "Jul 17, 2026" },
  ],
};
