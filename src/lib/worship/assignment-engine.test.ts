import { describe, expect, it } from "vitest";

import {
  createWorshipAssignmentDraft,
  validateWorshipAssignmentDraft,
  type CreateWorshipAssignmentDraftInput,
  type WorshipAssignmentDraft,
} from "./assignment-engine";

const services: CreateWorshipAssignmentDraftInput["services"] = [
  {
    id: "wsvc_tuesday",
    date: "2026-08-04",
    startTime: "20:00",
    requiredRoles: [
      { id: "wrole_prayer", label: "Prayer" },
      { id: "wrole_presider", label: "Presider" },
    ],
  },
];

const members: CreateWorshipAssignmentDraftInput["members"] = [
  {
    id: "wmbr_anna",
    userId: "wusr_anna",
    displayName: "Anna",
    assignmentCountsByRole: { wrole_prayer: 2, wrole_presider: 1 },
    totalAssignmentCount: 5,
    lastAssignedDate: "2026-07-21",
  },
  {
    id: "wmbr_ben",
    userId: "wusr_ben",
    displayName: "Ben",
    assignmentCountsByRole: { wrole_prayer: 0, wrole_presider: 0 },
    totalAssignmentCount: 1,
    lastAssignedDate: "2026-06-02",
  },
  {
    id: "wmbr_cora",
    userId: "wusr_cora",
    displayName: "Cora",
    assignmentCountsByRole: { wrole_prayer: 1, wrole_presider: 0 },
    totalAssignmentCount: 2,
    lastAssignedDate: "2026-07-01",
  },
];

const currentRoster = {
  departmentId: "wdep_worship",
  currentRevision: 7,
  confirmedRevision: 7,
  confirmedAt: "2026-07-29T16:00:00.000Z",
  isCurrent: true,
} as const;

function approved(draft: WorshipAssignmentDraft): WorshipAssignmentDraft {
  return {
    ...draft,
    review: {
      ...draft.review,
      status: "approved",
      reviewedBy: "wusr_admin",
      reviewedAt: "2026-07-29T17:00:00.000Z",
    },
  };
}

