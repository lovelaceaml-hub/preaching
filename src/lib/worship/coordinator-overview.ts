import type {
  WorshipAppSnapshot,
  WorshipDepartment,
  WorshipPublishedService,
  WorshipScheduleAssignment,
} from "./types";
import { groupServicesByMonth } from "./schedule-months";

type WorshipOverviewSnapshot = Pick<
  WorshipAppSnapshot,
  "capabilities" | "departments" | "services"
>;

export function managedWorshipDepartments(
  snapshot: WorshipOverviewSnapshot,
): WorshipDepartment[] {
  return snapshot.departments.filter(
    (department) =>
      snapshot.capabilities.canManageOrganization ||
      snapshot.capabilities.coordinatedDepartmentIds.includes(department.id),
  );
}

export function groupedWorshipSchedule(
  snapshot: Pick<WorshipAppSnapshot, "services">,
) {
  return groupServicesByMonth(snapshot.services);
}

export function servicesForWorshipMonth(
  snapshot: Pick<WorshipAppSnapshot, "services">,
  monthKey: string,
): WorshipPublishedService[] {
  return snapshot.services.filter((service) => service.serviceDate.startsWith(`${monthKey}-`));
}

export function assignmentsForWorshipDepartment(
  service: Pick<WorshipPublishedService, "assignments">,
  departmentId: string,
): WorshipScheduleAssignment[] {
  return service.assignments.filter(
    (assignment) => assignment.departmentId === departmentId,
  );
}
