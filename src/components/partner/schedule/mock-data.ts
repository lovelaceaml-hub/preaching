import type { AvailabilityStatus, PartnerSnapshot } from "./types";

function exampleSlots(status: Exclude<AvailabilityStatus, "unknown">) {
  return Object.fromEntries(
    ["16:00", "16:30", "17:00", "17:30", "18:00", "18:30", "19:00", "19:30"]
      .map((slot) => [slot, status]),
  ) as Record<string, Exclude<AvailabilityStatus, "unknown">>;
}

export const partnerMockSnapshot: PartnerSnapshot = {
  companionEnabled: true,
  currentUser: {
    id: "ruth",
    name: "Ruth M.",
    initials: "RM",
    groupId: "g1",
    groupName: "Group 1",
    unitName: "Unit A",
    role: "group_leader",
    availability: "available",
    availableRange: "5:00–7:00 PM",
  },
  ageGroupName: "Female Young Adults",
  ageGroupId: "age-fya",
  availableAgeGroups: [{ id: "age-fya", name: "Female Young Adults" }],
  weekLabel: "July 20–23",
  weekStart: "2026-07-20",
  availabilityConfirmed: false,
  groups: [
    { id: "g1", name: "Group 1" },
    { id: "g2", name: "Group 2" },
    { id: "g3", name: "Group 3" },
  ],
  days: [
    { id: "mon", shortLabel: "Mon", dateLabel: "Jul 20", fullDateLabel: "Monday, July 20", missingAvailability: 0, needsPartner: 0, needsLocation: 0, conflicts: 0 },
    { id: "tue", shortLabel: "Tue", dateLabel: "Jul 21", fullDateLabel: "Tuesday, July 21", missingAvailability: 2, needsPartner: 1, needsLocation: 1, conflicts: 0 },
    { id: "wed", shortLabel: "Wed", dateLabel: "Jul 22", fullDateLabel: "Wednesday, July 22", missingAvailability: 0, needsPartner: 0, needsLocation: 0, conflicts: 1 },
    { id: "thu", shortLabel: "Thu", dateLabel: "Jul 23", fullDateLabel: "Thursday, July 23", missingAvailability: 1, needsPartner: 0, needsLocation: 0, conflicts: 0 },
  ],
  members: [
    { id: "ruth", name: "Ruth M.", initials: "RM", groupId: "g1", groupName: "Group 1", unitName: "Unit A", availability: "available", availableRange: "5:00–7:00 PM" },
    { id: "sofia", name: "Sofia T.", initials: "ST", groupId: "g1", groupName: "Group 1", unitName: "Unit B", availability: "available", availableRange: "5:30–7:00 PM" },
    { id: "priya", name: "Priya K.", initials: "PK", groupId: "g1", groupName: "Group 1", unitName: "Unit A", availability: "available", availableRange: "5:00–6:00 PM" },
    { id: "elena", name: "Elena V.", initials: "EV", groupId: "g2", groupName: "Group 2", availability: "available", availableRange: "5:00–7:00 PM" },
    { id: "grace", name: "Grace L.", initials: "GL", groupId: "g3", groupName: "Group 3", unitName: "Unit C", availability: "available", availableRange: "6:00–7:00 PM" },
    { id: "anna", name: "Anna S.", initials: "AS", groupId: "g2", groupName: "Group 2", availability: "unavailable", conflict: "Already scheduled 5:00–6:30 PM" },
    { id: "maya", name: "Maya R.", initials: "MR", groupId: "g3", groupName: "Group 3", availability: "unknown" },
    { id: "nadia", name: "Nadia P.", initials: "NP", groupId: "g2", groupName: "Group 2", unitName: "Unit D", availability: "available", availableRange: "5:00–7:30 PM" },
    { id: "leah", name: "Leah C.", initials: "LC", groupId: "g2", groupName: "Group 2", unitName: "Unit D", availability: "available", availableRange: "5:30–7:00 PM" },
  ],
  assignments: [
    {
      id: "a1",
      version: 1,
      dayId: "tue",
      dateLabel: "Tuesday, July 21",
      time: "5:30–7:00 PM",
      location: "Target",
      locationDetail: "Boca Park",
      status: "published",
      members: [
        { id: "ruth", name: "Ruth M.", initials: "RM", groupId: "g1", groupName: "Group 1", unitName: "Unit A", availability: "available", confirmation: "confirmed", confirmationVersion: 1 },
        { id: "elena", name: "Elena V.", initials: "EV", groupId: "g2", groupName: "Group 2", availability: "available", confirmation: "awaiting", confirmationVersion: 0 },
      ],
    },
    {
      id: "a2",
      version: 1,
      dayId: "tue",
      dateLabel: "Tuesday, July 21",
      time: "4:30–6:00 PM",
      location: "Smith's",
      locationDetail: "Rampart & Lake Mead",
      status: "published",
      members: [
        { id: "sofia", name: "Sofia T.", initials: "ST", groupId: "g1", groupName: "Group 1", availability: "available", confirmation: "confirmed", confirmationVersion: 1 },
        { id: "grace", name: "Grace L.", initials: "GL", groupId: "g3", groupName: "Group 3", unitName: "Unit C", availability: "available", confirmation: "confirmed", confirmationVersion: 1 },
      ],
    },
    {
      id: "a3",
      version: 1,
      dayId: "wed",
      dateLabel: "Wednesday, July 22",
      time: "6:00–7:30 PM",
      location: "Albertsons",
      locationDetail: "Charleston & Hualapai",
      status: "changed",
      conflict: "Partner reported a change. A replacement is needed.",
      members: [
        { id: "priya", name: "Priya K.", initials: "PK", groupId: "g1", groupName: "Group 1", unitName: "Unit A", availability: "available", confirmation: "confirmed", confirmationVersion: 1 },
        { id: "anna", name: "Anna S.", initials: "AS", groupId: "g2", groupName: "Group 2", availability: "unavailable", confirmation: "changed", confirmationVersion: 2 },
      ],
    },
    {
      id: "a4",
      version: 1,
      dayId: "mon",
      dateLabel: "Monday, July 20",
      time: "5:00–6:30 PM",
      location: "Vons",
      locationDetail: "Desert Inn & Durango",
      status: "draft",
      members: [
        { id: "sofia", name: "Sofia T.", initials: "ST", groupId: "g1", groupName: "Group 1", availability: "available", confirmation: "awaiting", confirmationVersion: 0 },
        { id: "elena", name: "Elena V.", initials: "EV", groupId: "g2", groupName: "Group 2", availability: "available", confirmation: "awaiting", confirmationVersion: 0 },
      ],
    },
  ],
  availability: [
    { id: "mon", dayLabel: "Monday", dateLabel: "Jul 20", status: "available", start: "5:00 PM", end: "7:00 PM", slots: exampleSlots("available") },
    { id: "tue", dayLabel: "Tuesday", dateLabel: "Jul 21", status: "available", start: "5:00 PM", end: "7:00 PM", slots: exampleSlots("available") },
    { id: "wed", dayLabel: "Wednesday", dateLabel: "Jul 22", status: "unsure", start: "5:30 PM", end: "7:00 PM", slots: exampleSlots("unsure") },
    { id: "thu", dayLabel: "Thursday", dateLabel: "Jul 23", status: "unavailable", start: "4:00 PM", end: "8:00 PM", slots: exampleSlots("unavailable") },
  ],
  lastUpdatedLabel: "Updated a few moments ago",
  locations: [
    { id: 1, name: "Target (Boca Park)", label: "Target (Boca Park) · 8750 W Charleston Blvd", detail: "8750 W Charleston Blvd" },
  ],
};
