import { partnerFetch, PartnerHttpError } from "@/lib/partner/client-http";
import type {
  AdminAccountRecord,
  AgeGroupRecord,
  AppStatusRecord,
  ArchivePreview,
  InviteRecord,
  ManagementCoreSnapshot,
  ManagementLegacySnapshot,
  ManagementSnapshot,
  MemberRecord,
  MemberTitle,
  PartnerManagementClient,
  RoomsCoordinatorAppointment,
  RoomsManagementSnapshot,
  SupportReasonCategory,
  SupportSessionDto,
  SupportSubjectSummary,
  SystemStatusData,
} from "./types";
import {
  calculateSupportTimeRemaining,
  exitSupportModeSession,
  fetchSupportMemberActivity,
  fetchSupportModuleAccess,
  fetchSupportSessionContext,
  mapSupportMemberActivityItem,
  mapSupportSessionContextDto,
} from "@/lib/partner/support-mode-client";

export {
  calculateSupportTimeRemaining,
  exitSupportModeSession,
  fetchSupportMemberActivity,
  fetchSupportModuleAccess,
  fetchSupportSessionContext,
  mapSupportMemberActivityItem,
  mapSupportSessionContextDto,
};

type Row = Record<string, unknown>;
type ManagementSession = {
  user: { displayName: string };
  memberships: Array<{ id?: string; role: string; ageGroupId: string | null; groupId: string | null; unitId: string | null }>;
  scopes: {
    isAppAdmin: boolean;
    ageGroupIds: string[];
    managedGroupIds: string[];
    managedUnitIds: string[];
    companionEnabled?: boolean;
    companionAgeGroupId?: string | null;
  };
};

async function api<T>(path: string, init?: RequestInit): Promise<T> {
  return partnerFetch<T>(path, init, { fallbackMessage: "The change could not be completed." });
}

const initials = (name: string) => name.split(/\s+/).slice(0, 2).map((part) => part[0]).join("").toUpperCase();

function stringIds(value: unknown, label: string): string[] {
  if (!Array.isArray(value) || value.some((item) => typeof item !== "string")) {
    throw new Error(`Administrator ${label} scope could not be verified.`);
  }
  return value;
}

export function managementViewerFromSession(
  me: ManagementSession,
  ageGroups: AgeGroupRecord[],
): ManagementSnapshot["viewer"] {
  const ageGroupIds = stringIds(me.scopes.ageGroupIds, "age group");
  const managedGroupIds = stringIds(me.scopes.managedGroupIds, "group");
  const managedUnitIds = stringIds(me.scopes.managedUnitIds, "unit");
  if (me.scopes.isAppAdmin) {
    return {
      name: me.user.displayName,
      role: "app_admin",
      scopeLabel: "All age groups",
      companionEnabled: me.scopes.companionEnabled === true,
      companionAgeGroupId: me.scopes.companionAgeGroupId ?? undefined,
    };
  }

  const groupMemberships = me.memberships
    .filter((membership) => membership.role === "group_leader" && membership.groupId !== null && managedGroupIds.includes(membership.groupId))
  const unitMemberships = me.memberships
    .filter((membership) => membership.role === "unit_leader" && membership.unitId !== null && managedUnitIds.includes(membership.unitId))
  if (groupMemberships.length + unitMemberships.length !== 1) {
    throw new Error("Administrator scope could not be verified.");
  }
  const selected = groupMemberships[0] ?? unitMemberships[0];
  if (!selected || !selected.ageGroupId) {
    throw new Error("Administrator scope could not be verified.");
  }
  const role = selected.role === "group_leader" ? "group_leader" : "unit_leader";
  const scopeAgeGroup = ageGroups.find((ageGroup) => ageGroup.id === selected.ageGroupId && ageGroupIds.includes(ageGroup.id));
  if (!scopeAgeGroup || scopeAgeGroup.archived) {
    throw new Error("Administrator scope could not be verified.");
  }
  return {
    name: me.user.displayName,
    role,
    scopeLabel: scopeAgeGroup.name,
    ageGroupId: scopeAgeGroup.id,
    companionEnabled: me.scopes.companionEnabled === true,
    companionAgeGroupId: me.scopes.companionAgeGroupId ?? undefined,
    groupId: selected.groupId ?? undefined,
    unitId: role === "unit_leader" ? selected.unitId ?? undefined : undefined,
  };
}

export type MemberSaveResult =
  | { kind: "complete" }
  | { kind: "partial"; placementError: unknown }
  | { kind: "partial_refresh_failed"; placementError: unknown; refreshError: unknown };

export async function beginManagementLoad(client: Pick<PartnerManagementClient, "load" | "loadCore" | "loadLegacy">): Promise<{
  core: ManagementCoreSnapshot;
  legacy: Promise<ManagementLegacySnapshot> | null;
}> {
  const core = client.loadCore ? await client.loadCore() : await client.load();
  return { core, legacy: client.loadLegacy ? client.loadLegacy(core) : null };
}

