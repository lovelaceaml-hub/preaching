import { describe, expect, it } from "vitest";

import {
  WORSHIP_DEPARTMENT_CANONICAL_ORDER,
  sortWorshipDepartments,
} from "@/lib/worship/worship-department-order";

interface Fixture {
  name: string;
  sortOrder: number;
}

function fixture(name: string, sortOrder = 0): Fixture {
  return { name, sortOrder };
}

function names(departments: Fixture[]): string[] {
  return departments.map((department) => department.name);
}

describe("sortWorshipDepartments", () => {
  it("sorts the eight canonical names into the documented order regardless of input order", () => {
    const shuffled = [...WORSHIP_DEPARTMENT_CANONICAL_ORDER]
      .map(fixture)
      .toReversed();

    expect(names(sortWorshipDepartments(shuffled))).toEqual([
      ...WORSHIP_DEPARTMENT_CANONICAL_ORDER,
    ]);
  });

  it("sorts an unknown department after every known one instead of dropping it", () => {
    const input = [
      fixture("Offering"),
      fixture("Parking Lot"),
      fixture("Choir"),
      fixture("Worship"),
    ];

    expect(names(sortWorshipDepartments(input))).toEqual([
      "Worship",
      "Parking Lot",
      "Offering",
      "Choir",
    ]);
  });

  it("matches canonical names ignoring case and surrounding whitespace", () => {
    const input = [fixture("  MEDIA  "), fixture("worship"), fixture("Usher sisters")];

    expect(names(sortWorshipDepartments(input))).toEqual([
      "worship",
      "Usher sisters",
      "  MEDIA  ",
    ]);
  });

  it("orders two unknown departments stably between themselves, by sortOrder then name", () => {
    const input = [
      fixture("Youth Ministry", 2),
      fixture("Choir", 1),
      fixture("Prayer Team", 1),
    ];

    expect(names(sortWorshipDepartments(input))).toEqual([
      "Choir",
      "Prayer Team",
      "Youth Ministry",
    ]);
  });

  it("produces the exact real-world six-department order from a shuffled input", () => {
    const input = [
      fixture("Media"),
      fixture("Worship"),
      fixture("Lobby"),
      fixture("Translation"),
      fixture("Usher Brothers"),
      fixture("Usher Sisters"),
    ];

    expect(names(sortWorshipDepartments(input))).toEqual([
      "Worship",
      "Usher Sisters",
      "Usher Brothers",
      "Lobby",
      "Translation",
      "Media",
    ]);
  });
});
