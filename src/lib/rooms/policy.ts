import {
  ROOM_PURPOSES,
  ROOM_RESOURCE_TYPES,
  type RoomPurpose,
  type RoomResourceType,
} from "./types";

const MINUTES_PER_DAY = 24 * 60;

export function parseRoomMinutes(value: unknown): number {
  if (typeof value !== "string" || !/^\d{2}:\d{2}$/.test(value)) return Number.NaN;
  const [hours, minutes] = value.split(":").map(Number);
  if (hours > 23 || minutes > 59) return Number.NaN;
  return hours * 60 + minutes;
}

export function roomTime(minutes: number): string {
  return `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
}

export function roomIsoWeekday(date: string): number {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return Number.NaN;
  const value = new Date(`${date}T12:00:00Z`);
  if (Number.isNaN(value.getTime()) || value.toISOString().slice(0, 10) !== date) {
    return Number.NaN;
  }
  const day = value.getUTCDay();
  return day === 0 ? 7 : day;
}

export function lasVegasDate(now = new Date()): string {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/Los_Angeles",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now);
  const get = (type: string) => parts.find((part) => part.type === type)?.value ?? "";
  return `${get("year")}-${get("month")}-${get("day")}`;
}

function addDays(date: string, days: number): string {
  const value = new Date(`${date}T12:00:00Z`);
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10);
}

export function upcomingRoomDates(now = new Date()): string[] {
  const today = lasVegasDate(now);
  const dates: string[] = [];
  for (let offset = 0; offset <= 6; offset += 1) {
    const candidate = addDays(today, offset);
    if ([2, 6].includes(roomIsoWeekday(candidate))) dates.push(candidate);
  }
  return dates.sort();
}

function overlaps(start: number, end: number, otherStart: number, otherEnd: number): boolean {
  return start < otherEnd && otherStart < end;
}

export function roomBookingError(
  date: string,
  startValue: string,
  endValue: string,
  now = new Date(),
  requireUpcoming = true,
): string | null {
  const start = parseRoomMinutes(startValue);
  const end = parseRoomMinutes(endValue);
  if (!Number.isFinite(start) || !Number.isFinite(end)) return "Times must use HH:MM format.";
  if (start % 30 !== 0 || end % 30 !== 0) return "Times must use 30-minute boundaries.";
  if (start < 10 * 60 || end > 23 * 60 || start >= end || end > MINUTES_PER_DAY) {
    return "Bookings must be between 10:00 and 23:00.";
  }
  const weekday = roomIsoWeekday(date);
  if (weekday !== 2 && weekday !== 6) return "Bookings are available only on Tuesday or Saturday.";
  if (requireUpcoming && !upcomingRoomDates(now).includes(date)) {
    return "Choose the upcoming Tuesday or Saturday.";
  }
  const serviceBlocks = weekday === 2
    ? [[20 * 60, 21 * 60]]
    : [[15 * 60, 16 * 60], [20 * 60, 21 * 60]];
  if (serviceBlocks.some(([blockStart, blockEnd]) => overlaps(start, end, blockStart, blockEnd))) {
    return "This time overlaps a service.";
  }
  return null;
}

export function roomEarlyEndError(
  date: string,
  start: string,
  currentEnd: string,
  requestedEnd: string,
  now = new Date(),
): string | null {
  const next = parseRoomMinutes(requestedEnd);
  const current = parseRoomMinutes(currentEnd);
  const starts = parseRoomMinutes(start);
  if (!Number.isFinite(next)) return "Times must use HH:MM format.";
  if (next % 30 !== 0) return "Times must use 30-minute boundaries.";
  if (next >= current) return "Choose an earlier ending than the current one.";
  if (next <= starts) return "A reservation must keep at least 30 minutes. Cancel it instead.";
  return roomBookingError(date, start, requestedEnd, now, true);
}

export function longestShorterEnding(
  type: RoomResourceType,
  startValue: string,
  attemptedEndValue: string,
  units: readonly string[],
  allocations: readonly {
    resourceType: RoomResourceType;
    resourceUnitId: string;
    start: string;
    end: string;
  }[],
): string | null {
  const start = parseRoomMinutes(startValue);
  const attemptedEnd = parseRoomMinutes(attemptedEndValue);
  let suggestion: string | null = null;
  for (let end = start + 30; end < attemptedEnd; end += 30) {
    const free = units.some((unit) => !allocations.some((allocation) => (
      allocation.resourceType === type &&
      allocation.resourceUnitId === unit &&
      overlaps(start, end, parseRoomMinutes(allocation.start), parseRoomMinutes(allocation.end))
    )));
    if (!free) break;
    suggestion = roomTime(end);
  }
  return suggestion;
}

export function roomResourceType(value: unknown): RoomResourceType | null {
  return ROOM_RESOURCE_TYPES.includes(value as RoomResourceType)
    ? value as RoomResourceType
    : null;
}

export function roomPurpose(value: unknown): RoomPurpose | null {
  return ROOM_PURPOSES.includes(value as RoomPurpose) ? value as RoomPurpose : null;
}

export function publicRoomName(value: unknown): string {
  const parts = String(value ?? "")
    .normalize("NFKC")
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .filter((part) => !/^(brother|sister|elder|missionary|deacon|deaconess|pastor)$/i.test(part));
  if (parts.length > 2 && /^[A-Za-z]$/.test(parts[0])) {
    return `${parts[0]} ${parts.slice(1, -1).join(" ")} ${parts.at(-1)?.charAt(0).toUpperCase()}.`;
  }
  if (parts.length > 1 && /^[BSEMDP]\.$/i.test(parts[0])) parts.shift();
  if (parts.length === 0) return "Reserved";
  if (parts.length === 1) return parts[0];
  return `${parts[0]} ${parts.at(-1)?.charAt(0).toUpperCase()}.`;
}

export function publicPurpose(value: RoomPurpose): string {
  return ({
    contact: "Contact study",
    "new-member": "New member",
    group: "Group study",
    "study-member": "Member study",
    meeting: "Meeting",
    other: "Other",
    blocked: "Reserved",
  } satisfies Record<RoomPurpose, string>)[value];
}
