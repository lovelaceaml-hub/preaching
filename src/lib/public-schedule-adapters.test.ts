import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import type { PublicRoomBooking } from "@/lib/firebase-public-schedules";
import { publicRoomsTvSnapshot, roomsScheduleSnapshot } from "@/lib/public-schedule-adapters";

/**
 * The Firebase lobby projection hands over every booking it knows about, on
 * every day, in one array. Both public Rooms surfaces read from it, and both
 * have to answer the question "what is happening on THIS day" — the phone board
 * and the lobby display disagreeing about who has Room 1 is the exact failure
 * the dual-live period is supposed to avoid.
 */
function booking(date: string, room: PublicRoomBooking["room"], start: string, end: string, name: string): PublicRoomBooking {
  return { date, room, start, end, name };
}

const FEED: PublicRoomBooking[] = [
  booking("2026-08-08", "room-1", "10:30", "12:30", "Danielle F."),
  booking("2026-08-08", "room-1", "18:30", "19:00", "Danielle F."),
  booking("2026-08-11", "room-3", "19:00", "20:00", "Samuel K."),
];

describe("publicRoomsTvSnapshot", () => {
  // The FEED dates above are only inside the lobby board's eligible window
  // (today plus the coming Tuesdays/Saturdays) relative to "now" — pin the
  // clock so this doesn't fail once the calendar moves past those dates.
  beforeAll(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-08-08T19:00:00.000Z"));
  });

  afterAll(() => {
    vi.useRealTimers();
  });

  it("returns only the requested day's reservations", () => {
    const saturday = publicRoomsTvSnapshot(FEED, "2026-08-08");
    expect(saturday.date).toBe("2026-08-08");
    expect(saturday.reservations).toHaveLength(2);
    expect(saturday.reservations.every((item) => item.unitId === "room-1")).toBe(true);
  });

  it("shows an empty board for a day with nothing booked, rather than another day's rows", () => {
    // This is the bug it exists to prevent: Saturday's reservations appearing on
    // Friday's board, telling the congregation a free room is taken.
    const tuesday = publicRoomsTvSnapshot(FEED, "2026-08-11");
    expect(tuesday.reservations.map((item) => item.name)).toEqual(["Samuel K."]);
    expect(tuesday.reservations.some((item) => item.name === "Danielle F.")).toBe(false);
  });

  it("orders a day's reservations by start time", () => {
    const saturday = publicRoomsTvSnapshot(FEED, "2026-08-08");
    expect(saturday.reservations.map((item) => item.start)).toEqual(["10:30", "18:30"]);
  });

  it("ignores a date outside the eligible days and falls back to the first one", () => {
    const snapshot = publicRoomsTvSnapshot(FEED, "1999-01-01");
    expect(snapshot.date).not.toBe("1999-01-01");
    expect(snapshot.date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it("leaves the purpose blank rather than inventing one", () => {
    // The lobby feed has never carried a purpose. RoomsTv omits the separator
    // when this is empty; filling it with a guess would put words in a member's
    // mouth on a screen the whole congregation walks past.
    const saturday = publicRoomsTvSnapshot(FEED, "2026-08-08");
    expect(saturday.reservations.every((item) => item.purpose === "")).toBe(true);
  });
});

describe("roomsScheduleSnapshot", () => {
  it("carries the booking date onto every schedule row", () => {
    // The availability board filters on this. Before it did, the board matched
    // reservations on unit and time only, so every day showed every day's rows.
    const snapshot = roomsScheduleSnapshot(FEED);
    expect(snapshot.schedule).toHaveLength(3);
    expect(snapshot.schedule.map((item) => item.date)).toEqual([
      "2026-08-08",
      "2026-08-08",
      "2026-08-11",
    ]);
  });

  it("gives every row a distinct id so two same-room bookings cannot collide", () => {
    const snapshot = roomsScheduleSnapshot(FEED);
    expect(new Set(snapshot.schedule.map((item) => item.id)).size).toBe(3);
  });
});
