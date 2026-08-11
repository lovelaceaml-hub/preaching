import { getPartnerDb, type PartnerSql } from "@/lib/partner/db";
import type { PartnerActor } from "@/lib/partner/types";

import { getWorshipCapabilities } from "./db";
import { WorshipDataError } from "./types";

type Row = Record<string, unknown>;
export type WorshipReadinessStatus =
  | "requests_waiting"
  | "needs_assignments"
  | "draft_changes"
  | "ready_to_publish"
  | "published";

const priority: WorshipReadinessStatus[] = [
  "requests_waiting",
  "needs_assignments",
  "draft_changes",
  "ready_to_publish",
  "published",
];

function serviceStatus(row: Row): WorshipReadinessStatus {
  const requests = Number(row.request_count ?? 0);
  const required = Number(row.required_count ?? 0);
  const active = Number(row.active_count ?? 0);
  const drafts = Number(row.draft_count ?? 0);
  if (requests > 0) return "requests_waiting";
  if (drafts > 0 && active >= required) return "ready_to_publish";
  if (active < required && drafts === 0) return "needs_assignments";
  if (drafts > 0) return "draft_changes";
  return "published";
}

export async function getWorshipCoordinatorReadiness(
  actor: PartnerActor,
  db: PartnerSql = getPartnerDb(),
) {
  const capabilities = await getWorshipCapabilities(actor.user.id, db);
  const departmentIds = capabilities.canManageOrganization
    ? null
    : capabilities.coordinatedDepartmentIds;
  if (!capabilities.canManageOrganization && !departmentIds?.length) {
    throw new WorshipDataError("forbidden", "Coordinator access is required.", 403);
  }
  const rows = await db.all<Row>(
    `SELECT department.id AS department_id, department.name AS department_name,
            service.id AS service_id, service.name AS service_name,
            service.service_date::TEXT AS service_date,
            service.local_start_time::TEXT AS local_start_time,
            COALESCE(required.required_count, 0) AS required_count,
            COUNT(DISTINCT assignment.id) FILTER (
              WHERE assignment.state IN ('draft', 'published', 'change_requested')
            ) AS active_count,
            COUNT(DISTINCT assignment.id) FILTER (WHERE assignment.state = 'draft') AS draft_count,
            COUNT(DISTINCT assignment.id) FILTER (
              WHERE assignment.state IN ('published', 'change_requested')
            ) AS published_count,
            COUNT(DISTINCT assignment.id) FILTER (WHERE roster.user_id IS NULL) AS unlinked_count,
            COUNT(DISTINCT assignment.id) FILTER (WHERE assignment.seen_at IS NOT NULL) AS seen_count,
            COUNT(DISTINCT assignment.id) FILTER (WHERE assignment.confirmed_at IS NOT NULL) AS confirmed_count,
            COUNT(DISTINCT request.id) FILTER (
              WHERE request.workflow_state IN ('pending', 'claimed')
            ) AS request_count
       FROM worship_departments department
       JOIN worship_services service ON service.state <> 'cancelled'
       LEFT JOIN (
         SELECT department_id, SUM(positions_per_service)::INTEGER AS required_count
           FROM worship_duty_roles WHERE archived_at IS NULL GROUP BY department_id
       ) required ON required.department_id = department.id
       LEFT JOIN worship_duty_roles role
         ON role.department_id = department.id AND role.archived_at IS NULL
       LEFT JOIN worship_assignments assignment
         ON assignment.service_id = service.id AND assignment.duty_role_id = role.id
        AND assignment.state NOT IN ('replaced', 'cancelled')
       LEFT JOIN worship_roster_entries roster ON roster.id = assignment.roster_entry_id
       LEFT JOIN worship_change_requests request ON request.assignment_id = assignment.id
      WHERE department.archived_at IS NULL
        AND service.service_date >= CURRENT_DATE
        AND (?::TEXT[] IS NULL OR department.id = ANY(?::TEXT[]))
      GROUP BY department.id, department.name, service.id, service.name,
               service.service_date, service.local_start_time, required.required_count
      ORDER BY department.sort_order, department.name,
               service.service_date, service.local_start_time, service.id
      LIMIT 1000`,
    [departmentIds, departmentIds],
  );
  const departments = new Map<string, {
    departmentId: string;
    departmentName: string;
    status: WorshipReadinessStatus;
    services: Array<Record<string, unknown>>;
  }>();
  for (const row of rows) {
    const status = serviceStatus(row);
    const departmentId = String(row.department_id);
    const current = departments.get(departmentId) ?? {
      departmentId,
      departmentName: String(row.department_name),
      status,
      services: [],
    };
    if (priority.indexOf(status) < priority.indexOf(current.status)) current.status = status;
    current.services.push({
      serviceId: String(row.service_id), serviceName: String(row.service_name),
      serviceDate: String(row.service_date).slice(0, 10),
      localStartTime: String(row.local_start_time).slice(0, 5), status,
      requiredCount: Number(row.required_count), activeCount: Number(row.active_count),
      draftCount: Number(row.draft_count), publishedCount: Number(row.published_count),
      gapCount: Math.max(0, Number(row.required_count) - Number(row.active_count)),
      unlinkedCount: Number(row.unlinked_count), seenCount: Number(row.seen_count),
      confirmedCount: Number(row.confirmed_count), requestCount: Number(row.request_count),
    });
    departments.set(departmentId, current);
  }
  return { departments: [...departments.values()] };
}
