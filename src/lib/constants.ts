export const REGIONS = [
  "Summerlin & The Lakes",
  "Centennial Hills & Northwest",
  "North Las Vegas & Aliante",
  "Spring Valley & West",
  "Southwest & Enterprise",
  "South Las Vegas & Silverado Ranch",
  "Henderson & Green Valley",
  "East Las Vegas & Sunrise",
  "Central & Downtown",
] as const;

// Spanish-speaking members are part of the adult male / adult female groups.
export type GroupKey = "ya_male" | "ya_female" | "adult_male" | "adult_female";

export interface GroupDef {
  key: GroupKey;
  en: string;
  es: string;
  short: string;
  chip: string; // tailwind classes for the member chip
  dot: string; // tailwind classes for the legend dot
}

export const GROUPS: GroupDef[] = [
  {
    key: "ya_male",
    en: "Young Adult Male",
    es: "Joven Adulto",
    short: "YA-M",
    chip: "bg-blue-100 text-blue-900 border-blue-300",
    dot: "bg-blue-500",
  },
  {
    key: "ya_female",
    en: "Young Adult Female",
    es: "Joven Adulta",
    short: "YA-F",
    chip: "bg-pink-100 text-pink-900 border-pink-300",
    dot: "bg-pink-500",
  },
  {
    key: "adult_male",
    en: "Adult Male",
    es: "Adulto",
    short: "A-M",
    chip: "bg-emerald-100 text-emerald-900 border-emerald-300",
    dot: "bg-emerald-600",
  },
  {
    key: "adult_female",
    en: "Adult Female",
    es: "Adulta",
    short: "A-F",
    chip: "bg-amber-100 text-amber-900 border-amber-300",
    dot: "bg-amber-500",
  },
];

export const GROUP_KEYS = GROUPS.map((g) => g.key);
export function groupDef(key: string): GroupDef | undefined {
  return GROUPS.find((g) => g.key === key);
}

export interface SlotDef {
  key: string; // 24h start time, e.g. "16:00"
  label: string; // "4:00 PM"
  end: string; // "4:30 PM"
}

export const SLOTS: SlotDef[] = [
  { key: "16:00", label: "4:00 PM", end: "4:30 PM" },
  { key: "16:30", label: "4:30 PM", end: "5:00 PM" },
  { key: "17:00", label: "5:00 PM", end: "5:30 PM" },
  { key: "17:30", label: "5:30 PM", end: "6:00 PM" },
  { key: "18:00", label: "6:00 PM", end: "6:30 PM" },
  { key: "18:30", label: "6:30 PM", end: "7:00 PM" },
  { key: "19:00", label: "7:00 PM", end: "7:30 PM" },
  { key: "19:30", label: "7:30 PM", end: "8:00 PM" },
];

export const SLOT_KEYS = SLOTS.map((s) => s.key);

export const LOCATION_TYPES = [
  "grocery",
  "big-box",
  "shopping-center",
  "mall",
  "home-improvement",
  "discount",
  "library",
  "international-market",
  "university-campus",
  "strip",
] as const;

// Foot-traffic grade: how many preaching targets pass through.
// Grades start as estimates by store type/size; coordinators adjust in Admin.
export interface TrafficDef {
  level: 1 | 2 | 3 | 4;
  en: string;
  es: string;
  teamsEn: string;
  teamsEs: string;
  badge: string; // tailwind classes for the pill
  dot: string; // tailwind classes for the legend dot
  bar: string; // accent classes for dispatch rows
}

export const TRAFFIC: TrafficDef[] = [
  {
    level: 1,
    en: "Light",
    es: "Ligero",
    teamsEn: "1 team",
    teamsEs: "1 equipo",
    badge: "bg-green-100 text-green-900 border-green-300",
    dot: "bg-green-500",
    bar: "border-l-green-500",
  },
  {
    level: 2,
    en: "Moderate",
    es: "Moderado",
    teamsEn: "1 team",
    teamsEs: "1 equipo",
    badge: "bg-yellow-100 text-yellow-900 border-yellow-300",
    dot: "bg-yellow-400",
    bar: "border-l-yellow-400",
  },
  {
    level: 3,
    en: "Busy",
    es: "Concurrido",
    teamsEn: "2 teams",
    teamsEs: "2 equipos",
    badge: "bg-orange-100 text-orange-900 border-orange-300",
    dot: "bg-orange-500",
    bar: "border-l-orange-500",
  },
  {
    level: 4,
    en: "Very busy",
    es: "Muy concurrido",
    teamsEn: "2–3 teams",
    teamsEs: "2–3 equipos",
    badge: "bg-red-100 text-red-900 border-red-300",
    dot: "bg-red-500",
    bar: "border-l-red-500",
  },
];

export function trafficDef(level: number): TrafficDef {
  return TRAFFIC.find((t) => t.level === level) ?? TRAFFIC[1];
}
