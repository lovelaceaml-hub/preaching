export type PreviewRole =
  | "member"
  | "unit-leader"
  | "group-leader"
  | "overseer"
  | "assistant-overseer"
  | "app-admin";

export type AvailabilityStatus = "not-answered" | "available" | "not-sure" | "unavailable";

export type DayAvailability = {
  status: AvailabilityStatus;
  from: string;
  until: string;
};

export type Availability = Record<"Monday" | "Tuesday" | "Wednesday" | "Thursday", DayAvailability>;

export type PreviewState = {
  role: PreviewRole;
  activeView: string;
  prepStage: number;
  targetMemberId: string;
  availability: Record<string, Availability>;
  includeOtherGroups: boolean;
  suggestionsGenerated: boolean;
  approvedSuggestionIds: string[];
  selectedSuggestionIds: string[];
  rejectedSuggestionIds: string[];
  lockedSuggestionIds: string[];
  changedSuggestionIds: string[];
  publishedSuggestionIds: string[];
  publishedAt: string | null;
};

export type SampleScheduleTeam = {
  id: string;
  sourceSuggestionId: "two-person" | "three-person" | "bridge" | null;
  day: "Monday" | "Tuesday" | "Wednesday" | "Thursday";
  time: string;
  startMinutes: number;
  endMinutes: number;
  kind: "2-person team" | "3-person team" | "Bridge handoff";
  people: string[];
  groupLabel: string;
  place: string;
  confirmation: string;
  segments?: { time: string; people: string[] }[];
  handoffThrough?: string;
};

export const roles: { value: PreviewRole; label: string; scope: string }[] = [
  { value: "member", label: "Member", scope: "My availability and age-group schedule" },
  { value: "unit-leader", label: "Unit leader", scope: "Age-group availability and unit planning" },
  { value: "group-leader", label: "Group leader", scope: "Age-group availability and group planning" },
  { value: "overseer", label: "Overseer", scope: "All age groups and schedules" },
  { value: "assistant-overseer", label: "Assistant overseer", scope: "All age groups and schedules" },
  { value: "app-admin", label: "App admin", scope: "Organization setup and proxy availability; no scheduling authority" },
];

export const ageGroups = [
  { id: "male-young-adults", label: "Male Young Adults", groups: "Group One · Group Two", readiness: "18 of 21 ready", attention: 3 },
  { id: "male-adults", label: "Male Adults", groups: "Fremont Group", readiness: "24 of 26 ready", attention: 2 },
  { id: "female-young-adults", label: "Female Young Adults", groups: "Group One · Group Two · Group Three", readiness: "16 of 18 ready", attention: 2 },
  { id: "female-adults", label: "Female Adults", groups: "North · Central · South · Sunrise", readiness: "29 of 31 ready", attention: 2 },
] as const;

export const members = [
  { id: "samuel", name: "Br. Samuel Brooks", initials: "SB", group: "Group One", unit: "Unit A", role: "Member" },
  { id: "daniel", name: "Br. Daniel Cho", initials: "DC", group: "Group One", unit: "Unit A", role: "Unit leader" },
  { id: "mateo", name: "Br. Mateo Rivera", initials: "MR", group: "Group One", unit: "Unit B", role: "Member" },
  { id: "jonah", name: "Br. Jonah Williams", initials: "JW", group: "Group One", unit: "Unit B", role: "Member" },
  { id: "isaac", name: "Br. Isaac Thompson", initials: "IT", group: "Group Two", unit: "Unit C", role: "Group leader" },
  { id: "gabriel", name: "Br. Gabriel Flores", initials: "GF", group: "Group Two", unit: "Unit C", role: "Member" },
  { id: "nathan", name: "Br. Nathan Kim", initials: "NK", group: "Group Two", unit: "Unit D", role: "Member" },
  { id: "alejandro", name: "Missionary Alejandro de la Cruz Hernández", initials: "AH", group: "Group Two", unit: "Unit D", role: "Member" },
] as const;

const available = (from = "5:00 PM", until = "7:00 PM"): DayAvailability => ({ status: "available", from, until });
const unavailable: DayAvailability = { status: "unavailable", from: "", until: "" };
const notSure: DayAvailability = { status: "not-sure", from: "5:30 PM", until: "7:00 PM" };
const notAnswered: DayAvailability = { status: "not-answered", from: "5:00 PM", until: "7:00 PM" };

