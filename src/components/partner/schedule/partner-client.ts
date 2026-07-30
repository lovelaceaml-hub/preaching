import type { AvailabilityDay, AvailabilityStatus, ConfirmationStatus, NewPairInput, PartnerAssignment, PartnerSnapshot, SaveResult, SelfAssignmentInput } from "./types";
import { partnerFetch } from "@/lib/partner/client-http";
import { compactTitledName } from "@/lib/partner/display-names";

type Row = Record<string, unknown>;
type DirectoryPayload = {
  clusters: Array<{
    name: string;
    locations: Array<{
      id: number;
      name: string;
      address: string;
      active: boolean;
    }>;
  }>;
};
let activeSnapshot: PartnerSnapshot | null = null;
let activeAgeGroupId = "";
let activePlanningWeekId = "";
let activePlanningRevision = 1;
let activeSnapshotIsPrivatePilot = false;
let directoryCache: { expiresAt: number; value: DirectoryPayload } | null = null;
let directoryRequest: Promise<DirectoryPayload> | null = null;

async function api<T>(path: string, init?: RequestInit): Promise<T> {
  return partnerFetch<T>(path, init, { fallbackMessage: "The schedule could not be updated." });
}

async function loadDirectory(): Promise<DirectoryPayload> {
  if (directoryCache && directoryCache.expiresAt > Date.now()) {
    return directoryCache.value;
  }
  if (!directoryRequest) {
    directoryRequest = api<DirectoryPayload>("/api/directory")
      .then((value) => {
        directoryCache = { value, expiresAt: Date.now() + 60_000 };
        return value;
      })
      .finally(() => {
        directoryRequest = null;
      });
  }
  return directoryRequest;
}

