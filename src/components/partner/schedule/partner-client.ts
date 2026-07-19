import type { AvailabilityDay, AvailabilityStatus, ConfirmationStatus, NewPairInput, PartnerSnapshot, SaveResult } from "./types";

type Row = Record<string, unknown>;
let activeSnapshot: PartnerSnapshot | null = null;
let activeAgeGroupId = "";
let activePlanningWeekId = "";
let activePlanningRevision = 1;

async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, { cache: "no-store", ...init, headers: init?.body ? { "Content-Type": "application/json", ...init.headers } : init?.headers });
  const data = await response.json().catch(() => null);
  if (!response.ok) throw new Error(data?.error?.message ?? "The schedule could not be updated.");
  return data as T;
}

const pad = (value: number) => String(value).padStart(2, "0");
const iso = (date: Date) => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
const addDays = (value: string, count: number) => { const date = new Date(`${value}T12:00:00`); date.setDate(date.getDate() + count); return iso(date); };
const weekStart = () => { const date = new Date(); const day = date.getDay(); date.setDate(date.getDate() + (day === 0 ? 1 : day === 6 ? 2 : 1 - day)); return iso(date); };
const initials = (name: string) => name.split(/\s+/).slice(0, 2).map((part) => part[0]).join("").toUpperCase();
const dayName = (date: string, options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("en", { timeZone: "UTC", ...options }).format(new Date(`${date}T12:00:00Z`));
const formatTime = (value: string) => new Intl.DateTimeFormat("en", { hour: "numeric", minute: "2-digit", timeZone: "UTC" }).format(new Date(`2000-01-01T${value}:00Z`));
const to24Hour = (value: string) => {
  const match = value.trim().match(/^(\d{1,2}):(\d{2})\s*(AM|PM)$/i);
  if (!match) return value;
  let hour = Number(match[1]) % 12;
  if (match[3].toUpperCase() === "PM") hour += 12;
  return `${pad(hour)}:${match[2]}`;
};
const addHalfHour = (value: string) => {
  const [hour, minute] = value.split(":").map(Number);
  const total = hour * 60 + minute + 30;
  return `${pad(Math.floor(total / 60))}:${pad(total % 60)}`;
};

export const partnerSchedulingClient = {
  async loadSnapshot(): Promise<PartnerSnapshot> {
    const me = await api<{ user: { id: string; displayName: string }; memberships: Array<{ role: string; ageGroupId: string | null; groupId: string | null; unitId: string | null }>; scopes: { isAppAdmin: boolean } }>("/api/partner/me");
    const organization = await api<{ ageGroups: Row[] }>("/api/partner/organization");
    const membership = me.memberships.find((item) => item.ageGroupId);
    const savedAgeGroupId = typeof window !== "undefined" ? window.sessionStorage.getItem("partner.ageGroupId") : null;
    const ageGroup = membership ? organization.ageGroups.find((item) => item.id === membership.ageGroupId) : organization.ageGroups.find((item) => item.id === savedAgeGroupId) ?? organization.ageGroups[0];
    if (!ageGroup) throw new Error("Create an age group and its first group in Organization before planning a week.");
    activeAgeGroupId = String(ageGroup.id);
    const monday = weekStart();
    const thursday = addDays(monday, 3);
    const [memberData, calendar, directory] = await Promise.all([
      api<{ members: Row[] }>(`/api/partner/members?ageGroupId=${encodeURIComponent(activeAgeGroupId)}`),
      api<{ assignments: Row[]; availability?: Row[] }>(`/api/partner/calendar?ageGroupId=${encodeURIComponent(activeAgeGroupId)}&from=${monday}&to=${thursday}`),
      api<{ clusters: Array<{ name: string; locations: Array<{ id: number; name: string; address: string; active: boolean }> }> }>("/api/directory"),
    ]);
    const leader = me.scopes.isAppAdmin || membership?.role === "group_leader";
    if (leader) {
      const planning = await api<{ planningWeek: { id: string; revision: number } }>("/api/partner/planning-weeks", { method: "POST", body: JSON.stringify({ ageGroupId: activeAgeGroupId, weekStart: monday }) });
      activePlanningWeekId = planning.planningWeek.id;
      activePlanningRevision = planning.planningWeek.revision;
    }
    const availabilityRows = calendar.availability ?? [];
    const dates = [0, 1, 2, 3].map((offset) => addDays(monday, offset));
    const members = memberData.members.map((member) => {
      const group = member.group as Row;
      const unit = member.unit as Row | null;
      const rows = availabilityRows.filter((item) => item.memberId === member.id);
      const available = rows.filter((item) => item.status === "available");
      const status = available.length ? "available" : rows.some((item) => item.status === "unavailable") ? "unavailable" : rows.some((item) => item.status === "unsure") ? "unsure" : "unknown";
      const availabilityByDay = Object.fromEntries(dates.map((date) => {
        const daily = rows.filter((item) => item.date === date);
        const dailyStatus: AvailabilityStatus = daily.some((item) => item.status === "available") ? "available" : daily.some((item) => item.status === "unavailable") ? "unavailable" : daily.some((item) => item.status === "unsure") ? "unsure" : "unknown";
        return [date, dailyStatus];
      })) as Record<string, AvailabilityStatus>;
      return { id: String(member.id), name: String(member.displayName), initials: initials(String(member.displayName)), groupId: String(group.id), groupName: String(group.name), unitName: unit ? String(unit.name) : undefined, availability: status as "available" | "unavailable" | "unsure" | "unknown", availabilityByDay, availableRange: available.length ? `${formatTime(String(available[0].slot))}–${formatTime(addHalfHour(String(available.at(-1)?.slot ?? available[0].slot)))}` : undefined };
    });
    const current = members.find((item) => item.id === me.user.id) ?? { id: me.user.id, name: me.user.displayName, initials: initials(me.user.displayName), groupId: membership?.groupId ?? "", groupName: ((ageGroup.groups as Row[])?.find((group) => group.id === membership?.groupId)?.name as string | undefined) ?? "App admin", availability: "unknown" as const };
    const assignments = calendar.assignments.map((assignment) => ({
      id: String(assignment.id), dayId: String(assignment.date), dateLabel: dayName(String(assignment.date), { weekday: "long", month: "long", day: "numeric" }), time: `${formatTime(String(assignment.startTime))}–${formatTime(String(assignment.endTime))}`, location: assignment.location ? String((assignment.location as Row).name) : "Location needed", locationDetail: assignment.location ? String((assignment.location as Row).address ?? "") : undefined, status: assignment.status as "draft" | "published" | "changed" | "cancelled",
      members: ((assignment.members as Row[]) ?? []).map((member) => { const group = member.group as Row; const unit = member.unit as Row | null; return { id: String(member.id), name: String(member.displayName), initials: initials(String(member.displayName)), groupId: String(group.id), groupName: String(group.name), unitName: unit ? String(unit.name) : undefined, availability: "available" as const, confirmation: member.confirmationStatus === "plans_changed" ? "changed" as const : member.confirmationStatus === "confirmed" ? "confirmed" as const : "awaiting" as const }; }),
      conflict: assignment.status === "changed" ? "A member reported a change. This pair needs attention." : undefined,
    }));
    const allLocations = directory.clusters.flatMap((cluster) => cluster.locations.filter((location) => location.active).map((location) => ({ id: location.id, name: location.name, detail: location.address, label: `${location.name} · ${location.address}` })));
    const preferredNames = ["Target (Boca Park)", "Smith's (Rampart)", "Albertsons (Charleston & Hualapai)", "Vons (Desert Inn)"];
    const preferredLocations = preferredNames.flatMap((name) => allLocations.filter((location) => location.name === name));
    const snapshot: PartnerSnapshot = {
      currentUser: { ...current, role: (membership?.role ?? (me.scopes.isAppAdmin ? "app_admin" : "member")) as PartnerSnapshot["currentUser"]["role"] },
      ageGroupName: String(ageGroup.name), ageGroupId: String(ageGroup.id), availableAgeGroups: organization.ageGroups.map((item) => ({ id: String(item.id), name: String(item.name) })), weekLabel: `${dayName(monday, { month: "long", day: "numeric" })}–${dayName(thursday, { day: "numeric" })}`, weekStart: monday,
      groups: ((ageGroup.groups as Row[]) ?? []).map((group) => ({ id: String(group.id), name: String(group.name) })),
      days: dates.map((date) => ({ id: date, shortLabel: dayName(date, { weekday: "short" }), dateLabel: dayName(date, { month: "short", day: "numeric" }), fullDateLabel: dayName(date, { weekday: "long", month: "long", day: "numeric" }), missingAvailability: members.filter((member) => member.availabilityByDay?.[date] === "unknown").length, needsPartner: 0, needsLocation: assignments.filter((item) => item.dayId === date && item.location === "Location needed").length, conflicts: assignments.filter((item) => item.dayId === date && item.status === "changed").length })),
      members, assignments,
      availability: dates.map((date) => { const rows = availabilityRows.filter((item) => item.memberId === me.user.id && item.date === date); const available = rows.filter((item) => item.status === "available"); const status = available.length ? "available" : rows[0]?.status ?? "unknown"; return { id: date, dayLabel: dayName(date, { weekday: "long" }), dateLabel: dayName(date, { month: "short", day: "numeric" }), status: status as AvailabilityDay["status"], start: available.length ? formatTime(String(available[0].slot)) : "4:00 PM", end: available.length ? formatTime(addHalfHour(String(available.at(-1)?.slot ?? available[0].slot))) : "8:00 PM" }; }),
      locations: preferredLocations.length >= 4 ? preferredLocations : allLocations.slice(0, 12),
      lastUpdatedLabel: "Updated just now",
    };
    activeSnapshot = snapshot;
    return structuredClone(snapshot);
  },
  async saveAvailability(days: AvailabilityDay[]): Promise<SaveResult> {
    for (const day of days) {
      const start = to24Hour(day.start); const end = to24Hour(day.end);
      for (let hour = 16; hour < 20; hour += 0.5) {
        const slot = `${pad(Math.floor(hour))}:${hour % 1 ? "30" : "00"}`;
        const inside = slot >= start && slot < end;
        await api("/api/partner/availability", { method: "PUT", body: JSON.stringify({ date: day.id, slot, status: day.status === "available" && !inside ? "unavailable" : day.status }) });
      }
    }
    return { ok: true, message: "Your availability is saved for next week." };
  },
  async confirmAssignment(assignmentId: string, status: ConfirmationStatus): Promise<SaveResult> {
    await api(`/api/partner/assignments/${encodeURIComponent(assignmentId)}/confirmation`, { method: "POST", body: JSON.stringify({ status: status === "changed" ? "plans_changed" : status }) });
    return { ok: true, message: status === "confirmed" ? "Your partner can now see that you are still going." : "Your leaders can now see that plans changed." };
  },
  async saveDraftPair(input: NewPairInput): Promise<SaveResult> {
    if (!activePlanningWeekId) throw new Error("Only a group leader or app admin can create pairs.");
    const [startLabel, endLabel] = input.time.split("–");
    const meridiem = endLabel.match(/(AM|PM)/i)?.[1] ?? "PM";
    const result = await api<{ planningWeekRevision: number }>("/api/partner/assignments", { method: "POST", body: JSON.stringify({ planningWeekId: activePlanningWeekId, date: input.dayId, startTime: to24Hour(`${startLabel.trim()} ${meridiem}`), endTime: to24Hour(endLabel), locationId: input.locationId, memberIds: [input.firstMemberId, input.partnerId] }) });
    activePlanningRevision = result.planningWeekRevision;
    return { ok: true, message: "Draft pair saved. It will stay private until the week is published." };
  },
  async publishWeek(weekStartValue: string): Promise<SaveResult> {
    if (!activePlanningWeekId || !activeSnapshot) throw new Error("Open the planning week before publishing.");
    if (weekStartValue !== activeSnapshot.weekStart) throw new Error("The planning week changed. Refresh before publishing.");
    await api(`/api/partner/planning-weeks/${encodeURIComponent(activePlanningWeekId)}/publish`, { method: "POST", body: JSON.stringify({ revision: activePlanningRevision }) });
    return { ok: true, message: "Next week is published. Members can now see their assignments." };
  },
};