export const initialAvailability: Record<string, Availability> = {
  samuel: { Monday: available(), Tuesday: available("5:30 PM", "7:30 PM"), Wednesday: unavailable, Thursday: available("4:30 PM", "6:30 PM") },
  daniel: { Monday: available("5:30 PM", "7:30 PM"), Tuesday: available(), Wednesday: available("5:00 PM", "6:30 PM"), Thursday: unavailable },
  mateo: { Monday: available("5:00 PM", "6:30 PM"), Tuesday: notSure, Wednesday: available(), Thursday: available() },
  jonah: { Monday: unavailable, Tuesday: available("6:00 PM", "8:00 PM"), Wednesday: available("5:30 PM", "7:30 PM"), Thursday: notAnswered },
  isaac: { Monday: available(), Tuesday: available(), Wednesday: unavailable, Thursday: available("5:30 PM", "7:30 PM") },
  gabriel: { Monday: available("5:30 PM", "7:30 PM"), Tuesday: unavailable, Wednesday: available(), Thursday: available() },
  nathan: { Monday: notAnswered, Tuesday: available("5:00 PM", "8:00 PM"), Wednesday: available("5:00 PM", "8:00 PM"), Thursday: unavailable },
  alejandro: { Monday: available("4:30 PM", "6:30 PM"), Tuesday: available(), Wednesday: notSure, Thursday: available("5:00 PM", "7:30 PM") },
};

export const suggestions = [
  {
    id: "two-person",
    type: "2-person team",
    day: "Monday",
    time: "5:30–6:30 PM",
    place: "Boca Park",
    people: ["Br. Samuel Brooks", "Br. Mateo Rivera"],
    reason: "Same group · different units · 60-minute shared window · no schedule conflict",
    otherGroup: false,
  },
  {
    id: "three-person",
    type: "3-person team",
    day: "Tuesday",
    time: "6:00–7:00 PM",
    place: "Downtown Summerlin",
    people: ["Br. Mateo Rivera", "Br. Jonah Williams", "Br. Daniel Cho"],
    reason: "Same group · odd coverage block · all three available",
    otherGroup: false,
  },
  {
    id: "bridge",
    type: "Bridge handoff",
    day: "Wednesday",
    time: "5:00–7:00 PM",
    place: "Centennial Center",
    people: ["Br. Mateo Rivera + Br. Nathan Kim", "Br. Nathan Kim + Br. Gabriel Flores"],
    reason: "Another group in this age group included · Nathan bridges two consecutive one-hour blocks",
    otherGroup: true,
  },
] as const;

export const days = ["Monday", "Tuesday", "Wednesday", "Thursday"] as const;

export const weekSchedule: SampleScheduleTeam[] = [
  {
    id: "monday-group-two",
    sourceSuggestionId: null,
    day: "Monday",
    time: "5:00–5:30 PM",
    startMinutes: 17 * 60,
    endMinutes: 17 * 60 + 30,
    kind: "2-person team",
    people: ["Br. Isaac Thompson", "Br. Gabriel Flores"],
    groupLabel: "Group Two · Unit C",
    place: "Centennial Center",
    confirmation: "2 of 2 confirmed",
  },
  {
    id: "two-person",
    sourceSuggestionId: "two-person",
    day: "Monday",
    time: "5:30–6:30 PM",
    startMinutes: 17 * 60 + 30,
    endMinutes: 18 * 60 + 30,
    kind: "2-person team",
    people: ["Br. Samuel Brooks", "Br. Mateo Rivera"],
    groupLabel: "Group One · Units A and B",
    place: "Boca Park",
    confirmation: "2 of 2 confirmed",
  },
  {
    id: "tuesday-group-two",
    sourceSuggestionId: null,
    day: "Tuesday",
    time: "5:00–6:00 PM",
    startMinutes: 17 * 60,
    endMinutes: 18 * 60,
    kind: "2-person team",
    people: ["Br. Isaac Thompson", "Br. Nathan Kim"],
    groupLabel: "Group Two · Units C and D",
    place: "Boca Park",
    confirmation: "1 confirmed · 1 awaiting",
  },
  {
    id: "three-person",
    sourceSuggestionId: "three-person",
    day: "Tuesday",
    time: "6:00–7:00 PM",
    startMinutes: 18 * 60,
    endMinutes: 19 * 60,
    kind: "3-person team",
    people: ["Br. Mateo Rivera", "Br. Jonah Williams", "Br. Daniel Cho"],
    groupLabel: "Group One · Units A and B",
    place: "Downtown Summerlin",
    confirmation: "3 of 3 confirmed",
  },
  {
    id: "bridge",
    sourceSuggestionId: "bridge",
    day: "Wednesday",
    time: "5:00–7:00 PM",
    startMinutes: 17 * 60,
    endMinutes: 19 * 60,
    kind: "Bridge handoff",
    people: ["Br. Mateo Rivera", "Br. Nathan Kim", "Br. Gabriel Flores"],
    groupLabel: "Groups One and Two",
    place: "Centennial Center",
    confirmation: "2 confirmed · 1 awaiting",
    segments: [
      { time: "5:00–6:00 PM", people: ["Br. Mateo Rivera", "Br. Nathan Kim"] },
      { time: "6:00–7:00 PM", people: ["Br. Nathan Kim", "Br. Gabriel Flores"] },
    ],
    handoffThrough: "Br. Nathan Kim",
  },
  {
    id: "thursday-group-two",
    sourceSuggestionId: null,
    day: "Thursday",
    time: "5:30–6:30 PM",
    startMinutes: 17 * 60 + 30,
    endMinutes: 18 * 60 + 30,
    kind: "2-person team",
    people: ["Br. Gabriel Flores", "Missionary Alejandro de la Cruz Hernández"],
    groupLabel: "Group Two · Units C and D",
    place: "Downtown Summerlin",
    confirmation: "2 of 2 confirmed",
  },
];

