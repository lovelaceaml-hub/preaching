import { describe, expect, it } from "vitest";

import {
  PARTNER_SOLVER_VERSION,
  solvePartnerSchedule,
  type PartnerSolverInput,
  type SolverAvailabilityAtom,
  type SolverMember,
} from "./solver";

function member(
  id: string,
  overrides: Partial<SolverMember> = {}
): SolverMember {
  return {
    id,
    displayName: id,
    ageGroupId: "adult",
    groupId: "g1",
    unitId: "u1",
    ...overrides,
  };
}

function atom(
  memberId: string,
  startTime: string,
  overrides: Partial<SolverAvailabilityAtom> = {}
): SolverAvailabilityAtom {
  return {
    memberId,
    date: "2026-07-20",
    startTime,
    status: "available",
    locationIds: ["hall"],
    ...overrides,
  };
}

function solve(
  members: SolverMember[],
  availability: SolverAvailabilityAtom[],
  overrides: Partial<PartnerSolverInput> = {}
) {
  return solvePartnerSchedule({ members, availability, allowedAgeGroupIds: ["adult"], ...overrides });
}

describe("deterministic partner solver", () => {
  it("merges consecutive 30-minute atoms for an identical pair", () => {
    const result = solve(
      [member("a"), member("b")],
      [atom("a", "16:00"), atom("b", "16:00"), atom("a", "16:30"), atom("b", "16:30")]
    );

    expect(result.assignments).toHaveLength(1);
    expect(result.assignments[0].startTime).toBe("16:00");
    expect(result.assignments[0].endTime).toBe("17:00");
    expect(result.assignments[0].memberIds).toEqual(["a", "b"]);
    expect(result.metadata.objective.scheduledMemberAtoms).toBe(4);
  });

  it("treats members in the same group equally, regardless of unit", () => {
    const result = solve(
      [
        member("anchor", { unitId: "u1" }),
        member("same-unit", { unitId: "u1", recentAssignmentCount: 5 }),
        member("other-unit", { unitId: "u2", recentAssignmentCount: 0 }),
      ],
      [
        atom("anchor", "16:00", { locationIds: ["east", "west"] }),
        atom("same-unit", "16:00", { locationIds: ["east"] }),
        atom("other-unit", "16:00", { locationIds: ["west"] }),
      ]
    );

    expect(result.assignments).toHaveLength(1);
    expect(result.assignments[0].memberIds).toEqual(["anchor", "other-unit"]);
    expect(result.assignments[0].relationship).toBe("own_group");
    expect(result.assignments[0].explanation.reasons).toContain(
      "Matched within the same group."
    );
  });

  it("never creates cross-group suggestions unless explicitly enabled", () => {
    const members = [member("a"), member("b", { groupId: "g2", unitId: "u2" })];
    const availability = [atom("a", "16:00"), atom("b", "16:00")];

    const off = solve(members, availability);
    expect(off.assignments).toHaveLength(0);
    expect(off.gaps.every((gap) => gap.reason === "cross_group_disabled")).toBe(true);

    const on = solve(members, availability, { includeCrossGroup: true });
    expect(on.assignments).toHaveLength(1);
    expect(on.assignments[0].relationship).toBe("cross_group");
  });

  it("never creates a mixed-age team even when cross-group is enabled", () => {
    const result = solve(
      [member("adult"), member("young", { ageGroupId: "young", groupId: "g2" })],
      [atom("adult", "16:00"), atom("young", "16:00")],
      { includeCrossGroup: true }
    );

    expect(result.assignments).toHaveLength(0);
    expect(result.gaps).toHaveLength(1);
    expect(result.gaps[0].ageGroupId).toBe("adult");
  });

  it("keeps unavailable and unknown out, and returns unsure only as a fallback", () => {
    const result = solve(
      [member("a"), member("unsure"), member("unknown"), member("unavailable")],
      [
        atom("a", "16:00"),
        atom("unsure", "16:00", { status: "unsure" }),
        atom("unknown", "16:00", { status: "unknown" }),
        atom("unavailable", "16:00", { status: "unavailable" }),
      ]
    );

    expect(result.assignments).toHaveLength(0);
    expect(result.unsureAlternatives).toHaveLength(1);
    expect(result.unsureAlternatives[0].memberIds).toEqual(["a", "unsure"]);
    expect(result.unsureAlternatives[0].warning).toBe("unsure_availability");
  });

  it("upgrades an ordinary pair to a triple for one otherwise unmatched member", () => {
    const result = solve(
      [member("a"), member("b"), member("c")],
      [atom("a", "16:00"), atom("b", "16:00"), atom("c", "16:00")]
    );

    expect(result.assignments).toHaveLength(1);
    expect(result.assignments[0].kind).toBe("triple");
    expect(result.assignments[0].memberIds).toEqual(["a", "b", "c"]);
    expect(result.assignments[0].explanation.warnings).toContain(
      "Three-person team; leader review required."
    );
  });

  it("creates an atomic bridge bundle only after an adjacent ordinary gap", () => {
    const result = solve(
      [member("a"), member("b"), member("bridge")],
      [
        atom("a", "16:00"),
        atom("bridge", "16:00"),
        atom("b", "16:30"),
        atom("bridge", "16:30"),
      ],
      { allowBridgeHandoffs: true }
    );

    expect(result.assignments).toHaveLength(2);
    expect(result.bridgeBundles).toHaveLength(1);
    expect(result.bridgeBundles[0].bridgeMemberId).toBe("bridge");
    expect(result.assignments.every((assignment) => assignment.bridgeBundleId)).toBeTruthy();
  });

  it("keeps bridge handoffs disabled for the launch configuration", () => {
    const result = solve(
      [member("a"), member("b"), member("bridge")],
      [
        atom("a", "16:00"),
        atom("bridge", "16:00"),
        atom("b", "16:30"),
        atom("bridge", "16:30"),
      ],
    );

    expect(result.bridgeBundles).toHaveLength(0);
    expect(result.assignments.every((assignment) => assignment.bridgeBundleId === null)).toBe(true);
  });

  it("suppresses bridge duty when a normal one-to-one match is available", () => {
    const result = solve(
      [member("a"), member("b"), member("bridge"), member("y")],
      [
        atom("a", "16:00"),
        atom("bridge", "16:00"),
        atom("b", "16:30"),
        atom("bridge", "16:30"),
        atom("y", "16:30"),
      ],
      { allowBridgeHandoffs: true },
    );

    expect(result.bridgeBundles).toHaveLength(0);
    const second = result.assignments.find((assignment) => assignment.startTime === "16:30");
    expect(second?.memberIds).toEqual(["b", "y"]);
  });

  it("maximizes current-block coverage before using continuity as a tie-break", () => {
    const result = solve(
      [member("a"), member("b"), member("c"), member("d")],
      [
        atom("a", "16:00", { locationIds: ["x"] }),
        atom("b", "16:00", { locationIds: ["x"] }),
        atom("a", "16:30", { locationIds: ["x", "y"] }),
        atom("b", "16:30", { locationIds: ["x", "z"] }),
        atom("c", "16:30", { locationIds: ["y"] }),
        atom("d", "16:30", { locationIds: ["z"] }),
      ]
    );

    const secondBlockTeams = result.assignments
      .filter((assignment) => assignment.startTime === "16:30")
      .map((assignment) => assignment.memberIds.join("+"))
      .sort();
    expect(secondBlockTeams).toEqual(["a+c", "b+d"]);
    expect(result.gaps.filter((gap) => gap.startTime === "16:30")).toHaveLength(0);
    expect(result.bridgeBundles).toHaveLength(0);
  });

  it("never chains bridge bundles through a shared middle assignment", () => {
    const result = solve(
      [member("a"), member("b"), member("c"), member("x")],
      [
        atom("a", "16:00"),
        atom("x", "16:00"),
        atom("b", "16:30"),
        atom("x", "16:30"),
        atom("c", "17:00"),
        atom("x", "17:00"),
      ],
      { allowBridgeHandoffs: true }
    );

    expect(result.bridgeBundles).toHaveLength(1);
    const bundle = result.bridgeBundles[0];
    const bundledAssignments = result.assignments.filter((assignment) =>
      [bundle.firstAssignmentId, bundle.secondAssignmentId].includes(assignment.id)
    );
    expect(bundledAssignments).toHaveLength(2);
    expect(bundledAssignments.every((assignment) => assignment.bridgeBundleId === bundle.id)).toBe(
      true
    );
    expect(result.assignments.some((assignment) => assignment.startTime === "17:00")).toBe(false);
    expect(result.gaps.some((gap) => gap.memberId === "c" && gap.startTime === "17:00")).toBe(
      true
    );
  });

  it("reserves locked occupancy and never reuses a locked member", () => {
    const result = solve(
      [member("a"), member("b"), member("c"), member("d")],
      [atom("a", "16:00"), atom("b", "16:00"), atom("c", "16:00"), atom("d", "16:00")],
      {
        lockedAssignments: [
          {
            id: "lock-1",
            date: "2026-07-20",
            startTime: "16:00",
            endTime: "16:30",
            locationId: "hall",
            memberIds: ["a", "b"],
          },
        ],
      }
    );

    expect(result.assignments).toHaveLength(2);
    expect(result.assignments.find((assignment) => assignment.source === "locked")?.memberIds).toEqual([
      "a",
      "b",
    ]);
    expect(result.assignments.find((assignment) => assignment.source === "suggested")?.memberIds).toEqual([
      "c",
      "d",
    ]);
  });

  it("reports conflicting locks instead of optimizing through them", () => {
    const result = solve([member("a"), member("b"), member("c")], [], {
      lockedAssignments: [
        {
          id: "one",
          date: "2026-07-20",
          startTime: "16:00",
          endTime: "16:30",
          locationId: "hall",
          memberIds: ["a", "b"],
        },
        {
          id: "two",
          date: "2026-07-20",
          startTime: "16:00",
          endTime: "16:30",
          locationId: "hall",
          memberIds: ["a", "c"],
        },
      ],
    });

    expect(result.conflicts.some((conflict) => conflict.code === "locked_overlap")).toBe(true);
    expect(result.metadata.optimal).toBe(false);
  });

  it("uses workload, recent partners, recency, location preference, then IDs as stable tie-breaks", () => {
    const result = solve(
      [
        member("anchor", { preferredLocationIds: ["west"], recentPartnerIds: ["busy"] }),
        member("busy", { recentAssignmentCount: 4, preferredLocationIds: ["east"] }),
        member("rested", {
          recentAssignmentCount: 1,
          daysSinceLastAssignment: 30,
          preferredLocationIds: ["west"],
        }),
      ],
      [
        atom("anchor", "16:00", { locationIds: ["east", "west"] }),
        atom("busy", "16:00", { locationIds: ["east"] }),
        atom("rested", "16:00", { locationIds: ["west"] }),
      ]
    );

    // There is no location shared by all three, so a triple is impossible and
    // the pair tie-breakers can be observed directly.
    expect(result.assignments[0].memberIds).toEqual(["anchor", "rested"]);
    expect(result.assignments[0].locationId).toBe("west");
  });

  it("reports a location mismatch instead of inventing a common location", () => {
    const result = solve(
      [member("a"), member("b")],
      [atom("a", "16:00", { locationIds: ["east"] }), atom("b", "16:00", { locationIds: ["west"] })]
    );

    expect(result.assignments).toHaveLength(0);
    expect(result.gaps.every((gap) => gap.reason === "location_mismatch")).toBe(true);
  });

  it("marks a bounded search as non-optimal when the node limit is reached", () => {
    const result = solve(
      [member("a"), member("b"), member("c"), member("d")],
      [atom("a", "16:00"), atom("b", "16:00"), atom("c", "16:00"), atom("d", "16:00")],
      { maxSearchNodes: 1 }
    );

    expect(result.metadata.optimal).toBe(false);
    expect(result.metadata.searchNodes).toBe(1);
  });

  it("is byte-for-byte deterministic for the same normalized input", () => {
    const input = {
      members: [member("b"), member("a")],
      availability: [atom("b", "16:00"), atom("a", "16:00")],
      allowedAgeGroupIds: ["adult"] as [string],
      snapshotVersion: "snapshot-7",
    };
    const first = solvePartnerSchedule(input);
    const second = solvePartnerSchedule(input);

    expect(second).toEqual(first);
    expect(first.metadata.algorithmVersion).toBe(PARTNER_SOLVER_VERSION);
    expect(first.metadata.generatedAt).toBe(null);
    expect(first.metadata.snapshotVersion).toBe("snapshot-7");
  });

  it("hashes the complete canonical material input into the run ID", () => {
    const base: PartnerSolverInput = {
      members: [
        member("a", {
          preferredLocationIds: ["west", "east"],
          recentPartnerIds: ["b"],
          recentAssignmentCount: 1,
        }),
        member("b"),
      ],
      availability: [
        atom("a", "16:00", { locationIds: ["west", "east"] }),
        atom("b", "16:00", { locationIds: ["east"] }),
      ],
      allowedAgeGroupIds: ["adult"],
      includeCrossGroup: false,
      maxSearchNodes: 500,
      snapshotVersion: "snapshot-1",
      runId: "leader-preview",
    };
    const baseId = solvePartnerSchedule(base).metadata.runId;
    const reorderedId = solvePartnerSchedule({
      ...base,
      members: [...base.members].reverse(),
      availability: [...base.availability]
        .reverse()
        .map((entry) => ({ ...entry, locationIds: [...entry.locationIds].reverse() })),
    }).metadata.runId;
    expect(reorderedId).toBe(baseId);
    expect(baseId.startsWith("solver-")).toBe(true);
    expect(baseId).not.toBe("leader-preview");

    const materialVariants: PartnerSolverInput[] = [
      {
        ...base,
        availability: base.availability.map((entry, index) =>
          index === 0 ? { ...entry, locationIds: ["west"] } : entry
        ),
      },
      { ...base, includeCrossGroup: true },
      { ...base, allowedAgeGroupIds: ["young"] },
      {
        ...base,
        members: base.members.map((entry, index) =>
          index === 0 ? { ...entry, recentAssignmentCount: 2 } : entry
        ),
      },
      {
        ...base,
        members: base.members.map((entry, index) =>
          index === 0 ? { ...entry, recentPartnerIds: [] } : entry
        ),
      },
      {
        ...base,
        lockedAssignments: [
          {
            id: "locked",
            date: "2026-07-20",
            startTime: "16:00",
            endTime: "16:30",
            locationId: "east",
            memberIds: ["a", "b"],
          },
        ],
      },
    ];
    for (const variant of materialVariants) {
      expect(solvePartnerSchedule(variant).metadata.runId).not.toBe(baseId);
    }
  });

  it("fails closed unless exactly one age group is selected", () => {
    const input = {
      members: [member("a"), member("b")],
      availability: [atom("a", "16:00"), atom("b", "16:00")],
    };
    expect(() => solvePartnerSchedule(input as PartnerSolverInput)).toThrow(
      "exactly one selected age group"
    );
    expect(() => solvePartnerSchedule({
      ...input,
      allowedAgeGroupIds: ["adult", "young"],
    } as unknown as PartnerSolverInput)).toThrow("exactly one selected age group");
  });

  it("preserves a valid continuous hour instead of maximizing a single half-hour", () => {
    const result = solvePartnerSchedule({
      allowedAgeGroupIds: ["adult"],
      includeCrossGroup: false,
      allowBridgeHandoffs: false,
      minimumContinuousMinutes: 60,
      members: ["a", "b", "c", "d"].map((id) => member(id)),
      availability: [
        atom("a", "16:00", { locationIds: ["x"] }),
        atom("b", "16:00", { locationIds: ["x"] }),
        atom("a", "16:30", { locationIds: ["x", "y"] }),
        atom("b", "16:30", { locationIds: ["x", "z"] }),
        atom("c", "16:30", { locationIds: ["y"] }),
        atom("d", "16:30", { locationIds: ["z"] }),
      ],
    });

    expect(result.assignments).toEqual([
      expect.objectContaining({
        memberIds: ["a", "b"],
        startTime: "16:00",
        endTime: "17:00",
        locationId: "x",
      }),
    ]);
  });

  it("recovers a later valid hour when half-hour fairness choices would fragment it", () => {
    const result = solvePartnerSchedule({
      allowedAgeGroupIds: ["adult"],
      includeCrossGroup: false,
      allowBridgeHandoffs: false,
      minimumContinuousMinutes: 60,
      members: [
        member("a"),
        member("b"),
        member("c"),
        member("d"),
        member("e", { recentAssignmentCount: 10 }),
      ],
      availability: [
        atom("a", "16:00", { locationIds: ["x"] }),
        atom("c", "16:00", { locationIds: ["x"] }),
        atom("b", "16:00", { locationIds: ["y"] }),
        atom("d", "16:00", { locationIds: ["y"] }),
        atom("a", "16:30", { locationIds: ["x", "p"] }),
        atom("c", "16:30", { locationIds: ["x"] }),
        atom("b", "16:30", { locationIds: ["y", "p"] }),
        atom("d", "16:30", { locationIds: ["y"] }),
        atom("a", "17:00", { locationIds: ["p", "q"] }),
        atom("b", "17:00", { locationIds: ["p"] }),
        atom("e", "17:00", { locationIds: ["q"] }),
        atom("a", "17:30", { locationIds: ["q"] }),
        atom("e", "17:30", { locationIds: ["q"] }),
      ],
    });

    expect(result.assignments).toEqual(expect.arrayContaining([
      expect.objectContaining({
        memberIds: ["a", "e"],
        startTime: "17:00",
        endTime: "18:00",
        locationId: "q",
      }),
    ]));
    expect(result.assignments.every(
      (assignment) =>
        assignment.source === "locked" ||
        (Number(assignment.endTime.slice(0, 2)) * 60 + Number(assignment.endTime.slice(3))) -
          (Number(assignment.startTime.slice(0, 2)) * 60 + Number(assignment.startTime.slice(3))) >= 60,
    )).toBe(true);
  });

  it("rejects malformed half-hour input and authority violations in locks", () => {
    const result = solve(
      [member("adult"), member("young", { ageGroupId: "young" })],
      [atom("adult", "16:15")],
      {
        allowedAgeGroupIds: ["adult"],
        lockedAssignments: [
          {
            id: "outside",
            date: "2026-07-20",
            startTime: "16:00",
            endTime: "16:30",
            locationId: "hall",
            memberIds: ["young", "adult"],
          },
        ],
      }
    );

    expect(result.conflicts.some((conflict) => conflict.code === "invalid_time")).toBe(true);
    expect(result.conflicts.some((conflict) => conflict.code === "mixed_age_group")).toBe(true);
  });
});
