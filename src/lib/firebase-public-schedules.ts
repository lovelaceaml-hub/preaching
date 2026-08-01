import "server-only";

const WORSHIP_PUBLIC_SCHEDULE_URL = "https://us-central1-lv-zion-duties.cloudfunctions.net/publicSchedule";
const ROOMS_PUBLIC_SCHEDULE_URL = "https://us-west1-lvz-rooms.cloudfunctions.net/publicLobbySchedule";

export type PublicWorshipService = {
  date: string;
  time: string;
  worship: string;
  service: string;
  assignments: Record<string, string>;
};

export type PublicRoomBooking = {
  date: string;
  start: string;
  end: string;
  room: "room-1" | "room-2" | "room-3" | "room-4";
  name: string;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readText(value: unknown, maximum: number): string {
  return typeof value === "string" ? value.trim().slice(0, maximum) : "";
}

function isDate(value: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(value);
}

function isTime(value: string): boolean {
  return /^([01]\d|2[0-3]):[0-5]\d$/.test(value);
}

async function readPublicSchedule(url: string): Promise<unknown | null> {
  try {
    const response = await fetch(url, {
      cache: "no-store",
      headers: { Accept: "application/json" },
    });
    if (!response.ok) return null;
    return await response.json();
  } catch {
    return null;
  }
}

function readWorshipService(value: unknown): PublicWorshipService | null {
  if (!isRecord(value)) return null;
  const date = readText(value.date, 10);
  const time = readText(value.time, 5);
  if (!isDate(date) || !isTime(time)) return null;

  const assignments = isRecord(value.assignments)
    ? Object.fromEntries(
      Object.entries(value.assignments)
        .slice(0, 40)
        .map(([duty, member]) => [readText(duty, 80), readText(member, 120)])
        .filter(([duty, member]) => Boolean(duty && member)),
    )
    : {};

  return {
    date,
    time,
    worship: readText(value.worship, 100),
    service: readText(value.service, 100),
    assignments,
  };
}

function readRoomBooking(value: unknown): PublicRoomBooking | null {
  if (!isRecord(value)) return null;
  const date = readText(value.date, 10);
  const start = readText(value.start, 5);
  const end = readText(value.end, 5);
  const room = readText(value.room, 6);
  if (!isDate(date) || !isTime(start) || !isTime(end) || start >= end) return null;
  if (!(["room-1", "room-2", "room-3", "room-4"] as const).includes(room as PublicRoomBooking["room"])) return null;

  return {
    date,
    start,
    end,
    room: room as PublicRoomBooking["room"],
    name: readText(value.name, 60) || "Reserved",
  };
}

export async function getPublicWorshipSchedule(): Promise<PublicWorshipService[] | null> {
  const body = await readPublicSchedule(WORSHIP_PUBLIC_SCHEDULE_URL);
  if (!isRecord(body) || !Array.isArray(body.services)) return null;
  return body.services
    .map(readWorshipService)
    .filter((service): service is PublicWorshipService => service !== null)
    .sort((first, second) => `${first.date}${first.time}`.localeCompare(`${second.date}${second.time}`));
}

export async function getPublicRoomsSchedule(): Promise<PublicRoomBooking[] | null> {
  const body = await readPublicSchedule(ROOMS_PUBLIC_SCHEDULE_URL);
  if (!isRecord(body) || !Array.isArray(body.bookings)) return null;
  return body.bookings
    .map(readRoomBooking)
    .filter((booking): booking is PublicRoomBooking => booking !== null)
    .sort((first, second) => `${first.date}${first.start}${first.room}`.localeCompare(`${second.date}${second.start}${second.room}`));
}
