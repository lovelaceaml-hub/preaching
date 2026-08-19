import { describe, expect, it } from "vitest";

import {
  assignmentsForWorshipDepartment,
  groupedWorshipSchedule,
  managedWorshipDepartments,
  servicesForWorshipMonth,
} from "./coordinator-overview";
import type { WorshipAppSnapshot } from "./types";

const departments = [
  "Lobby",
  "Media",
  "Translation",
  "Usher Brothers",
  "Usher Sisters",
  "Worship",
].map((name, index) => ({
  id: `wdep_${index}`,
  name,
  slug: name.toLowerCase().replaceAll(" ", "-"),
  sortOrder: index,
  defaultAssignmentMode: "manual" as const,
  autoAssignStrategy: "balanced" as const,
  rosterRevision: 0,
  archivedAt: null,
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
}));

const snapshot = {
  capabilities: {
    userId: "usr_admin",
    accountRole: "admin" as const,
    departmentIds: [],
    coordinatedDepartmentIds: [],
    canViewPublishedSchedule: true,
    canManageOrganization: true,
  },
  departments,
  services: [
    {
      id: "svc_august",
      serviceDate: "2026-08-18",
      assignments: [
        {
          id: "asg_lobby",
          departmentId: "wdep_0",
        },
      ],
    },
    {
      id: "svc_september",
      serviceDate: "2026-09-01",
      assignments: [],
    },
  ],
} as unknown as Pick<WorshipAppSnapshot, "capabilities" | "departments" | "services">;

describe("Worship coordinator overview", () => {
  it("exposes every department to an organization administrator", () => {
    expect(managedWorshipDepartments(snapshot).map((department) => department.name)).toEqual([
      "Lobby",
      "Media",
      "Translation",
      "Usher Brothers",
      "Usher Sisters",
      "Worship",
    ]);
  });

  it("groups and selects the requested calendar month", () => {
    expect(groupedWorshipSchedule(snapshot).map((month) => month.key)).toEqual([
      "2026-08",
      "2026-09",
    ]);
    expect(servicesForWorshipMonth(snapshot, "2026-08").map((service) => service.id)).toEqual([
      "svc_august",
    ]);
  });

  it("keeps assignment details grouped by department", () => {
    const service = servicesForWorshipMonth(snapshot, "2026-08")[0]!;
    expect(assignmentsForWorshipDepartment(service, "wdep_0")).toHaveLength(1);
    expect(assignmentsForWorshipDepartment(service, "wdep_1")).toHaveLength(0);
  });
});
