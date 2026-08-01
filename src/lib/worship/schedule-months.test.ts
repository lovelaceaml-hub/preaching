import { describe, expect, it } from "vitest";

import {
  currentScheduleMonthKey,
  groupServicesByMonth,
  initialScheduleMonthKey,
} from "@/lib/worship/schedule-months";

describe("Worship schedule months", () => {
  it("groups services in chronological calendar months", () => {
    const months = groupServicesByMonth([
      { serviceDate: "2026-09-02", id: "september" },
      { serviceDate: "2026-08-29", id: "august-2" },
      { serviceDate: "2026-08-01", id: "august-1" },
    ]);

    expect(months.map((month) => month.key)).toEqual(["2026-08", "2026-09"]);
    expect(months[0]?.label).toBe("August 2026");
    expect(months[0]?.services.map((service) => service.id)).toEqual([
      "august-2",
      "august-1",
    ]);
  });

  it("opens the current month or the nearest month that follows it", () => {
    expect(
      initialScheduleMonthKey(["2026-07", "2026-08", "2026-09"], "2026-08"),
    ).toBe("2026-08");
    expect(
      initialScheduleMonthKey(["2026-07", "2026-09"], "2026-08"),
    ).toBe("2026-09");
    expect(
      initialScheduleMonthKey(["2026-07", "2026-08"], "2026-10"),
    ).toBe("2026-08");
  });

  it("uses Las Vegas time when choosing the current calendar month", () => {
    expect(currentScheduleMonthKey(new Date("2026-08-01T06:30:00.000Z"))).toBe(
      "2026-07",
    );
  });
});