export async function saveMemberChanges({
  client,
  member,
  displayName,
  title,
  ageGroupId,
  groupId,
  unitId,
  placementChanged,
  refresh,
}: {
  client: Pick<PartnerManagementClient, "updateMember" | "moveMember">;
  member: MemberRecord;
  displayName: string;
  title: MemberTitle;
  ageGroupId: string;
  groupId: string;
  unitId?: string;
  placementChanged: boolean;
  refresh: () => Promise<unknown>;
}): Promise<MemberSaveResult> {
  await client.updateMember({ membershipId: member.membershipId, displayName, title });
  if (!placementChanged) return { kind: "complete" };
  try {
    await client.moveMember({ membershipId: member.membershipId, ageGroupId, groupId, unitId });
  } catch (placementError) {
    try {
      await refresh();
    } catch (refreshError) {
      return { kind: "partial_refresh_failed", placementError, refreshError };
    }
    return { kind: "partial", placementError };
  }
  return { kind: "complete" };
}

async function loadCoreSnapshot(): Promise<ManagementCoreSnapshot> {
    const [me, organization] = await Promise.all([
      api<ManagementSession>("/api/partner/me"),
      api<{ ageGroups: Row[] }>("/api/partner/organization?includeArchived=1"),
    ]);
    const ageGroups: AgeGroupRecord[] = organization.ageGroups.map((age) => ({
      id: String(age.id), name: String(age.name), memberCount: 0, archived: Boolean(age.archived),
      groups: ((age.groups as Row[]) ?? []).map((group) => ({
        id: String(group.id), name: String(group.name), memberCount: 0, archived: Boolean(group.archived),
        leaderName: ((group.leader as Row | null)?.displayName as string | undefined),
        leaderTitle: ((group.leader as Row | null)?.title as AgeGroupRecord["groups"][number]["leaderTitle"]),
        leaderAppointmentId: ((group.leader as Row | null)?.appointmentId as string | undefined),
        units: ((group.units as Row[]) ?? []).map((unit) => ({
          id: String(unit.id),
          name: String(unit.name),
          memberCount: 0,
          archived: Boolean(unit.archived),
          leaderName: ((unit.leader as Row | null)?.displayName as string | undefined),
          leaderTitle: ((unit.leader as Row | null)?.title as AgeGroupRecord["groups"][number]["units"][number]["leaderTitle"]),
          leaderAppointmentId: ((unit.leader as Row | null)?.appointmentId as string | undefined),
        })),
      })),
    }));
    const viewer = managementViewerFromSession(me, ageGroups);
    const scopedAgeGroups = me.scopes.isAppAdmin
      ? ageGroups
      : ageGroups
        .filter((age) => age.id === viewer.ageGroupId)
        .map((age) => ({
          ...age,
          groups: age.groups
            .filter((group) => viewer.role === "group_leader" ? group.id === viewer.groupId : group.units.some((unit) => unit.id === viewer.unitId))
            .map((group) => viewer.role === "unit_leader"
              ? { ...group, units: group.units.filter((unit) => unit.id === viewer.unitId) }
              : group),
        }));
    return { viewer, ageGroups: scopedAgeGroups };
}

async function loadLegacySnapshot(core: ManagementCoreSnapshot): Promise<ManagementLegacySnapshot> {
    const { viewer, ageGroups } = core;
    const memberScopes = viewer.role === "app_admin"
      ? ageGroups.map((age) => ({ age, query: "" }))
      : ageGroups.flatMap((age) => {
        if (viewer.role === "group_leader" && viewer.groupId) {
          return age.groups.some((group) => group.id === viewer.groupId)
            ? [{ age, query: `&groupId=${encodeURIComponent(viewer.groupId)}` }]
            : [];
        }
        if (viewer.role === "unit_leader" && viewer.unitId) {
          return age.groups.some((group) => group.units.some((unit) => unit.id === viewer.unitId))
            ? [{ age, query: `&unitId=${encodeURIComponent(viewer.unitId)}` }]
            : [];
        }
        return [];
      });
    let legacyDataUnavailable = false;
    const memberResponses = await Promise.all(memberScopes.map(async ({ age, query }) => {
      try {
        return await api<{ members: Row[] }>(
          `/api/partner/members?ageGroupId=${encodeURIComponent(age.id)}${query}&includeInactive=1&identity=selection`,
        );
      } catch {
        legacyDataUnavailable = true;
        return { members: [] };
      }
    }));
    const members: MemberRecord[] = memberResponses.flatMap((response, index) => response.members.map((member) => {
      const age = memberScopes[index].age;
      const group = member.group as Row;
      const unit = member.unit as Row | null;
      return { id: String(member.id), membershipId: String(member.membershipId), name: String(member.displayName), title: member.title as MemberRecord["title"], initials: initials(String(member.displayName)), ageGroupId: age.id, ageGroupName: age.name, groupId: String(group.id), groupName: String(group.name), unitId: unit ? String(unit.id) : undefined, unitName: unit ? String(unit.name) : undefined, role: member.role as MemberRecord["role"], globalRoles: (member.globalRoles as string[] | undefined) ?? [], scopedRoles: (member.scopedRoles as MemberRecord["scopedRoles"]) ?? [], status: member.status === "inactive" ? "inactive" as const : member.status === "pending" ? "pending" as const : "active" as const };
    }));
    const countedAgeGroups = ageGroups.map((age) => ({
      ...age,
      groups: age.groups.map((group) => ({
        ...group,
        units: group.units.map((unit) => ({ ...unit })),
      })),
    }));
    for (const age of countedAgeGroups) {
      const scoped = members.filter((member) => member.ageGroupId === age.id);
      age.memberCount = scoped.length;
      for (const group of age.groups) {
        const inGroup = scoped.filter((member) => member.groupId === group.id);
        group.memberCount = inGroup.length;
        for (const unit of group.units) unit.memberCount = inGroup.filter((member) => member.unitId === unit.id).length;
      }
    }
    const invitations: InviteRecord[] = [];
    return {
      ageGroups: countedAgeGroups,
      members,
      invitations,
      legacyDataUnavailable,
    };
}