const pad = (value: number) => String(value).padStart(2, "0");
const iso = (date: Date) => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
const addDays = (value: string, count: number) => { const date = new Date(`${value}T12:00:00`); date.setDate(date.getDate() + count); return iso(date); };
export const planningWeekStart = (instant = new Date()) => {
  const losAngelesDate = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Los_Angeles",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(instant);
  const date = new Date(`${losAngelesDate}T12:00:00Z`);
  const day = date.getUTCDay();
  const offset = day === 0 ? 1 : day >= 5 ? 8 - day : 1 - day;
  date.setUTCDate(date.getUTCDate() + offset);
  return date.toISOString().slice(0, 10);
};
export const currentWeekStart = (instant = new Date()) => {
  const losAngelesDate = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Los_Angeles",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(instant);
  const date = new Date(`${losAngelesDate}T12:00:00Z`);
  const day = date.getUTCDay() || 7;
  date.setUTCDate(date.getUTCDate() - (day - 1));
  return date.toISOString().slice(0, 10);
};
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
  cachedSnapshot(): PartnerSnapshot | null {
    if (
      !activeSnapshot ||
      !activeSnapshotIsPrivatePilot ||
      typeof window === "undefined"
    ) {
      return null;
    }
    const currentMonday = currentWeekStart();
    const upcomingMonday = planningWeekStart();
    const requestedWeekStart = new URLSearchParams(window.location.search).get("weekStart");
    const expectedWeekStart = window.location.pathname === "/partner"
      ? currentMonday
      : requestedWeekStart === currentMonday || requestedWeekStart === upcomingMonday
        ? requestedWeekStart
        : upcomingMonday;
    const selectedAgeGroupId = window.sessionStorage.getItem("partner.ageGroupId");
    if (
      activeSnapshot.weekStart !== expectedWeekStart ||
      (selectedAgeGroupId && activeSnapshot.ageGroupId !== selectedAgeGroupId)
    ) {
      return null;
    }
    return structuredClone(activeSnapshot);
  },

  async loadSnapshot(): Promise<PartnerSnapshot> {
    const [me, organization] = await Promise.all([
      api<{ user: { id: string; displayName: string; compactDisplayName?: string; memberTitle?: import("@/lib/partner/titles").MemberTitle | null }; memberships: Array<{ role: string; ageGroupId: string | null; groupId: string | null; unitId: string | null }>; globalRoles: Array<{ role: string }>; scopes: { isAppAdmin: boolean; canScheduleAgeGroupIds: string[]; companionEnabled?: boolean; companionAgeGroupId?: string | null; privatePilotAutoAdmin?: boolean } }>("/api/partner/me"),
      api<{ ageGroups: Row[] }>("/api/partner/organization"),
    ]);
    const membership = me.memberships.find((item) => item.ageGroupId);
    const savedAgeGroupId = typeof window !== "undefined" ? window.sessionStorage.getItem("partner.ageGroupId") : null;
    const ageGroup = membership ? organization.ageGroups.find((item) => item.id === membership.ageGroupId) : organization.ageGroups.find((item) => item.id === savedAgeGroupId) ?? organization.ageGroups[0];
    if (!ageGroup) throw new Error("Create an age group and its first group in Organization before planning a week.");
    activeAgeGroupId = String(ageGroup.id);
    const companionEnabled =
      me.scopes.companionEnabled === true &&
      activeAgeGroupId === me.scopes.companionAgeGroupId;
    const currentMonday = currentWeekStart();
    const upcomingPlanningMonday = planningWeekStart();
    const requestedWeekStart =
      typeof window !== "undefined"
        ? new URLSearchParams(window.location.search).get("weekStart")
        : null;
    const monday =
      typeof window !== "undefined" && window.location.pathname === "/partner"
        ? currentMonday
        : requestedWeekStart === currentMonday || requestedWeekStart === upcomingPlanningMonday
          ? requestedWeekStart
          : upcomingPlanningMonday;
    const weekEnd = addDays(monday, companionEnabled ? 6 : 3);
    const todayLosAngeles = new Intl.DateTimeFormat("en-CA", {
      timeZone: "America/Los_Angeles",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(new Date());
    const leader = me.scopes.canScheduleAgeGroupIds.includes("*") ||
      me.scopes.canScheduleAgeGroupIds.includes(activeAgeGroupId);
    const [memberData, calendar, directory, availabilityTemplate, planning] = await Promise.all([
      api<{ members: Row[] }>(`/api/partner/members?ageGroupId=${encodeURIComponent(activeAgeGroupId)}`),
      api<{ assignments: Row[]; availability?: Row[]; notifications?: PartnerSnapshot["notifications"] }>(`/api/partner/calendar?ageGroupId=${encodeURIComponent(activeAgeGroupId)}&from=${monday}&to=${weekEnd}`),
      loadDirectory(),
      membership
        ? api<{ confirmed: boolean; requiresWeeklyConfirmation?: boolean; slots: Array<{ weekday: number; slot: string; status: AvailabilityStatus }> }>(`/api/partner/availability/confirm?weekStart=${encodeURIComponent(monday)}`)
        : Promise.resolve({ confirmed: false, requiresWeeklyConfirmation: false, slots: [] }),
      leader
        ? api<{ planningWeek: { id: string; revision: number } }>(
          "/api/partner/planning-weeks",
          {
            method: "POST",
            body: JSON.stringify({ ageGroupId: activeAgeGroupId, weekStart: monday }),
          },
        )
        : Promise.resolve(null),
    ]);
    if (planning) {
      activePlanningWeekId = planning.planningWeek.id;
      activePlanningRevision = planning.planningWeek.revision;
    }
    const availabilityRows = calendar.availability ?? [];
    const dates = Array.from(
      { length: companionEnabled ? 7 : 4 },
      (_, offset) => addDays(monday, offset),
    );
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
      const availableRangeByDay = Object.fromEntries(dates.map((date) => {
        const daily = rows.filter(
          (item) => item.date === date && item.status === "available",
        );
        return [
          date,
          daily.length
            ? `${formatTime(String(daily[0].slot))}–${formatTime(addHalfHour(String(daily.at(-1)?.slot ?? daily[0].slot)))}`
            : undefined,
        ];
      })) as Record<string, string | undefined>;
      const name = compactTitledName(
        member.title as import("@/lib/partner/titles").MemberTitle | null | undefined,
        String(member.displayName),
      );
      return { id: String(member.id), name, initials: initials(name), groupId: String(group.id), groupName: String(group.name), unitName: unit ? String(unit.name) : undefined, availability: status as "available" | "unavailable" | "unsure" | "unknown", availabilityByDay, availableRangeByDay, availableRange: available.length ? `${formatTime(String(available[0].slot))}–${formatTime(addHalfHour(String(available.at(-1)?.slot ?? available[0].slot)))}` : undefined };
    });
    const compactCurrentName = me.user.compactDisplayName
      ?? me.user.displayName.trim().split(/\s+/)[0]
      ?? me.user.displayName;
    const currentName = compactTitledName(me.user.memberTitle, compactCurrentName);
    const current = members.find((item) => item.id === me.user.id) ?? { id: me.user.id, name: currentName, initials: initials(currentName), groupId: membership?.groupId ?? "", groupName: ((ageGroup.groups as Row[])?.find((group) => group.id === membership?.groupId)?.name as string | undefined) ?? "App admin", availability: "unknown" as const };
    const assignments = calendar.assignments.map((assignment) => ({
      id: String(assignment.id), version: Number(assignment.version ?? 1), dayId: String(assignment.date), dateLabel: dayName(String(assignment.date), { weekday: "long", month: "long", day: "numeric" }), time: `${formatTime(String(assignment.startTime))}–${formatTime(String(assignment.endTime))}`, location: assignment.location ? String((assignment.location as Row).name) : "Location needed", locationId: assignment.location ? Number((assignment.location as Row).id) : undefined, locationDetail: assignment.location ? String((assignment.location as Row).address ?? "") : undefined, status: assignment.status as "draft" | "published" | "changed" | "cancelled", origin: assignment.origin === "member" ? "member" as const : "leader" as const, leaderReviewStatus: (assignment.leaderReviewStatus === "pending" || assignment.leaderReviewStatus === "changes_requested" || assignment.leaderReviewStatus === "cancelled" ? assignment.leaderReviewStatus : "confirmed") as PartnerAssignment["leaderReviewStatus"], createdByUserId: String(assignment.createdByUserId ?? ""),
      members: ((assignment.members as Row[]) ?? []).map((member) => {
        const group = member.group as Row;
        const unit = member.unit as Row | null;
        const detailedStatus = String(assignment.date) === todayLosAngeles
          ? member.dayOfConfirmationStatus
          : member.publicationConfirmationStatus;
        const confirmationStatus = detailedStatus ?? member.confirmationStatus;
        const confirmation = confirmationStatus === "plans_changed"
          ? "changed" as const
          : confirmationStatus === "confirmed"
            ? "confirmed" as const
            : confirmationStatus === "awaiting"
              ? "awaiting" as const
              : undefined;
        const name = compactTitledName(
          member.title as import("@/lib/partner/titles").MemberTitle | null | undefined,
          String(member.displayName),
        );
        return { id: String(member.id), name, initials: initials(name), groupId: String(group.id), groupName: String(group.name), unitName: unit ? String(unit.name) : undefined, availability: "available" as const, confirmation, confirmationVersion: Number(member.confirmationVersion ?? 0) };
      }),
      conflict: assignment.status === "changed" ? "A member reported a change. This pair needs attention." : undefined,
    }));
    const allLocations = directory.clusters.flatMap((cluster) => cluster.locations.filter((location) => location.active).map((location) => ({ id: location.id, name: location.name, detail: location.address, label: `${location.name} · ${location.address}` })));
    const snapshot: PartnerSnapshot = {
      currentUser: { ...current, role: (me.globalRoles.find((role) => role.role === "overseer" || role.role === "assistant_overseer")?.role ?? membership?.role ?? (me.scopes.isAppAdmin ? "app_admin" : "member")) as PartnerSnapshot["currentUser"]["role"] },
      ageGroupName: String(ageGroup.name), ageGroupId: String(ageGroup.id), availableAgeGroups: organization.ageGroups.map((item) => ({ id: String(item.id), name: String(item.name) })), weekLabel: `${dayName(monday, { month: "long", day: "numeric" })}–${dayName(weekEnd, { month: "short", day: "numeric" })}`, weekStart: monday, planningRevision: leader ? activePlanningRevision : undefined,
      groups: ((ageGroup.groups as Row[]) ?? []).map((group) => ({ id: String(group.id), name: String(group.name) })),
      days: dates.map((date) => {
        const scheduledMemberIds = new Set(
          assignments
            .filter((assignment) => assignment.dayId === date && assignment.status !== "cancelled")
            .flatMap((assignment) => assignment.members.map((member) => member.id)),
        );
        return {
          id: date,
          shortLabel: dayName(date, { weekday: "short" }),
          dateLabel: dayName(date, { month: "short", day: "numeric" }),
          fullDateLabel: dayName(date, { weekday: "long", month: "long", day: "numeric" }),
          missingAvailability: members.filter((member) => member.availabilityByDay?.[date] === "unknown").length,
          needsPartner: members.filter(
            (member) => member.availabilityByDay?.[date] === "available" && !scheduledMemberIds.has(member.id),
          ).length,
          needsLocation: assignments.filter((item) => item.dayId === date && item.location === "Location needed").length,
          conflicts: assignments.filter((item) => item.dayId === date && item.status === "changed").length,
        };
      }),
      members, assignments,
      availability: dates.map((date, index) => {
        const weekRows = availabilityRows.filter((item) => item.memberId === me.user.id && item.date === date);
        const templateRows = availabilityTemplate.slots.filter((item) => item.weekday === index + 1);
        const rows = weekRows.length ? weekRows : templateRows;
        const available = rows.filter((item) => item.status === "available");
        const status = available.length
          ? "available"
          : rows.some((item) => item.status === "unsure")
            ? "unsure"
            : "unavailable";
        const slots = Object.fromEntries(rows.map((row) => [
          String(row.slot).slice(0, 5),
          row.status === "unsure" ? "unsure" : row.status === "unavailable" ? "unavailable" : "available",
        ])) as AvailabilityDay["slots"];
        const positive = rows.filter((item) => item.status === "available" || item.status === "unsure");
        return {
          id: date,
          dayLabel: dayName(date, { weekday: "long" }),
          dateLabel: dayName(date, { month: "short", day: "numeric" }),
          status: status as AvailabilityDay["status"],
          start: positive.length ? String(positive[0].slot).slice(0, 5) : "16:00",
          end: positive.length
            ? addHalfHour(String(positive.at(-1)?.slot ?? positive[0].slot).slice(0, 5))
            : "20:00",
          slots,
        };
      }),
      availabilityConfirmed: availabilityTemplate.confirmed,
      availabilityRequiresWeeklyConfirmation:
        availabilityTemplate.requiresWeeklyConfirmation === true,
      notifications: calendar.notifications ?? [],
      locations: allLocations,
      lastUpdatedLabel: "Updated just now",
      companionEnabled,
    };
    activeSnapshot = snapshot;
    activeSnapshotIsPrivatePilot =
      me.scopes.privatePilotAutoAdmin === true;
    return structuredClone(snapshot);
  },
  async saveAvailability(
    days: AvailabilityDay[],
    saveAsTemplate = true,
    memberId?: string,
    recordedReason?: string,
    requiresWeeklyConfirmation = false,
  ): Promise<SaveResult> {
    const slots: Array<{ weekday: number; slot: string; status: "available" | "unavailable" | "unsure" }> = [];
    for (const [index, day] of days.entries()) {
      for (const [slot, status] of Object.entries(day.slots ?? {})) {
        slots.push({ weekday: index + 1, slot, status });
      }
    }
    await api("/api/partner/availability/confirm", {
      method: "POST",
      body: JSON.stringify({
        weekStart: days[0]?.id,
        slots,
        saveAsTemplate,
        requiresWeeklyConfirmation,
        ...(memberId ? {
          memberId,
          recordedMethod: "in_person",
          recordedReason,
        } : {}),
      }),
    });
    return { ok: true, message: memberId ? "The member’s availability is recorded with your reason in the audit history." : saveAsTemplate ? "This week is confirmed, and these times are now your weekly default." : "Your availability is confirmed for this week." };
  },
  async confirmAssignment(assignment: PartnerAssignment, memberId: string, status: ConfirmationStatus, stage: "publication" | "day_of"): Promise<SaveResult> {
    const member = assignment.members.find((candidate) => candidate.id === memberId);
    if (!member) throw new Error("This assignment is no longer available to confirm.");
    await api(`/api/partner/assignments/${encodeURIComponent(assignment.id)}/confirmation`, { method: "POST", body: JSON.stringify({ status: status === "changed" ? "plans_changed" : status, stage, assignmentVersion: assignment.version, confirmationVersion: member.confirmationVersion }) });
    return { ok: true, message: status === "confirmed" ? (stage === "day_of" ? "Day-of confirmation saved. Your partner can see that you’re going." : "Publication confirmation saved. You’ll confirm once more on the preaching day.") : "Your leaders can now see that plans changed." };
  },
  async saveDraftPair(input: NewPairInput): Promise<SaveResult> {
    if (!activePlanningWeekId) throw new Error("Only a group leader or app admin can create pairs.");
    const [startLabel, endLabel] = input.time.split("–");
    const result = await api<{ planningWeekRevision: number }>("/api/partner/assignments", { method: "POST", body: JSON.stringify({ planningWeekId: activePlanningWeekId, date: input.dayId, startTime: to24Hour(startLabel), endTime: to24Hour(endLabel), locationId: input.locationId, memberIds: [input.firstMemberId, input.partnerId] }) });
    activePlanningRevision = result.planningWeekRevision;
    return { ok: true, message: "Draft pair saved. It will stay private until the week is published." };
  },
  async createSelfAssignment(input: SelfAssignmentInput): Promise<SaveResult> {
    const [startLabel, endLabel] = input.time.split("–");
    await api("/api/partner/self-assignments", {
      method: "POST",
      body: JSON.stringify({
        ageGroupId: input.ageGroupId,
        date: input.date,
        startTime: to24Hour(startLabel),
        endTime: to24Hour(endLabel),
        locationId: input.locationId,
        partnerId: input.partnerId || undefined,
        partnerUsername: input.partnerUsername || undefined,
      }),
    });
    return {
      ok: true,
      message: input.partnerId || input.partnerUsername
        ? "Your preaching time is active. Your partner and leaders were notified."
        : "Your preaching time is active and marked Partner needed. Your leaders were notified.",
    };
  },
  async reviewSelfAssignment(
    assignment: PartnerAssignment,
    status: "confirmed" | "changes_requested",
  ): Promise<SaveResult> {
    await api(`/api/partner/assignments/${encodeURIComponent(assignment.id)}/review`, {
      method: "POST",
      body: JSON.stringify({ version: assignment.version, status }),
    });
    return {
      ok: true,
      message: status === "confirmed"
        ? "The member-created schedule is confirmed."
        : "The member was notified that this schedule needs a change.",
    };
  },
  async markNotificationsRead(ids: string[]): Promise<void> {
    await api("/api/partner/notifications", {
      method: "PATCH",
      body: JSON.stringify({ ids }),
    });
  },
  async cancelAssignment(assignment: PartnerAssignment): Promise<SaveResult> {
    await api(`/api/partner/assignments/${encodeURIComponent(assignment.id)}`, {
      method: "DELETE",
      body: JSON.stringify({ version: assignment.version }),
    });
    return {
      ok: true,
      message: "The preaching schedule was cancelled. Always-sync calendars will remove it.",
    };
  },
  async generateSuggestions(mode: "recommended" | "casting_lots" = "recommended") {
    if (!activePlanningWeekId) throw new Error("Open the planning week before generating suggestions.");
    return api<{
      run: { id: string; version: number; planningWeekRevision: number };
      suggestions: Array<{
        id: string;
        rank: number;
        status: "proposed" | "approved" | "rejected" | "locked" | "applied";
        lockVersion?: number;
        date: string;
        startTime: string;
        endTime: string;
        locationId: string;
        memberIds: string[];
        kind: "pair" | "triple";
        relationship: "own_group" | "cross_group";
        explanation: { summary: string; reasons: string[]; warnings: string[] };
      }>;
      gaps: Row[];
      conflicts: Row[];
      mode?: "recommended" | "casting_lots";
    }>("/api/partner/suggestions/generate", {
      method: "POST",
      body: JSON.stringify({ planningWeekId: activePlanningWeekId, mode }),
    });
  },
  async reviewSuggestion(
    suggestionId: string,
    action: "approve" | "reject" | "lock" | "unlock" | "apply",
    expected: { runVersion: number; lockVersion: number; planningWeekRevision: number },
    reason?: string,
  ) {
    const result = await api<{
      status: string;
      lockVersion: number;
      planningWeekRevision: number;
      appliedAssignmentId: string | null;
    }>(`/api/partner/suggestions/${encodeURIComponent(suggestionId)}/actions`, {
      method: "POST",
      body: JSON.stringify({
        action,
        expectedRunVersion: expected.runVersion,
        expectedLockVersion: expected.lockVersion,
        expectedPlanningWeekRevision: expected.planningWeekRevision,
        reason,
      }),
    });
    activePlanningRevision = result.planningWeekRevision;
    return result;
  },
  async publishWeek(weekStartValue: string): Promise<SaveResult> {
    if (!activePlanningWeekId || !activeSnapshot) throw new Error("Open the planning week before publishing.");
    if (weekStartValue !== activeSnapshot.weekStart) throw new Error("The planning week changed. Refresh before publishing.");
    await api(`/api/partner/planning-weeks/${encodeURIComponent(activePlanningWeekId)}/publish`, { method: "POST", body: JSON.stringify({ revision: activePlanningRevision }) });
    return { ok: true, message: "Next week is published. Members can now see their assignments." };
  },
  async changeAssignmentLocation(
    assignmentId: string,
    input: { version: number; locationId: number; reason: string; capacityOverrideReason?: string },
  ) {
    return partnerFetch<{ id: string; version: number; locationId: number }>(
      `/api/partner/assignments/${encodeURIComponent(assignmentId)}/location`,
      {
        method: "PUT",
        body: JSON.stringify(input),
      },
      { fallbackMessage: "The location could not be changed." },
    );
  },
};