describe("worship assignment engine", () => {
  it("defaults to manual and never publishes its output", () => {
    const draft = createWorshipAssignmentDraft({
      services,
      members,
      manualAssignments: [
        {
          serviceId: "wsvc_tuesday",
          roleId: "wrole_presider",
          memberId: "wmbr_anna",
        },
        {
          serviceId: "wsvc_tuesday",
          roleId: "wrole_prayer",
          memberId: "wmbr_ben",
        },
      ],
    });

    expect(draft.mode).toBe("manual");
    expect(draft.status).toBe("draft");
    expect(draft.publishable).toBe(false);
    expect(draft.review).toMatchObject({
      required: false,
      status: "not_required",
    });
    expect(draft.assignments.every((assignment) => assignment.source === "manual"))
      .toBe(true);
    expect(validateWorshipAssignmentDraft({
      draft,
      services,
      members,
      rosterConfirmation: currentRoster,
    }))
      .toMatchObject({ valid: true, publishable: true });
  });

  it("creates a balanced automatic run only as a reviewable draft", () => {
    const draft = createWorshipAssignmentDraft({
      services: [services[0]],
      members: [members[2], members[0], members[1]],
      mode: "auto_balanced",
      snapshotRevision: "roster:7",
      rosterConfirmation: currentRoster,
    });

    expect(draft.assignments).toEqual([
      {
        serviceId: "wsvc_tuesday",
        roleId: "wrole_prayer",
        memberId: "wmbr_ben",
        source: "auto_balanced",
      },
      {
        serviceId: "wsvc_tuesday",
        roleId: "wrole_presider",
        memberId: "wmbr_cora",
        source: "auto_balanced",
      },
    ]);
    expect(draft.review.status).toBe("pending_admin_review");
    expect(draft.audit.rosterConfirmation).toEqual(currentRoster);
    expect(draft.publishable).toBe(false);
    expect(
      validateWorshipAssignmentDraft({
        draft,
        services,
        members,
        rosterConfirmation: currentRoster,
      }).errors
    ).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ code: "admin_review_required" }),
      ])
    );

    const validation = validateWorshipAssignmentDraft({
      draft: approved(draft),
      services,
      members,
      rosterConfirmation: currentRoster,
    });
    expect(validation).toMatchObject({ valid: true, publishable: true });
  });

  it("chooses the next member when an existing same-service role is incompatible", () => {
    const draft = createWorshipAssignmentDraft({
      services: [{
        ...services[0],
        requiredRoles: [{ id: "wrole_prayer", label: "Prayer" }],
      }],
      members: [
        { ...members[1], totalAssignmentCount: 0 },
        { ...members[2], totalAssignmentCount: 2 },
      ],
      existingAssignments: [{
        serviceId: "wsvc_tuesday",
        roleId: "wrole_presider",
        memberId: "wmbr_ben",
      }],
      mode: "auto_balanced",
    });

    expect(draft.assignments[0]?.memberId).toBe("wmbr_cora");
    expect(draft.audit.decisions[0]?.excluded).toContainEqual({
      memberId: "wmbr_ben",
      reason: "incompatible_double_duty",
    });
  });

  it("keeps fixed-roster assignment inside the configured order", () => {
    const oneRoleService = [{
      ...services[0],
      requiredRoles: [{ id: "wrole_prayer", label: "Prayer" }],
    }];
    const draft = createWorshipAssignmentDraft({
      services: oneRoleService,
      members,
      mode: "auto_fixed",
      fixedRosterByRole: {
        wrole_prayer: ["wmbr_cora", "wmbr_anna"],
      },
      unavailability: [
        { memberId: "wmbr_cora", date: "2026-08-04" },
      ],
    });

    expect(draft.assignments[0]?.memberId).toBe("wmbr_anna");
    expect(draft.audit.decisions[0]?.excluded).toEqual(
      expect.arrayContaining([
        { memberId: "wmbr_ben", reason: "not_in_fixed_roster" },
        { memberId: "wmbr_cora", reason: "unavailable" },
      ])
    );
  });

  it("keeps Auto Assign out of roles blocked by an accommodation", () => {
    const draft = createWorshipAssignmentDraft({
      services: [
        {
          ...services[0],
          requiredRoles: [{ id: "wrole_presider", label: "Presider" }],
        },
      ],
      members: [
        { ...members[1], blockedRoleIds: ["wrole_presider"] },
        members[2],
      ],
      mode: "auto_balanced",
    });

    expect(draft.assignments[0]?.memberId).toBe("wmbr_cora");
    expect(draft.audit.decisions[0]?.excluded).toContainEqual({
      memberId: "wmbr_ben",
      reason: "accommodation",
    });
  });

  it("continues fixed-roster order across services instead of restarting", () => {
    const fixedServices = [
      {
        id: "wsvc_first",
        date: "2026-08-04",
        startTime: "20:00",
        requiredRoles: [{ id: "wrole_prayer", label: "Prayer" }],
      },
      {
        id: "wsvc_second",
        date: "2026-08-08",
        startTime: "09:00",
        requiredRoles: [{ id: "wrole_prayer", label: "Prayer" }],
      },
      {
        id: "wsvc_third",
        date: "2026-08-11",
        startTime: "20:00",
        requiredRoles: [{ id: "wrole_prayer", label: "Prayer" }],
      },
    ];
    const draft = createWorshipAssignmentDraft({
      services: fixedServices,
      members,
      mode: "auto_fixed",
      fixedRosterByRole: {
        wrole_prayer: ["wmbr_cora", "wmbr_anna", "wmbr_ben"],
      },
    });

    expect(draft.assignments.map((assignment) => assignment.memberId)).toEqual([
      "wmbr_cora",
      "wmbr_anna",
      "wmbr_ben",
    ]);
  });

  it("hard-blocks unavailability unless the assigned member confirms the override", () => {
    const oneRoleService = [{
      ...services[0],
      requiredRoles: [{ id: "wrole_prayer", label: "Prayer" }],
    }];
    const unavailability = [
      { memberId: "wmbr_ben", date: "2026-08-04" },
    ];
    const blocked = createWorshipAssignmentDraft({
      services: oneRoleService,
      members: [members[1]],
      mode: "auto_balanced",
      unavailability,
    });
    expect(blocked.assignments).toEqual([]);
    expect(blocked.unfilled).toEqual([
      { serviceId: "wsvc_tuesday", roleId: "wrole_prayer" },
    ]);

    const confirmed = createWorshipAssignmentDraft({
      services: oneRoleService,
      members: [members[1]],
      mode: "auto_balanced",
      unavailability: [{
        ...unavailability[0],
        override: {
          confirmedByUserId: "wusr_ben",
          confirmedAt: "2026-07-29T17:00:00.000Z",
          reason: "I can serve after all.",
        },
      }],
    });
    expect(confirmed.assignments[0]).toMatchObject({
      memberId: "wmbr_ben",
      unavailabilityOverride: {
        confirmedByUserId: "wusr_ben",
      },
    });

    const invalidManual = createWorshipAssignmentDraft({
      services: oneRoleService,
      members: [members[1]],
      manualAssignments: [{
        serviceId: "wsvc_tuesday",
        roleId: "wrole_prayer",
        memberId: "wmbr_ben",
        unavailabilityOverride: {
          confirmedByUserId: "wusr_anna",
          confirmedAt: "2026-07-29T17:00:00.000Z",
          reason: "Someone else approved this.",
        },
      }],
    });
    expect(validateWorshipAssignmentDraft({
      draft: invalidManual,
      services: oneRoleService,
      members: [members[1]],
      unavailability,
      rosterConfirmation: currentRoster,
    }).errors).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ code: "invalid_unavailability_override" }),
      ])
    );
  });

  it("records deterministic cast-lots seed, scores, and decisions", () => {
    const input: CreateWorshipAssignmentDraftInput = {
      services: [{
        ...services[0],
        requiredRoles: [{ id: "wrole_prayer", label: "Prayer" }],
      }],
      members,
      mode: "auto_cast_lots",
      seed: "board-approved-2026-08",
      snapshotRevision: "roster:7",
    };
    const first = createWorshipAssignmentDraft(input);
    const second = createWorshipAssignmentDraft({
      ...input,
      members: input.members.slice().reverse(),
    });

    expect(first).toEqual(second);
    expect(first.audit.seed).toBe("board-approved-2026-08");
    expect(first.audit.decisions[0]?.candidates.every(
      (candidate) =>
        candidate.lot?.seed === "board-approved-2026-08" &&
        /^[a-f0-9]{8}$/.test(candidate.lot.score)
    )).toBe(true);
    expect(() =>
      createWorshipAssignmentDraft({ ...input, seed: " " })
    ).toThrow("non-empty auditable seed");
  });

  it("blocks an unconfirmed roster even for a complete manual draft", () => {
    const draft = createWorshipAssignmentDraft({
      services,
      members,
      manualAssignments: [
        {
          serviceId: "wsvc_tuesday",
          roleId: "wrole_presider",
          memberId: "wmbr_anna",
        },
        {
          serviceId: "wsvc_tuesday",
          roleId: "wrole_prayer",
          memberId: "wmbr_ben",
        },
      ],
    });
    const result = validateWorshipAssignmentDraft({
      draft,
      services,
      members,
      rosterConfirmation: {
        ...currentRoster,
        currentRevision: 8,
        confirmedRevision: 7,
        isCurrent: false,
      },
    });

    expect(result.publishable).toBe(false);
    expect(result.errors).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: "roster_unconfirmed",
        }),
      ])
    );
  });

  it("blocks same-service double duty except compatible pairs or a recorded reason", () => {
    const manualAssignments = [
      {
        serviceId: "wsvc_tuesday",
        roleId: "wrole_prayer",
        memberId: "wmbr_anna",
      },
      {
        serviceId: "wsvc_tuesday",
        roleId: "wrole_presider",
        memberId: "wmbr_anna",
      },
    ];
    const draft = createWorshipAssignmentDraft({
      services,
      members,
      manualAssignments,
    });
    expect(
      validateWorshipAssignmentDraft({
        draft,
        services,
        members,
        rosterConfirmation: currentRoster,
      }).errors
    ).toEqual(
      expect.arrayContaining([expect.objectContaining({ code: "double_duty" })])
    );

    const configured = validateWorshipAssignmentDraft({
      draft,
      services,
      members,
      rosterConfirmation: currentRoster,
      compatibleRolePairs: [{
        firstRoleId: "wrole_prayer",
        secondRoleId: "wrole_presider",
      }],
    });
    expect(configured).toMatchObject({ valid: true, publishable: true });

    const reasoned = createWorshipAssignmentDraft({
      services,
      members,
      manualAssignments: [
        manualAssignments[0],
        { ...manualAssignments[1], doubleDutyReason: "Emergency coverage" },
      ],
    });
    expect(
      validateWorshipAssignmentDraft({
        draft: reasoned,
        services,
        members,
        rosterConfirmation: currentRoster,
      })
    ).toMatchObject({ valid: true, publishable: true });
  });
});
