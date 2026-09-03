import { describe, expect, it } from "vitest";

import {
  START_MINUTES,
  END_MINUTES,
  longestShorterEnding,
  roomServiceBlocks,
  slotAvailableFor,
  publicPurpose,
  publicRoomName,
  roomBookingError,
  roomEarlyEndError,
  upcomingRoomDates,
} from "./policy";

const now = new Date("2026-07-31T19:00:00Z");

describe("Study Rooms policy", () => {
  it("offers only the next Tuesday and Saturday, including an eligible today", () => {
    expect(upcomingRoomDates(now)).toEqual(["2026-08-01", "2026-08-04"]);
    expect(upcomingRoomDates(new Date("2026-08-01T17:00:00Z")))
      .toEqual(["2026-08-01", "2026-08-04"]);
  });

  it("client and server slot availability agree across a time matrix", () => {
    const date = "2026-08-01";
    const starts = START_MINUTES.filter((start) => start >= 10 * 60 && start < 23 * 60);
    const ends = END_MINUTES.filter((end) => end > 10 * 60 && end <= 23 * 60);

    for (const startMinutes of starts) {
      for (const endMinutes of ends) {
        const startValue = `${String(Math.floor(startMinutes / 60)).padStart(2, "0")}:${String(startMinutes % 60).padStart(2, "0")}`;
        const endValue = `${String(Math.floor(endMinutes / 60)).padStart(2, "0")}:${String(endMinutes % 60).padStart(2, "0")}`;
        const slot = slotAvailableFor({
          roomId: "room-1",
          date,
          startMinutes,
          endMinutes,
          now,
          services: roomServiceBlocks(date),
          closures: [],
          bookings: [],
          requireUpcoming: true,
        });
        const bookingError = roomBookingError(date, startValue, endValue, now);
        if (endMinutes <= startMinutes) {
          // A zero-length or reversed range must fail closed on both sides,
          // not merely agree with each other by coincidence.
          expect(slot).toBe(false);
          expect(bookingError).not.toBeNull();
          continue;
        }
        expect(slot).toBe(bookingError === null);
      }
    }
  });

  it("enforces the 30-minute day window and service blocks", () => {
    expect(roomBookingError("2026-08-01", "10:00", "12:30", now)).toBeNull();
    expect(roomBookingError("2026-08-01", "22:30", "23:00", now)).toBeNull();
    expect(roomBookingError("2026-08-01", "14:30", "15:30", now)).toMatch(/service/i);
    expect(roomBookingError("2026-08-01", "19:30", "21:30", now)).toMatch(/service/i);
    expect(roomBookingError("2026-08-04", "19:30", "20:30", now)).toMatch(/service/i);
    expect(roomBookingError("2026-08-01", "11:15", "12:00", now)).toMatch(/30-minute/i);
    expect(roomBookingError("2026-08-02", "10:00", "10:30", now)).toMatch(/Tuesday or Saturday/i);
  });

  it("shortens but never removes a reservation", () => {
    expect(roomEarlyEndError("2026-08-01", "10:00", "12:30", "12:00", now)).toBeNull();
    expect(roomEarlyEndError("2026-08-01", "10:00", "12:30", "10:00", now))
      .toMatch(/at least 30 minutes/i);
    expect(roomEarlyEndError("2026-08-01", "10:00", "12:30", "12:30", now))
      .toMatch(/earlier ending/i);
  });

  it("returns the longest continuously available shorter ending", () => {
    expect(longestShorterEnding(
      "room",
      "10:00",
      "12:00",
      ["room-1", "room-2", "room-3", "room-4"],
      ["room-1", "room-2", "room-3", "room-4"].map((resourceUnitId, index) => ({
        resourceType: "room" as const,
        resourceUnitId,
        start: index === 0 ? "10:00" : "11:00",
        end: "12:00",
      })),
    )).toBe("11:00");
  });

  it("produces lobby-safe names and purpose labels", () => {
    expect(publicRoomName("Brother Anthony Lovelace")).toBe("Anthony L.");
    expect(publicRoomName("B. Anthony L.")).toBe("Anthony L.");
    expect(publicRoomName("D Chloe Daniels")).toBe("D Chloe D.");
    expect(publicPurpose("other")).toBe("Other");
    expect(publicPurpose("blocked")).toBe("Reserved");
  });
});