export const partnerManagementClient: PartnerManagementClient = {
  async loadCore() {
    return loadCoreSnapshot();
  },
  async loadLegacy(core) {
    return loadLegacySnapshot(core);
  },
  async load() {
    const core = await loadCoreSnapshot();
    return { ...core, ...(await loadLegacySnapshot(core)) };
  },
  async previewArchive({ kind, id }) { return api<ArchivePreview>("/api/partner/organization/archive/preview", { method: "POST", body: JSON.stringify({ type: kind.replace("-", "_"), id }) }); },
  async archiveNode({ kind, id }) { await api("/api/partner/organization/archive", { method: "POST", body: JSON.stringify({ type: kind.replace("-", "_"), id }) }); },
  async restoreNode({ kind, id }) { await api("/api/partner/organization/restore", { method: "POST", body: JSON.stringify({ type: kind.replace("-", "_"), id }) }); },
  async createNode({ kind, name, ageGroupId, groupId }) { return api<{ id: string; name: string }>("/api/partner/organization", { method: "POST", body: JSON.stringify({ type: kind.replace("-", "_"), name, ageGroupId, groupId }) }); },
  async createNodes(input) {
    return api<
      | { type: "group"; groups: Array<{ id: string; name: string; units: Array<{ id: string; name: string }> }> }
      | { type: "unit"; units: Array<{ id: string; name: string }> }
    >("/api/partner/organization/bulk", {
      method: "POST",
      body: JSON.stringify(input.kind === "group"
        ? { type: "group", ageGroupId: input.ageGroupId, groups: input.groups }
        : { type: "unit", groupId: input.groupId, names: input.names }),
    });
  },
  async updateNode({ kind, id, name }) { await api("/api/partner/organization", { method: "PATCH", body: JSON.stringify({ type: kind.replace("-", "_"), id, name }) }); },
  async updateMember({ membershipId, displayName, title }) { await api(`/api/partner/members/${encodeURIComponent(String(membershipId))}`, { method: "PATCH", body: JSON.stringify({ displayName, title }) }); },
  async moveMember({ membershipId, ageGroupId, groupId, unitId }) { await api(`/api/partner/memberships/${encodeURIComponent(String(membershipId))}/placement`, { method: "PATCH", body: JSON.stringify({ ageGroupId, groupId, unitId }) }); },
  async appointLeader({ role, groupId, unitId, memberId, replaceCurrent }) { await api("/api/partner/leaders/appoint", { method: "POST", body: JSON.stringify({ role, groupId, unitId, memberId, replaceCurrent }) }); return { leaderName: "Assigned leader" }; },
  async endLeader(appointmentId) { await api(`/api/partner/leaders/${encodeURIComponent(appointmentId)}/end`, { method: "POST" }); },
};

export {
  parseTransferSearchParams,
  blockerExplanation,
  mapTransferItemActionLabel,
  mapTransferPolicyLabel,
  mapTransferPreviewViewModel,
  mapTransferReversalPreviewViewModel,
  transferPreviewPayload,
  transferApplyPayload,
  transferReversalPreviewPayload,
  transferReversalApplyPayload,
  generateIdempotencyKey,
  isStaleTransferResponse,
  stableStringHash,
  mutateTransferAndRefresh,
  type TransferParsedSearchParams,
  type TransferPreviewViewModel,
  type TransferReversalPreviewViewModel,
} from "./AccountTransferPanel";