export const ageGroupWeekSchedules: Record<string, SampleScheduleTeam[]> = {
  "male-young-adults": weekSchedule,
  "male-adults": [
    {
      id: "male-adults-monday",
      sourceSuggestionId: null,
      day: "Monday",
      time: "6:00–7:00 PM",
      startMinutes: 18 * 60,
      endMinutes: 19 * 60,
      kind: "2-person team",
      people: ["Br. Marcus Allen", "Missionary David Park"],
      groupLabel: "Fremont Group · Units A and B",
      place: "Fremont Street Experience",
      confirmation: "2 of 2 confirmed",
    },
  ],
  "female-young-adults": [
    {
      id: "female-young-adults-monday",
      sourceSuggestionId: null,
      day: "Monday",
      time: "5:00–6:00 PM",
      startMinutes: 17 * 60,
      endMinutes: 18 * 60,
      kind: "2-person team",
      people: ["Sis. Elena Rodríguez", "Sis. Naomi Kim"],
      groupLabel: "Group One · Units A and B",
      place: "Downtown Summerlin",
      confirmation: "1 confirmed · 1 awaiting",
    },
    {
      id: "female-young-adults-tuesday",
      sourceSuggestionId: null,
      day: "Tuesday",
      time: "6:30–7:30 PM",
      startMinutes: 18 * 60 + 30,
      endMinutes: 19 * 60 + 30,
      kind: "3-person team",
      people: ["Sis. Grace Lee", "Sis. Maya Thompson", "Sis. Olivia Rivera"],
      groupLabel: "Groups Two and Three",
      place: "Boca Park",
      confirmation: "3 of 3 confirmed",
    },
  ],
  "female-adults": [
    {
      id: "female-adults-thursday",
      sourceSuggestionId: null,
      day: "Thursday",
      time: "5:30–6:30 PM",
      startMinutes: 17 * 60 + 30,
      endMinutes: 18 * 60 + 30,
      kind: "2-person team",
      people: ["Sis. Rachel Johnson", "Sis. Hannah Flores"],
      groupLabel: "Central and South groups",
      place: "Centennial Center",
      confirmation: "2 of 2 confirmed",
    },
  ],
};

export const defaultPreviewState: PreviewState = {
  role: "group-leader",
  activeView: "prepare",
  prepStage: 0,
  targetMemberId: "samuel",
  availability: initialAvailability,
  includeOtherGroups: false,
  suggestionsGenerated: false,
  approvedSuggestionIds: [],
  selectedSuggestionIds: [],
  rejectedSuggestionIds: [],
  lockedSuggestionIds: [],
  changedSuggestionIds: [],
  publishedSuggestionIds: [],
  publishedAt: null,
};
