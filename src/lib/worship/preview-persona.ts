import type { WorshipAppSnapshot } from "./types";

export const WORSHIP_PREVIEW_PERSONAS = [
  "member",
  "presider",
  "coordinator",
  "administrator",
] as const;

export type WorshipPreviewPersona = (typeof WORSHIP_PREVIEW_PERSONAS)[number];

export function applyWorshipPreviewPersona(
  snapshot: WorshipAppSnapshot,
  requested: string | undefined,
): {
  snapshot: WorshipAppSnapshot;
  persona: WorshipPreviewPersona;
  songAccess: { canView: boolean; canEdit: boolean; canAdminister: boolean };
} {
  const actualCanAdmin = snapshot.capabilities.canManageOrganization;
  const actualCanCoordinate =
    actualCanAdmin || snapshot.capabilities.coordinatedDepartmentIds.length > 0;
  const requestedPersona = WORSHIP_PREVIEW_PERSONAS.find(
    (candidate) => candidate === requested,
  );
  const permitted =
    requestedPersona === "administrator"
      ? actualCanAdmin
      : requestedPersona === "coordinator"
        ? actualCanCoordinate
        : Boolean(requestedPersona);
  const persona: WorshipPreviewPersona = permitted && requestedPersona
    ? requestedPersona
    : actualCanAdmin
      ? "administrator"
      : actualCanCoordinate
        ? "coordinator"
        : "member";
  const worshipDepartmentId =
    snapshot.departments.find((department) => department.slug === "worship")?.id ??
    snapshot.departments[0]?.id;
  const departmentIds = worshipDepartmentId
    ? Array.from(new Set([...snapshot.capabilities.departmentIds, worshipDepartmentId]))
    : [...snapshot.capabilities.departmentIds];
  const coordinatedDepartmentIds =
    persona === "coordinator" && worshipDepartmentId
      ? [worshipDepartmentId]
      : persona === "administrator"
        ? [...snapshot.capabilities.coordinatedDepartmentIds]
        : [];
  const capabilities = {
    ...snapshot.capabilities,
    accountRole:
      persona === "administrator"
        ? ("admin" as const)
        : persona === "coordinator"
          ? ("coordinator" as const)
          : ("member" as const),
    departmentIds,
    coordinatedDepartmentIds,
    canManageOrganization: persona === "administrator",
  };

  return {
    snapshot: { ...snapshot, capabilities },
    persona,
    songAccess: {
      canView: Boolean(worshipDepartmentId),
      canEdit:
        persona === "presider" ||
        persona === "coordinator" ||
        persona === "administrator",
      canAdminister:
        persona === "coordinator" || persona === "administrator",
    },
  };
}