export function mapSupportStartError(error: unknown): string {
  if (error instanceof PartnerHttpError) {
    if (error.status === 404) {
      return "Support mode is unavailable. The feature flag is turned off or this account was not found.";
    }
    if (error.status === 403) {
      if (error.code === "support_target_administrator") {
        return "Support mode cannot be opened for an administrator.";
      }
      return "You do not have permission to open support mode for this account.";
    }
    if (error.status === 409) {
      if (error.code === "stale_account") {
        return "The account changed. Refresh before trying again.";
      }
      if (error.code === "support_session_already_active") {
        return "End the open support session before starting another.";
      }
      if (error.code === "support_target_suspended" || error.code === "support_target_deactivated") {
        return "Support mode is not available for suspended or deactivated accounts.";
      }
      return "This support session could not be started due to a conflicting account state.";
    }
    if (error.status === 429) {
      if (error.code === "support_session_cooldown") {
        return "Please wait before starting another support session for this account.";
      }
      if (error.code === "support_session_rate_limit") {
        return "Support mode creation limit reached (maximum 5 sessions per 24 hours). Try again later.";
      }
      return "Too many requests. Please wait a moment before trying again.";
    }
    if (error.status === 400) {
      if (error.code === "support_target_self") {
        return "Support mode is for another member's account.";
      }
      return error.message || "Please check the input and try again.";
    }
    return error.message || "Support mode could not be started.";
  }
  if (error instanceof Error) {
    return error.message;
  }
  return "Support mode could not be started.";
}

export async function startSupportModeSession({
  accountId,
  expectedTargetRevision,
  reason,
  category,
  request = partnerFetch,
}: {
  accountId: string;
  expectedTargetRevision: number;
  reason: string;
  category: SupportReasonCategory;
  request?: typeof partnerFetch;
}): Promise<{ session: SupportSessionDto; subject: SupportSubjectSummary }> {
  try {
    return await request<{ session: SupportSessionDto; subject: SupportSubjectSummary }>(
      "/api/partner/admin/support-sessions/start",
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          accountId,
          expectedTargetRevision,
          reason,
          reasonCategory: category,
        }),
      },
      { fallbackMessage: "Support mode could not be started." },
    );
  } catch (error) {
    throw new Error(mapSupportStartError(error));
  }
}


export async function searchDirectoryAccounts(
  query: string,
  request: typeof partnerFetch = partnerFetch,
): Promise<readonly AdminAccountRecord[]> {
  const result = await request<{ accounts: readonly AdminAccountRecord[] }>(
    "/api/partner/admin/accounts/search",
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ query }),
    },
    { fallbackMessage: "Account search could not be completed." },
  );
  return result.accounts ?? [];
}

export async function fetchAdminAccountDetail(
  accountId: string,
  request: typeof partnerFetch = partnerFetch,
): Promise<AdminAccountRecord> {
  return request<AdminAccountRecord>(
    `/api/partner/admin/accounts/${encodeURIComponent(accountId)}`,
    { method: "GET" },
    { fallbackMessage: "Account details could not be loaded." },
  );
}

export { isStaleTransferResponse as isStaleOperationsResponse } from "./AccountTransferPanel";

export async function fetchAdminSystemStatus(
  request: typeof partnerFetch = partnerFetch,
): Promise<SystemStatusData> {
  return request<SystemStatusData>(
    "/api/partner/admin/system-status",
    { method: "GET" },
    { fallbackMessage: "System status could not be loaded." },
  );
}

export async function fetchAdminApps(
  request: typeof partnerFetch = partnerFetch,
): Promise<readonly AppStatusRecord[]> {
  return request<readonly AppStatusRecord[]>(
    "/api/partner/admin/apps",
    { method: "GET" },
    { fallbackMessage: "Member apps could not be loaded." },
  );
}

export async function fetchRoomsCoordinators(
  request: typeof partnerFetch = partnerFetch,
): Promise<{
  coordinators: readonly RoomsCoordinatorAppointment[];
  candidates?: readonly unknown[];
}> {
  return request<{
    coordinators: readonly RoomsCoordinatorAppointment[];
    candidates?: readonly unknown[];
  }>(
    "/api/rooms/coordinators",
    { method: "GET" },
    { fallbackMessage: "Room Coordinator details could not be loaded." },
  );
}

export async function fetchRoomsManagementSnapshot(
  date?: string,
  request: typeof partnerFetch = partnerFetch,
): Promise<RoomsManagementSnapshot> {
  const path = date ? `/api/rooms/manage?date=${encodeURIComponent(date)}` : "/api/rooms/manage";
  return request<RoomsManagementSnapshot>(
    path,
    { method: "GET" },
    { fallbackMessage: "Study Rooms day summary could not be loaded." },
  );
}
