"use client";

import {
  ArrowLeft,
  CalendarPlus,
  CheckCircle2,
  Columns3,
  DatabaseBackup,
  FileCheck2,
  LoaderCircle,
  Plus,
  RefreshCw,
  Save,
  Settings2,
  Trash2,
  Activity,
} from "lucide-react";
import { FormEvent, useMemo, useState } from "react";

import { partnerFetch } from "@/lib/partner/client-http";
import { WorshipAuthoringSection } from "@/components/worship/WorshipAuthoringSection";
import { lasVegasDate } from "@/lib/worship/service-calendar";
import type {
  WorshipDepartment,
  WorshipDutyRole,
} from "@/lib/worship/types";
import styles from "@/components/worship/design/worship-directions.module.css";

type RoleColumnPreview = {
  departmentId: string;
  expectedHeaderRevision: string;
  nextColumnNumber: number;
  currentHeaders: string[];
};

type GeneratedService = {
  id: string;
  serviceDate: string;
  slot: string;
  name: string;
  localStartTime: string;
  timeProfile: string;
  state: "draft";
};

type ServiceSheetPreview = {
  expectedRevision: string;
  rows: Array<{
    serviceId: string;
    serviceDate: string;
    serviceSlot: string;
    serviceName: string;
    localStartTime: string;
    version: number;
    sheetRow: number;
  }>;
};

type CanonicalImportPreview = {
  expectedRevision: string;
  serviceCount: number;
  assignmentCount: number;
  departmentCount: number;
  removedServiceCount: number;
  errors: Array<{ code: string; rowKey?: string; message: string }>;
  canApply: boolean;
};

type EntryRepairResolution =
  | { decision: "assign"; rosterEntryId: string }
  | { decision: "leave_empty"; reason: string };

type EntryRepairChoice = { id: string; displayName: string };

type EntryRepairMapping = {
  cellKey: string;
  sourceRowNumber: number;
  sourceColumnLabel: string;
  sourceColumnHeader: string;
  rawValue: string;
  normalizedValue: string;
  serviceDate: string;
  serviceSlot: string;
  serviceName: string;
  departmentName: string;
  roleName: string;
  position: number;
  status: "matched" | "unmatched";
  resolutionState: "not_needed" | "needs_resolution" | "resolved" | "leave_empty";
  rosterChoices: EntryRepairChoice[];
  currentAssignment: {
    id: string;
    rosterEntryId: string;
    displayName: string;
    state: string;
  } | null;
  proposedRosterEntryId: string | null;
  proposedDisplayName: string | null;
  proposedState: "published" | "empty" | null;
  resolution: EntryRepairResolution | null;
  blockingError: string | null;
};

type EntryRepairPreview = {
  sourceTab: "2026 Entry";
  month: "2026-08";
  expectedRevision: string;
  sourceRowCount: number;
  ignoredOutOfMonthRowCount: number;
  sourceCellCount: number;
  matchedCount: number;
  unmatchedCount: number;
  resolvedCount: number;
  leaveEmptyCount: number;
  departmentCount: number;
  serviceCount: number;
  mediaCellCount: number;
  mediaAssignmentCount: number;
  mediaEmpty: boolean;
  mappings: EntryRepairMapping[];
  errors: Array<{ code: string; message: string; cellKey?: string }>;
  canApply: boolean;
  resolutions: Record<string, EntryRepairResolution>;
};

type EntryRepairApplyResult = {
  applied: true;
  noOp: boolean;
  observedRevision: string;
  changedAssignmentCount: number;
  insertedAssignmentCount: number;
  updatedAssignmentCount: number;
  clearedAssignmentCount: number;
  unchangedAssignmentCount: number;
  publishBatchCount: number;
};

type UsageDay = {
  usageDate: string;
  opens: number;
  uniqueSignedInUsers: number;
  confirmations: number;
  calendarSetups: number;
  changeRequests: number;
};

type BackupReceiptStatus = {
  latest: {
    completedAt: string;
    verifiedAt: string;
    receivedAt: string;
    consumedAt: string | null;
    state: "fresh" | "stale" | "consumed";
    ageMinutes: number;
    availableForEntryRepair: boolean;
    counts: { tables: number; rows: number; skipped: number };
    encrypted: { bytes: number; sha256: string };
    offsite: { verified: true; encryptedFileCount: number };
  } | null;
};

type MergeRosterEntry = { id: string; displayName: string; userId: string | null; active: boolean };
type MergePreview = {
  departmentId: string;
  expectedRevision: string;
  previewToken: string;
  survivor: { id: string; displayName: string; accountLinked: boolean; assignmentCount: number; pastAssignmentCount: number };
  duplicate: { id: string; displayName: string; accountLinked: boolean; assignmentCount: number; pastAssignmentCount: number };
  sheetCells: Array<{ serviceDate: string; serviceName: string; beforeValue: string; afterValue: string }>;
};

type FirebaseUnresolvedName = {
  id: string;
  memberLabel: string;
  occurrenceCount: number;
  firstSourceSequence: number;
  lastSourceSequence: number;
  firstSeenAtMs: number;
  lastSeenAtMs: number;
};

type FirebaseReconciliationDepartment = {
  id: string;
  name: string;
  rosterEntries: { id: string; displayName: string }[];
};

type FirebaseMapping = {
  id: string;
  memberLabel: string;
  departmentId: string;
  departmentName: string;
  rosterEntryId: string;
  rosterDisplayName: string;
  createdAt: string;
};

type FirebaseMappingsResponse = {
  source: string;
  openUnresolvedCount: number;
  unresolved: FirebaseUnresolvedName[];
  departments: FirebaseReconciliationDepartment[];
  mappings: FirebaseMapping[];
};

type FirebaseMatchAllResult = {
  matched: number;
  alreadyMapped: number;
  unmatched: number;
  unmatchedLabels: string[];
  openUnresolvedCount: number;
};

function dateInput(value: Date): string {
  return lasVegasDate(value);
}

export function WorshipAdminPanel({
  departments,
  dutyRoles,
  onClose,
  authoringEnabled = false,
  actorId,
}: {
  departments: WorshipDepartment[];
  dutyRoles: WorshipDutyRole[];
  onClose: () => void;
  /** Scopes an authoring draft to this administrator. Without it the draft
      stays inert rather than falling back to an unscoped bucket. */
  actorId?: string;
  /** Section 8B: off until the server turns it on. Firebase remains the schedule authority until then. */
  authoringEnabled?: boolean;
}) {
  const today = useMemo(() => new Date(), []);
  const nextMonth = useMemo(
    () => new Date(today.getTime() + 35 * 24 * 60 * 60_000),
    [today],
  );
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  const [departmentName, setDepartmentName] = useState("");
  const [archiveDepartmentConfirmId, setArchiveDepartmentConfirmId] =
    useState("");
  const [deleteDepartmentConfirmId, setDeleteDepartmentConfirmId] =
    useState("");
  const [editingDepartmentId, setEditingDepartmentId] = useState("");
  const [editingDepartmentName, setEditingDepartmentName] = useState("");

  const [roleDepartmentId, setRoleDepartmentId] = useState(
    departments[0]?.id ?? "",
  );
  const [roleName, setRoleName] = useState("");
  const [positionsPerService, setPositionsPerService] = useState("1");
  const [isPresider, setIsPresider] = useState(false);
  const [rolePreview, setRolePreview] = useState<RoleColumnPreview | null>(null);
  const [editingRoleId, setEditingRoleId] = useState("");
  const [editingRoleName, setEditingRoleName] = useState("");
  const [archiveRoleConfirmId, setArchiveRoleConfirmId] = useState("");
  const [deleteRoleConfirmId, setDeleteRoleConfirmId] = useState("");

  const [startDate, setStartDate] = useState(dateInput(today));
  const [endDateExclusive, setEndDateExclusive] = useState(dateInput(nextMonth));
  const [trumpetsDate, setTrumpetsDate] = useState("");
  const [passoverDate, setPassoverDate] = useState("");
  const [specialName, setSpecialName] = useState("");
  const [specialDate, setSpecialDate] = useState("");
  const [specialTime, setSpecialTime] = useState("");
  const [generated, setGenerated] = useState<GeneratedService[]>([]);
  const [serviceSheetPreview, setServiceSheetPreview] =
    useState<ServiceSheetPreview | null>(null);
  const [importPreview, setImportPreview] =
    useState<CanonicalImportPreview | null>(null);
  const [entryRepairPreview, setEntryRepairPreview] =
    useState<EntryRepairPreview | null>(null);
  const [entryRepairResolutions, setEntryRepairResolutions] =
    useState<Record<string, EntryRepairResolution>>({});
  const [entryRepairDirty, setEntryRepairDirty] = useState(false);
  const [entryRepairResult, setEntryRepairResult] =
    useState<EntryRepairApplyResult | null>(null);
  const [usage, setUsage] = useState<UsageDay[]>([]);
  const [backupStatus, setBackupStatus] = useState<BackupReceiptStatus | null>(null);
  const [mergeDepartmentId, setMergeDepartmentId] = useState(departments[0]?.id ?? "");
  const [mergeRoster, setMergeRoster] = useState<MergeRosterEntry[]>([]);
  const [mergeSurvivorId, setMergeSurvivorId] = useState("");
  const [mergeDuplicateId, setMergeDuplicateId] = useState("");
  const [mergeReason, setMergeReason] = useState("");
  const [mergePreview, setMergePreview] = useState<MergePreview | null>(null);
  const [firebaseMappingsData, setFirebaseMappingsData] =
    useState<FirebaseMappingsResponse | null>(null);
  const [nameFilter, setNameFilter] = useState("");
  const [selectedUnresolvedLabel, setSelectedUnresolvedLabel] = useState("");
  const [resolveDepartmentId, setResolveDepartmentId] = useState("");
  const [resolveRosterEntryId, setResolveRosterEntryId] = useState("");
  const [resolveReason, setResolveReason] = useState("");
  const [revokeReasons, setRevokeReasons] = useState<Record<string, string>>({});

  function begin(actionMessage = "") {
    setBusy(true);
    setMessage(actionMessage);
    setError("");
  }

  function fail(reason: unknown, fallback: string) {
    setError(reason instanceof Error ? reason.message : fallback);
  }

  async function loadUsage() {
    begin();
    try {
      setUsage(await partnerFetch<UsageDay[]>("/api/worship/administration/usage"));
      setMessage("Anonymous Worship usage totals loaded.");
    } catch (reason) {
      fail(reason, "Usage totals could not be loaded.");
    } finally {
      setBusy(false);
    }
  }

  async function loadBackupStatus() {
    begin("Loading the latest Mac backup receipt...");
    setBackupStatus(null);
    try {
      setBackupStatus(await partnerFetch<BackupReceiptStatus>("/api/worship/administration/backup"));
      setMessage("Latest Mac backup receipt status loaded.");
    } catch (reason) {
      fail(reason, "The latest backup receipt status could not be loaded.");
    } finally {
      setBusy(false);
    }
  }

  async function loadMergeRoster() {
    if (!mergeDepartmentId) return;
    begin();
    setMergePreview(null);
    try {
      const roster = await partnerFetch<MergeRosterEntry[]>(
        `/api/worship/departments/${encodeURIComponent(mergeDepartmentId)}/roster`,
      );
      setMergeRoster(roster.filter((entry) => entry.active));
      setMergeSurvivorId(roster.find((entry) => entry.active)?.id ?? "");
      setMergeDuplicateId(roster.filter((entry) => entry.active)[1]?.id ?? "");
      setMessage("Roster loaded. Choose the survivor and duplicate carefully.");
    } catch (reason) {
      fail(reason, "The roster could not be loaded for merge review.");
    } finally {
      setBusy(false);
    }
  }

  async function previewRosterMerge() {
    begin();
    setMergePreview(null);
    try {
      setMergePreview(await partnerFetch<MergePreview>(
        "/api/worship/administration/roster-merge/preview",
        {
          method: "POST",
          body: JSON.stringify({ survivorId: mergeSurvivorId, duplicateId: mergeDuplicateId }),
        },
      ));
      setMessage("Merge preview is ready. Review account links, history, assignments, and every Sheet cell.");
    } catch (reason) {
      fail(reason, "The roster merge could not be previewed.");
    } finally {
      setBusy(false);
    }
  }

  async function applyRosterMerge() {
    if (!mergePreview) return;
    begin();
    try {
      await partnerFetch("/api/worship/administration/roster-merge", {
        method: "POST",
        body: JSON.stringify({
          survivorId: mergeSurvivorId,
          duplicateId: mergeDuplicateId,
          reason: mergeReason,
          expectedRevision: mergePreview.expectedRevision,
          previewToken: mergePreview.previewToken,
        }),
      });
      setMergePreview(null);
      setMergeReason("");
      await loadMergeRoster();
      setMessage("Roster entries merged after the canonical Sheet revision was verified.");
    } catch (reason) {
      fail(reason, "The guarded roster merge did not complete.");
    } finally {
      setBusy(false);
    }
  }

  async function createDepartment(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    begin();
    try {
      await partnerFetch("/api/worship/departments", {
        method: "POST",
        body: JSON.stringify({ name: departmentName }),
      });
      setDepartmentName("");
      setMessage("Department created. Refresh the app before configuring its roster.");
    } catch (reason) {
      fail(reason, "The department could not be created.");
    } finally {
      setBusy(false);
    }
  }

  async function renameDepartment(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!editingDepartmentId) return;
    begin();
    try {
      await partnerFetch(
        `/api/worship/departments/${encodeURIComponent(editingDepartmentId)}`,
        {
          method: "PATCH",
          body: JSON.stringify({ name: editingDepartmentName }),
        },
      );
      setEditingDepartmentId("");
      setEditingDepartmentName("");
      setMessage("Department renamed. Refresh to load the verified name.");
    } catch (reason) {
      fail(reason, "The department could not be renamed.");
    } finally {
      setBusy(false);
    }
  }

  async function archiveDepartment(departmentId: string) {
    begin();
    try {
      await partnerFetch(
        `/api/worship/departments/${encodeURIComponent(departmentId)}`,
        { method: "DELETE" },
      );
      setMessage("Department archived with its history preserved. Refresh to continue.");
      setArchiveDepartmentConfirmId("");
    } catch (reason) {
      fail(reason, "The department could not be archived.");
    } finally {
      setBusy(false);
    }
  }

  async function deleteDepartment(departmentId: string) {
    begin();
    try {
      await partnerFetch(
        `/api/worship/departments/${encodeURIComponent(departmentId)}?permanent=1`,
        { method: "DELETE" },
      );
      setDeleteDepartmentConfirmId("");
      setMessage("Unused department permanently deleted. Refresh to continue.");
    } catch (reason) {
      fail(
        reason,
        "This department could not be deleted. Used departments must be archived.",
      );
    } finally {
      setBusy(false);
    }
  }

  async function previewRoleColumn() {
    begin();
    setRolePreview(null);
    try {
      setRolePreview(
        await partnerFetch<RoleColumnPreview>(
          `/api/worship/duty-roles/preview?departmentId=${encodeURIComponent(roleDepartmentId)}`,
        ),
      );
      setMessage("Sheet column preview is ready. Confirm only if the department and role are correct.");
    } catch (reason) {
      fail(reason, "The Sheet column could not be previewed.");
    } finally {
      setBusy(false);
    }
  }

  async function createRole() {
    if (!rolePreview) return;
    begin();
    try {
      await partnerFetch("/api/worship/duty-roles", {
        method: "POST",
        body: JSON.stringify({
          departmentId: roleDepartmentId,
          name: roleName,
          positionsPerService: Number(positionsPerService),
          isPresider,
          sortOrder:
            dutyRoles.filter((role) => role.departmentId === roleDepartmentId)
              .length + 1,
          expectedHeaderRevision: rolePreview.expectedHeaderRevision,
        }),
      });
      setRoleName("");
      setPositionsPerService("1");
      setIsPresider(false);
      setRolePreview(null);
      setMessage("Role column created and verified in the Sheet. Refresh to load it.");
    } catch (reason) {
      fail(reason, "The role column could not be created.");
    } finally {
      setBusy(false);
    }
  }

  async function previewMasterSheet() {
    begin();
    setImportPreview(null);
    try {
      const result = await partnerFetch<CanonicalImportPreview>(
        "/api/worship/services/import-preview",
        { method: "POST", body: "{}" },
      );
      setImportPreview(result);
      setMessage(
        result.canApply
          ? "Master Sheet import preview is clean."
          : "Master Sheet import is blocked. Correct every listed issue first.",
      );
    } catch (reason) {
      fail(reason, "The master Sheet could not be previewed.");
    } finally {
      setBusy(false);
    }
  }

  async function previewEntryRepair() {
    begin();
    setEntryRepairResult(null);
    try {
      const result = await partnerFetch<EntryRepairPreview>(
        "/api/worship/services/entry-repair-preview",
        {
          method: "POST",
          body: JSON.stringify({
            month: "2026-08",
            resolutions: entryRepairResolutions,
          }),
        },
      );
      setEntryRepairPreview(result);
      setEntryRepairResolutions(result.resolutions);
      setEntryRepairDirty(false);
      setMessage(
        result.canApply
          ? "August Entry repair preview is clean and ready for the reviewed apply."
          : `August Entry preview is blocked with ${result.unmatchedCount - result.resolvedCount - result.leaveEmptyCount} unresolved decision${result.unmatchedCount - result.resolvedCount - result.leaveEmptyCount === 1 ? "" : "s"}.`,
      );
    } catch (reason) {
      fail(reason, "The August Entry tab could not be previewed.");
    } finally {
      setBusy(false);
    }
  }

  function setEntryRepairDecision(
    cellKey: string,
    decision: EntryRepairResolution | null,
  ) {
    setEntryRepairResolutions((current) => {
      const next = { ...current };
      if (decision) next[cellKey] = decision;
      else delete next[cellKey];
      return next;
    });
    setEntryRepairDirty(true);
    setEntryRepairResult(null);
  }

  async function applyEntryRepair() {
    if (!entryRepairPreview || entryRepairDirty || !entryRepairPreview.canApply) return;
    begin("Applying the reviewed August assignments…");
    setEntryRepairResult(null);
    try {
      const result = await partnerFetch<EntryRepairApplyResult>(
        "/api/worship/services/entry-repair",
        {
          method: "POST",
          body: JSON.stringify({
            month: "2026-08",
            expectedRevision: entryRepairPreview.expectedRevision,
            resolutions: entryRepairResolutions,
          }),
        },
      );
      setEntryRepairResult(result);
      setMessage(
        result.noOp
          ? "The August Entry repair was already applied; the idempotent re-run made no database changes."
          : `August Entry repair applied: ${result.changedAssignmentCount} assignment changes in ${result.publishBatchCount} verified batch${result.publishBatchCount === 1 ? "" : "es"}.`,
      );
      const refreshed = await partnerFetch<EntryRepairPreview>(
        "/api/worship/services/entry-repair-preview",
        {
          method: "POST",
          body: JSON.stringify({
            month: "2026-08",
            resolutions: entryRepairResolutions,
          }),
        },
      );
      setEntryRepairPreview(refreshed);
      setEntryRepairResolutions(refreshed.resolutions);
      setEntryRepairDirty(false);
    } catch (reason) {
      fail(reason, "The August Entry repair was not applied.");
    } finally {
      setBusy(false);
    }
  }

  async function updateRole(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!editingRoleId || !importPreview) return;
    const role = dutyRoles.find((candidate) => candidate.id === editingRoleId);
    if (!role) return;
    begin();
    try {
      await partnerFetch(
        `/api/worship/duty-roles/${encodeURIComponent(editingRoleId)}`,
        {
          method: "PATCH",
          body: JSON.stringify({
            name: editingRoleName,
            positionsPerService: role.positionsPerService,
            isPresider: role.isPresider,
            sortOrder: role.sortOrder,
            expectedSheetRevision: importPreview.expectedRevision,
          }),
        },
      );
      setEditingRoleId("");
      setEditingRoleName("");
      setImportPreview(null);
      setArchiveRoleConfirmId("");
      setMessage("Role renamed in the Sheet and app. Refresh to load it.");
    } catch (reason) {
      fail(reason, "The role could not be renamed.");
    } finally {
      setBusy(false);
    }
  }

  async function archiveRole(roleId: string) {
    if (!importPreview) return;
    begin();
    try {
      await partnerFetch(
        `/api/worship/duty-roles/${encodeURIComponent(roleId)}?expectedSheetRevision=${encodeURIComponent(importPreview.expectedRevision)}`,
        { method: "DELETE" },
      );
      setImportPreview(null);
      setMessage("Role archived in the Sheet and app with its history preserved. Refresh to continue.");
    } catch (reason) {
      fail(reason, "The role could not be archived.");
    } finally {
      setBusy(false);
    }
  }

  async function deleteRole(roleId: string) {
    if (!importPreview) return;
    begin();
    try {
      await partnerFetch(
        `/api/worship/duty-roles/${encodeURIComponent(roleId)}?permanent=1&expectedSheetRevision=${encodeURIComponent(importPreview.expectedRevision)}`,
        { method: "DELETE" },
      );
      setImportPreview(null);
      setDeleteRoleConfirmId("");
      setMessage("Unused role and its empty Sheet metadata were permanently deleted.");
    } catch (reason) {
      fail(
        reason,
        "This role could not be deleted. Used roles must be archived.",
      );
    } finally {
      setBusy(false);
    }
  }

  async function generateServices(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    begin();
    setGenerated([]);
    setServiceSheetPreview(null);
    try {
      const result = await partnerFetch<{
        created: GeneratedService[];
        skipped: Array<Record<string, unknown>>;
      }>("/api/worship/services/generate", {
        method: "POST",
        body: JSON.stringify({
          startDate,
          endDateExclusive,
          seasonalWindows:
            trumpetsDate && passoverDate
              ? [{ trumpetsDate, passoverDate }]
              : undefined,
          specialServices:
            specialName && specialDate && specialTime
              ? [
                  {
                    name: specialName,
                    serviceDate: specialDate,
                    localStartTime: specialTime,
                  },
                ]
              : [],
        }),
      });
      setGenerated(result.created);
      setMessage(
        `${result.created.length} service drafts created; ${result.skipped.length} existing services skipped.`,
      );
    } catch (reason) {
      fail(reason, "Service drafts could not be generated.");
    } finally {
      setBusy(false);
    }
  }

  async function previewGeneratedRows() {
    begin();
    setServiceSheetPreview(null);
    try {
      setServiceSheetPreview(
        await partnerFetch<ServiceSheetPreview>(
          "/api/worship/services/sheet-preview",
          {
            method: "POST",
            body: JSON.stringify({
              serviceIds: generated.map((service) => service.id),
            }),
          },
        ),
      );
      setMessage("Generated Sheet rows are ready for final review.");
    } catch (reason) {
      fail(reason, "Generated Sheet rows could not be previewed.");
    } finally {
      setBusy(false);
    }
  }

  async function writeGeneratedRows() {
    if (!serviceSheetPreview) return;
    begin();
    try {
      await partnerFetch("/api/worship/services/sheet-write", {
        method: "POST",
        body: JSON.stringify({
          expectedRevision: serviceSheetPreview.expectedRevision,
          serviceIds: serviceSheetPreview.rows.map((row) => row.serviceId),
          reviewedVersions: serviceSheetPreview.rows.map((row) => ({
            serviceId: row.serviceId,
            version: row.version,
          })),
        }),
      });
      setGenerated([]);
      setServiceSheetPreview(null);
      setMessage("Generated service rows were written and verified in the master Sheet.");
    } catch (reason) {
      fail(reason, "Generated service rows could not be written.");
    } finally {
      setBusy(false);
    }
  }

  async function applyMasterSheetImport() {
    if (!importPreview?.canApply) return;
    begin();
    try {
      await partnerFetch("/api/worship/services/import", {
        method: "POST",
        body: JSON.stringify({
          expectedRevision: importPreview.expectedRevision,
        }),
      });
      setImportPreview(null);
      setMessage("Master Sheet import applied at the exact reviewed revision. Refresh to see it.");
    } catch (reason) {
      fail(reason, "The master Sheet import could not be applied.");
    } finally {
      setBusy(false);
    }
  }

  const selectedDepartment = firebaseMappingsData?.departments.find(
    (department) => department.id === resolveDepartmentId,
  );

  const filteredUnresolved = useMemo(() => {
    if (!firebaseMappingsData?.unresolved) return [];
    const query = nameFilter.trim().toLowerCase();
    if (!query) return firebaseMappingsData.unresolved;
    return firebaseMappingsData.unresolved.filter((item) =>
      item.memberLabel.toLowerCase().includes(query),
    );
  }, [firebaseMappingsData, nameFilter]);

  async function matchFirebaseNamesToRoster() {
    begin("Matching names to the roster...");
    try {
      const result = await partnerFetch<FirebaseMatchAllResult>(
        "/api/worship/administration/firebase-mappings",
        { method: "POST", body: JSON.stringify({ action: "match_all" }) },
      );
      setMessage(
        `${result.matched} matched, ${result.alreadyMapped} already mapped, ${result.unmatched} found no roster entry.`,
      );
      const updated = await partnerFetch<FirebaseMappingsResponse>(
        "/api/worship/administration/firebase-mappings",
      );
      setFirebaseMappingsData(updated);
    } catch (reason) {
      fail(reason, "Names could not be matched to the roster.");
    } finally {
      setBusy(false);
    }
  }

  async function loadFirebaseMappings() {
    begin("Loading unresolved Firebase names...");
    try {
      const data = await partnerFetch<FirebaseMappingsResponse>(
        "/api/worship/administration/firebase-mappings",
      );
      setFirebaseMappingsData(data);
      setMessage("Firebase names and mappings loaded.");
    } catch (reason) {
      fail(reason, "Firebase names and mappings could not be loaded.");
    } finally {
      setBusy(false);
    }
  }

  async function resolveFirebaseName() {
    if (!selectedUnresolvedLabel || !resolveDepartmentId || !resolveRosterEntryId) {
      return;
    }
    begin("Resolving Firebase name mapping...");
    try {
      const payload: {
        action: "resolve";
        memberLabel: string;
        departmentId: string;
        rosterEntryId: string;
        reason?: string;
      } = {
        action: "resolve",
        memberLabel: selectedUnresolvedLabel,
        departmentId: resolveDepartmentId,
        rosterEntryId: resolveRosterEntryId,
      };
      if (resolveReason.trim()) {
        payload.reason = resolveReason.trim();
      }
      await partnerFetch("/api/worship/administration/firebase-mappings", {
        method: "POST",
        body: JSON.stringify(payload),
      });
      setSelectedUnresolvedLabel("");
      setResolveDepartmentId("");
      setResolveRosterEntryId("");
      setResolveReason("");
      const updated = await partnerFetch<FirebaseMappingsResponse>(
        "/api/worship/administration/firebase-mappings",
      );
      setFirebaseMappingsData(updated);
      setMessage("Firebase name mapping resolved.");
    } catch (reason) {
      fail(reason, "The Firebase name could not be resolved.");
    } finally {
      setBusy(false);
    }
  }

  async function revokeFirebaseMapping(mappingId: string, reason: string) {
    if (!reason.trim()) {
      return;
    }
    begin("Revoking Firebase name mapping...");
    try {
      await partnerFetch("/api/worship/administration/firebase-mappings", {
        method: "POST",
        body: JSON.stringify({
          action: "revoke",
          mappingId,
          reason: reason.trim(),
        }),
      });
      setRevokeReasons((prev) => {
        const next = { ...prev };
        delete next[mappingId];
        return next;
      });
      const updated = await partnerFetch<FirebaseMappingsResponse>(
        "/api/worship/administration/firebase-mappings",
      );
      setFirebaseMappingsData(updated);
      setMessage("Firebase name mapping revoked.");
    } catch (reason) {
      fail(reason, "The Firebase name mapping could not be revoked.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className={styles.toolWorkspace} data-worship-admin-root="">
      <header className={styles.toolHeader}>
        <button type="button" onClick={onClose}>
          <ArrowLeft aria-hidden="true" />
          Services
        </button>
        <div>
          <p>Administrator · master schedule controls</p>
          <h2>Build the structure before coordinators assign.</h2>
          <span>
            Department changes stay in the app. Role and service changes use
            reviewed Sheet revisions and verify every authorized write.
          </span>
        </div>
        <Settings2 aria-hidden="true" />
      </header>

      {error ? (
        <p role="alert" className={styles.toolError}>
          {error}
        </p>
      ) : null}
      {message ? (
        <p role="status" className={styles.toolSuccess}>
          <CheckCircle2 aria-hidden="true" />
          {message}
        </p>
      ) : null}

      <div className={styles.toolColumns}>
        <section className={styles.toolCard}>
          <p>Departments</p>
          <h3>Create, rename, or archive</h3>
          <form className={styles.toolForm} onSubmit={createDepartment}>
            <label>
              New department name
              <input
                required
                minLength={2}
                maxLength={80}
                value={departmentName}
                onChange={(event) => setDepartmentName(event.target.value)}
              />
            </label>
            <button type="submit" disabled={busy}>
              <Plus aria-hidden="true" />
              Create department
            </button>
          </form>
          <div className={styles.rosterEditorList}>
            {departments.map((department) => (
              <article key={department.id}>
                <span>{department.sortOrder + 1}</span>
                <div>
                  <strong>{department.name}</strong>
                  <small>{department.rosterRevision} roster revision</small>
                </div>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => {
                    setEditingDepartmentId(department.id);
                    setEditingDepartmentName(department.name);
                  }}
                >
                  Rename
                </button>
                <button
                  type="button"
                  disabled={busy}
                  className={
                    deleteDepartmentConfirmId === department.id
                      ? styles.dangerButton
                      : undefined
                  }
                  onClick={() => {
                    if (deleteDepartmentConfirmId === department.id) {
                      void deleteDepartment(department.id);
                    } else {
                      setDeleteDepartmentConfirmId(department.id);
                    }
                  }}
                >
                  {deleteDepartmentConfirmId === department.id
                    ? "Confirm permanent delete"
                    : "Delete if unused"}
                </button>
                <button
                  type="button"
                  disabled={busy}
                  className={
                    archiveDepartmentConfirmId === department.id
                      ? styles.dangerButton
                      : undefined
                  }
                  onClick={() => {
                    if (archiveDepartmentConfirmId === department.id) {
                      void archiveDepartment(department.id);
                    } else {
                      setArchiveDepartmentConfirmId(department.id);
                    }
                  }}
                >
                  {archiveDepartmentConfirmId === department.id
                    ? "Confirm archive"
                    : "Archive"}
                </button>
              </article>
            ))}
          </div>
          {editingDepartmentId ? (
            <form className={styles.toolForm} onSubmit={renameDepartment}>
              <label>
                Updated department name
                <input
                  required
                  value={editingDepartmentName}
                  onChange={(event) => setEditingDepartmentName(event.target.value)}
                />
              </label>
              <div className={styles.toolActions}>
                <button type="submit" disabled={busy}>
                  <Save aria-hidden="true" />
                  Save department name
                </button>
                <button type="button" onClick={() => setEditingDepartmentId("")}>
                  Cancel
                </button>
              </div>
            </form>
          ) : null}
        </section>

        <section className={styles.toolCard}>
          <p>Duty roles</p>
          <h3>Preview the next protected Sheet column</h3>
          <div className={styles.toolForm}>
            <label>
              Department
              <select
                value={roleDepartmentId}
                onChange={(event) => {
                  setRoleDepartmentId(event.target.value);
                  setRolePreview(null);
                }}
              >
                {departments.map((department) => (
                  <option key={department.id} value={department.id}>
                    {department.name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Role name
              <input
                required
                minLength={2}
                maxLength={80}
                value={roleName}
                onChange={(event) => {
                  setRoleName(event.target.value);
                  setRolePreview(null);
                }}
              />
            </label>
            <label>
              Positions per service
              <input
                type="number"
                min={1}
                max={20}
                value={positionsPerService}
                onChange={(event) => setPositionsPerService(event.target.value)}
              />
            </label>
            <label className={styles.radioChoice}>
              <input
                type="checkbox"
                checked={isPresider}
                onChange={(event) => setIsPresider(event.target.checked)}
              />
              <span>
                <strong>Presider role</strong>
                <small>This role owns the service song plan.</small>
              </span>
            </label>
            {!rolePreview ? (
              <button
                type="button"
                disabled={busy || !roleDepartmentId || roleName.trim().length < 2}
                onClick={() => void previewRoleColumn()}
              >
                <Columns3 aria-hidden="true" />
                Preview Sheet column
              </button>
            ) : (
              <>
                <p className={styles.securityNote}>
                  Column {rolePreview.nextColumnNumber} · protected metadata will
                  preserve the role identity through future renames.
                </p>
                <button type="button" disabled={busy} onClick={() => void createRole()}>
                  <FileCheck2 aria-hidden="true" />
                  Confirm and create role column
                </button>
              </>
            )}
          </div>
        </section>

        <section className={`${styles.toolCard} ${styles.fullWidthCard}`}>
          <p>Existing duty roles</p>
          <h3>Renames and archives require a fresh Sheet revision</h3>
          <div className={styles.toolActions}>
            <button type="button" disabled={busy} onClick={() => void previewMasterSheet()}>
              <RefreshCw aria-hidden="true" />
              Preview current master Sheet
            </button>
          </div>
          <div className={styles.rosterEditorList}>
            {dutyRoles.map((role) => (
              <article key={role.id}>
                <span>{role.sortOrder + 1}</span>
                <div>
                  <strong>{role.name}</strong>
                  <small>
                    {departments.find((department) => department.id === role.departmentId)?.name ??
                      "Department"} · {role.positionsPerService} position
                    {role.positionsPerService === 1 ? "" : "s"}
                  </small>
                </div>
                <button
                  type="button"
                  disabled={busy || !importPreview}
                  onClick={() => {
                    setEditingRoleId(role.id);
                    setEditingRoleName(role.name);
                  }}
                >
                  Rename
                </button>
                <button
                  type="button"
                  disabled={busy || !importPreview}
                  className={
                    archiveRoleConfirmId === role.id
                      ? styles.dangerButton
                      : undefined
                  }
                  onClick={() => {
                    if (archiveRoleConfirmId === role.id) {
                      void archiveRole(role.id);
                    } else {
                      setArchiveRoleConfirmId(role.id);
                    }
                  }}
                >
                  <Trash2 aria-hidden="true" />
                  {archiveRoleConfirmId === role.id ? "Confirm archive" : "Archive"}
                </button>
                <button
                  type="button"
                  disabled={busy || !importPreview}
                  className={
                    deleteRoleConfirmId === role.id
                      ? styles.dangerButton
                      : undefined
                  }
                  onClick={() => {
                    if (deleteRoleConfirmId === role.id) {
                      void deleteRole(role.id);
                    } else {
                      setDeleteRoleConfirmId(role.id);
                    }
                  }}
                >
                  {deleteRoleConfirmId === role.id
                    ? "Confirm permanent delete"
                    : "Delete if unused"}
                </button>
              </article>
            ))}
          </div>
          {editingRoleId ? (
            <form className={styles.toolForm} onSubmit={updateRole}>
              <label>
                Updated role name
                <input
                  required
                  value={editingRoleName}
                  onChange={(event) => setEditingRoleName(event.target.value)}
                />
              </label>
              <button type="submit" disabled={busy || !importPreview}>
                <Save aria-hidden="true" />
                Rename role in Sheet and app
              </button>
            </form>
          ) : null}
        </section>

        <section className={`${styles.toolCard} ${styles.fullWidthCard}`}>
          <p>Standard and special services</p>
          <h3>Generate drafts, then review every Sheet row</h3>
          <form className={styles.toolForm} onSubmit={generateServices}>
            <div className={styles.inlineFields}>
              <label>
                Start date
                <input
                  type="date"
                  required
                  value={startDate}
                  onChange={(event) => setStartDate(event.target.value)}
                />
              </label>
              <label>
                End date (not included)
                <input
                  type="date"
                  required
                  value={endDateExclusive}
                  onChange={(event) => setEndDateExclusive(event.target.value)}
                />
              </label>
              <label>
                Trumpets date
                <input
                  type="date"
                  value={trumpetsDate}
                  onChange={(event) => setTrumpetsDate(event.target.value)}
                />
              </label>
              <label>
                Passover date
                <input
                  type="date"
                  value={passoverDate}
                  onChange={(event) => setPassoverDate(event.target.value)}
                />
              </label>
            </div>
            <p className={styles.securityNote}>
              Trumpets through the day before Passover uses 7:30 PM Tuesday and
              10:00 AM, 2:30 PM, and 7:30 PM Saturday. Normal times resume on
              Passover.
            </p>
            <div className={styles.inlineFields}>
              <label>
                Special service name (optional)
                <input
                  value={specialName}
                  onChange={(event) => setSpecialName(event.target.value)}
                />
              </label>
              <label>
                Special service date
                <input
                  type="date"
                  value={specialDate}
                  onChange={(event) => setSpecialDate(event.target.value)}
                />
              </label>
              <label>
                Special service time
                <input
                  type="time"
                  value={specialTime}
                  onChange={(event) => setSpecialTime(event.target.value)}
                />
              </label>
            </div>
            <button
              type="submit"
              disabled={
                busy ||
                endDateExclusive <= startDate ||
                Boolean(trumpetsDate) !== Boolean(passoverDate) ||
                [specialName, specialDate, specialTime].filter(Boolean).length % 3 !== 0
              }
            >
              <CalendarPlus aria-hidden="true" />
              Generate service drafts
            </button>
          </form>

          {generated.length ? (
            <div className={styles.rosterEditorList}>
              {generated.map((service) => (
                <article key={service.id}>
                  <span>{service.slot === "special" ? "SP" : "SV"}</span>
                  <div>
                    <strong>{service.serviceDate} · {service.name}</strong>
                    <small>{service.localStartTime} · {service.timeProfile}</small>
                  </div>
                </article>
              ))}
            </div>
          ) : null}
          {generated.length && !serviceSheetPreview ? (
            <button
              type="button"
              className={styles.primaryButton}
              disabled={busy}
              onClick={() => void previewGeneratedRows()}
            >
              Preview {generated.length} Sheet rows
            </button>
          ) : null}
          {serviceSheetPreview ? (
            <div className={styles.toolActions}>
              <button type="button" disabled={busy} onClick={() => void writeGeneratedRows()}>
                <FileCheck2 aria-hidden="true" />
                Write and verify {serviceSheetPreview.rows.length} Sheet rows
              </button>
              <button type="button" onClick={() => setServiceSheetPreview(null)}>
                Refresh preview
              </button>
            </div>
          ) : null}
        </section>

        <section className={`${styles.toolCard} ${styles.fullWidthCard}`}>
          <p>Month-bounded human-grid repair</p>
          <h3>2026 Entry · August 2026</h3>
          <p className={styles.securityNote}>
            Read-only source: the human-maintained 2026 Entry tab is never written.
            Review every August mapping below; unmatched cells need an explicit
            same-department owner or a reason to leave the slot empty. Media must
            remain empty.
          </p>
          <div className={styles.toolActions}>
            <button type="button" disabled={busy} onClick={() => void previewEntryRepair()}>
              {busy ? <LoaderCircle className={styles.spinner} aria-hidden="true" /> : <RefreshCw aria-hidden="true" />}
              {entryRepairPreview ? "Revalidate August mappings" : "Preview August mappings"}
            </button>
            {entryRepairPreview?.canApply ? (
              <button
                type="button"
                disabled={busy || entryRepairDirty}
                onClick={() => void applyEntryRepair()}
              >
                <FileCheck2 aria-hidden="true" />
                Apply reviewed August repair
              </button>
            ) : null}
          </div>
          {entryRepairPreview ? (
            <>
              <div className={styles.reviewFacts}>
                <span>{entryRepairPreview.sourceCellCount} source cells</span>
                <span>{entryRepairPreview.matchedCount} exact matches</span>
                <span>{entryRepairPreview.unmatchedCount} unmatched</span>
                <span>{entryRepairPreview.resolvedCount + entryRepairPreview.leaveEmptyCount} explicit decisions</span>
                <span>{entryRepairPreview.serviceCount} August services</span>
                <span>{entryRepairPreview.mediaEmpty ? "Media empty" : "Media blocked"}</span>
              </div>
              <p className={styles.securityNote}>
                Revision {entryRepairPreview.expectedRevision} · source rows {entryRepairPreview.sourceRowCount} · out-of-month rows ignored {entryRepairPreview.ignoredOutOfMonthRowCount}
                {entryRepairDirty ? " · decisions changed, revalidate before applying" : ""}
              </p>
              {entryRepairResult ? (
                <div className={styles.reviewFacts} role="status">
                  <span>{entryRepairResult.noOp ? "Idempotent no-op" : "Applied"}</span>
                  <span>{entryRepairResult.changedAssignmentCount} changed</span>
                  <span>{entryRepairResult.publishBatchCount} verified batches</span>
                </div>
              ) : null}
              {entryRepairPreview.errors.length ? (
                <ul className={styles.csvErrors}>
                  {entryRepairPreview.errors.map((item, index) => (
                    <li key={`${item.code}:${item.cellKey ?? index}`}>
                      {item.message}
                    </li>
                  ))}
                </ul>
              ) : null}
              <div className={styles.entryRepairTableWrap} role="region" aria-label="All August 2026 Entry mappings" tabIndex={0}>
                <table className={styles.entryRepairTable}>
                  <caption>All {entryRepairPreview.sourceCellCount} non-empty August app-duty cells</caption>
                  <thead>
                    <tr>
                      <th scope="col">Source</th>
                      <th scope="col">Service</th>
                      <th scope="col">Department / duty</th>
                      <th scope="col">Source value</th>
                      <th scope="col">Current app value</th>
                      <th scope="col">Proposed value</th>
                      <th scope="col">Explicit decision</th>
                    </tr>
                  </thead>
                  <tbody>
                    {entryRepairPreview.mappings.map((mapping) => {
                      const decision = entryRepairResolutions[mapping.cellKey];
                      return (
                        <tr key={mapping.cellKey}>
                          <td>{mapping.sourceColumnLabel}{mapping.sourceRowNumber}</td>
                          <td>{mapping.serviceDate.slice(5)} · {mapping.serviceSlot.replaceAll("_", " ")}</td>
                          <td>{mapping.departmentName}<br /><small>{mapping.roleName} · position {mapping.position}</small></td>
                          <td>{mapping.rawValue}</td>
                          <td>{mapping.currentAssignment?.displayName ?? "Empty"}{mapping.currentAssignment?.state === "change_requested" ? " · pending" : ""}</td>
                          <td>{mapping.proposedDisplayName ?? (mapping.proposedState === "empty" ? "Leave empty" : "Awaiting decision")}</td>
                          <td>
                            {mapping.status === "matched" ? (
                              <span className={styles.entryRepairMatch}>Exact same-department match</span>
                            ) : (
                              <div className={styles.entryRepairDecision}>
                                <label>
                                  <span className={styles.visuallyHidden}>Decision for {mapping.rawValue} at {mapping.sourceColumnLabel}{mapping.sourceRowNumber}</span>
                                  <select
                                    value={decision?.decision === "leave_empty" ? "__leave_empty__" : decision?.decision === "assign" ? decision.rosterEntryId : ""}
                                    onChange={(event) => {
                                      const value = event.target.value;
                                      if (value === "__leave_empty__") {
                                        setEntryRepairDecision(mapping.cellKey, {
                                          decision: "leave_empty",
                                          reason: decision?.decision === "leave_empty" ? decision.reason : "",
                                        });
                                      } else if (value) {
                                        setEntryRepairDecision(mapping.cellKey, { decision: "assign", rosterEntryId: value });
                                      } else {
                                        setEntryRepairDecision(mapping.cellKey, null);
                                      }
                                    }}
                                  >
                                    <option value="">Choose an explicit decision</option>
                                    {mapping.rosterChoices.map((choice) => (
                                      <option key={choice.id} value={choice.id}>{choice.displayName}</option>
                                    ))}
                                    <option value="__leave_empty__">Leave empty: reason required</option>
                                  </select>
                                </label>
                                {decision?.decision === "leave_empty" ? (
                                  <label>
                                    <span className={styles.visuallyHidden}>Reason for leaving {mapping.rawValue} empty</span>
                                    <input
                                      value={decision.reason}
                                      minLength={4}
                                      maxLength={500}
                                      placeholder="Required reason"
                                      onChange={(event) => setEntryRepairDecision(mapping.cellKey, { decision: "leave_empty", reason: event.target.value })}
                                    />
                                  </label>
                                ) : null}
                              </div>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </>
          ) : null}
        </section>

        <section className={`${styles.toolCard} ${styles.fullWidthCard}`}>
          <p>Canonical master Sheet import</p>
          <h3>Preview the whole revision before applying it</h3>
          <div className={styles.toolActions}>
            <button type="button" disabled={busy} onClick={() => void previewMasterSheet()}>
              {busy ? (
                <LoaderCircle className={styles.spinner} aria-hidden="true" />
              ) : (
                <RefreshCw aria-hidden="true" />
              )}
              Preview master Sheet import
            </button>
            {importPreview?.canApply ? (
              <button type="button" disabled={busy} onClick={() => void applyMasterSheetImport()}>
                <FileCheck2 aria-hidden="true" />
                Apply exact reviewed revision
              </button>
            ) : null}
          </div>
          {importPreview ? (
            <div className={styles.reviewFacts}>
              <span>{importPreview.serviceCount} services</span>
              <span>{importPreview.assignmentCount} assignments</span>
              <span>{importPreview.departmentCount} departments</span>
              <span>{importPreview.removedServiceCount} removals</span>
            </div>
          ) : null}
          {importPreview?.errors.length ? (
            <ul className={styles.csvErrors}>
              {importPreview.errors.map((item, index) => (
                <li key={`${item.code}:${item.rowKey ?? index}`}>
                  {item.message}
                </li>
              ))}
            </ul>
          ) : null}
        </section>

        <section className={`${styles.toolCard} ${styles.fullWidthCard}`}>
          <p>Guarded roster merge</p>
          <h3>Patch the canonical Sheet before combining two entries</h3>
          <div className={styles.inlineFields}>
            <label>
              Department
              <select value={mergeDepartmentId} onChange={(event) => {
                setMergeDepartmentId(event.target.value);
                setMergeRoster([]);
                setMergePreview(null);
              }}>
                {departments.map((department) => <option key={department.id} value={department.id}>{department.name}</option>)}
              </select>
            </label>
            <button type="button" disabled={busy || !mergeDepartmentId} onClick={() => void loadMergeRoster()}>
              Load department roster
            </button>
          </div>
          {mergeRoster.length ? (
            <div className={styles.toolForm}>
              <label>
                Survivor
                <select value={mergeSurvivorId} onChange={(event) => { setMergeSurvivorId(event.target.value); setMergePreview(null); }}>
                  {mergeRoster.map((entry) => <option key={entry.id} value={entry.id}>{entry.displayName}{entry.userId ? " · linked" : ""}</option>)}
                </select>
              </label>
              <label>
                Duplicate to archive
                <select value={mergeDuplicateId} onChange={(event) => { setMergeDuplicateId(event.target.value); setMergePreview(null); }}>
                  {mergeRoster.map((entry) => <option key={entry.id} value={entry.id}>{entry.displayName}{entry.userId ? " · linked" : ""}</option>)}
                </select>
              </label>
              <button type="button" disabled={busy || !mergeSurvivorId || !mergeDuplicateId || mergeSurvivorId === mergeDuplicateId} onClick={() => void previewRosterMerge()}>
                Preview assignments, history, links, and Sheet cells
              </button>
            </div>
          ) : null}
          {mergePreview ? (
            <div className={styles.toolForm}>
              <div className={styles.reviewFacts}>
                <span>Keep {mergePreview.survivor.displayName} · {mergePreview.survivor.assignmentCount} assignments · {mergePreview.survivor.pastAssignmentCount} past · {mergePreview.survivor.accountLinked ? "linked" : "unlinked"}</span>
                <span>Archive {mergePreview.duplicate.displayName} · {mergePreview.duplicate.assignmentCount} assignments · {mergePreview.duplicate.pastAssignmentCount} past · {mergePreview.duplicate.accountLinked ? "linked" : "unlinked"}</span>
                <span>{mergePreview.sheetCells.length} canonical Sheet cells change</span>
              </div>
              {mergePreview.sheetCells.map((cell) => (
                <div key={`${cell.serviceDate}:${cell.beforeValue}`} className={styles.reviewLedger}>
                  <span>{cell.serviceDate} · {cell.serviceName}</span>
                  <span>{cell.beforeValue} → {cell.afterValue}</span>
                </div>
              ))}
              <label>
                Required merge reason
                <textarea required minLength={4} maxLength={500} value={mergeReason} onChange={(event) => setMergeReason(event.target.value)} />
              </label>
              <button type="button" className={styles.dangerButton} disabled={busy || mergeReason.trim().length < 4} onClick={() => void applyRosterMerge()}>
                Confirm Sheet-first roster merge
              </button>
            </div>
          ) : null}
        </section>

        <WorshipAuthoringSection authoringEnabled={authoringEnabled} actorId={actorId} />

        <section className={`${styles.toolCard} ${styles.fullWidthCard}`}>
          <h3>Firebase name reconciliation</h3>
          <p className={styles.securityNote}>
            Firebase sends member names as text, a name has to be pointed at a
            roster entry in its own department before the schedule can be
            adopted, and this screen never creates an account, a module grant,
            or a roster entry.
          </p>
          <button
            type="button"
            className={styles.primaryButton}
            disabled={busy}
            onClick={() => void matchFirebaseNamesToRoster()}
          >
            <CheckCircle2 aria-hidden="true" />
            Match names to the roster
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => void loadFirebaseMappings()}
          >
            <RefreshCw aria-hidden="true" />
            Load unresolved names
          </button>
          {firebaseMappingsData ? (
            <>
              <div className={styles.reviewFacts} role="status">
                <span>
                  {firebaseMappingsData.openUnresolvedCount > 0
                    ? `${firebaseMappingsData.openUnresolvedCount} name${firebaseMappingsData.openUnresolvedCount === 1 ? "" : "s"} still open. The Firebase to Vercel authority transition stays refused until this reaches 0.`
                    : "0 names still open. The Firebase to Vercel authority transition gate is clear."}
                </span>
              </div>

              {firebaseMappingsData.unresolved.length > 0 ? (
                <>
                  <input
                    type="search"
                    aria-label="Filter open names"
                    placeholder="Filter open names"
                    value={nameFilter}
                    onChange={(event) => setNameFilter(event.target.value)}
                    style={{
                      width: "100%",
                      minHeight: "44px",
                      padding: "8px 12px",
                      border: "1px solid var(--line)",
                      background: "var(--surface)",
                      color: "var(--ink)",
                      font: "inherit",
                      fontSize: "0.85rem",
                      borderRadius: "4px",
                    }}
                  />

                  {filteredUnresolved.length === 0 ? (
                    <p className={styles.securityNote} role="status">
                      No open names match the filter.
                    </p>
                  ) : (
                    <div className={styles.rosterEditorList}>
                      {filteredUnresolved.map((item) => {
                        const isSelected = selectedUnresolvedLabel === item.memberLabel;
                        return (
                          <article
                            key={item.id}
                            style={
                              isSelected
                                ? {
                                    backgroundColor: "color-mix(in srgb, var(--focus) 10%, transparent)",
                                    outline: "2px solid var(--focus)",
                                    borderRadius: "4px",
                                    padding: "8px 6px",
                                  }
                                : undefined
                            }
                          >
                            <span>{item.occurrenceCount}</span>
                            <div>
                              <strong>{item.memberLabel}</strong>
                              <small>
                                First seen {new Date(item.firstSeenAtMs).toLocaleString()} · last seen {new Date(item.lastSeenAtMs).toLocaleString()}
                              </small>
                            </div>
                            <button
                              type="button"
                              disabled={busy}
                              aria-pressed={isSelected}
                              style={
                                isSelected
                                  ? {
                                      minHeight: "44px",
                                      minWidth: "44px",
                                      background: "var(--ink)",
                                      color: "var(--surface)",
                                    }
                                  : { minHeight: "44px", minWidth: "44px" }
                              }
                              onClick={() => {
                                setSelectedUnresolvedLabel(item.memberLabel);
                                setResolveDepartmentId("");
                                setResolveRosterEntryId("");
                              }}
                            >
                              {isSelected ? "Selected" : "Select"}
                            </button>
                          </article>
                        );
                      })}
                    </div>
                  )}

                  {selectedUnresolvedLabel ? (
                    <div style={{ marginTop: "12px" }}>
                      <div className={styles.inlineFields}>
                        <label htmlFor="firebase-resolve-department">
                          Department for {selectedUnresolvedLabel}
                          <select
                            id="firebase-resolve-department"
                            value={resolveDepartmentId}
                            onChange={(event) => {
                              setResolveDepartmentId(event.target.value);
                              setResolveRosterEntryId("");
                            }}
                          >
                            <option value="">Choose a department</option>
                            {firebaseMappingsData.departments.map(
                              (department) => (
                                <option
                                  key={department.id}
                                  value={department.id}
                                >
                                  {department.name}
                                </option>
                              ),
                            )}
                          </select>
                        </label>

                        <label htmlFor="firebase-resolve-roster-entry">
                          Roster entry for {selectedUnresolvedLabel}
                          <select
                            id="firebase-resolve-roster-entry"
                            value={resolveRosterEntryId}
                            disabled={!resolveDepartmentId}
                            onChange={(event) =>
                              setResolveRosterEntryId(event.target.value)
                            }
                          >
                            <option value="">Choose a roster entry</option>
                            {selectedDepartment?.rosterEntries.map((entry) => (
                              <option key={entry.id} value={entry.id}>
                                {entry.displayName}
                              </option>
                            ))}
                          </select>
                        </label>

                        <label htmlFor="firebase-resolve-reason">
                          Resolution reason (optional)
                          <input
                            id="firebase-resolve-reason"
                            type="text"
                            value={resolveReason}
                            placeholder="e.g. Spelling variation in duty sheet"
                            onChange={(event) =>
                              setResolveReason(event.target.value)
                            }
                          />
                        </label>

                        <div style={{ display: "flex", alignItems: "flex-end" }}>
                          <button
                            type="button"
                            disabled={
                              busy ||
                              !selectedUnresolvedLabel ||
                              !resolveDepartmentId ||
                              !resolveRosterEntryId
                            }
                            style={{ width: "100%", minHeight: "44px" }}
                            onClick={() => void resolveFirebaseName()}
                          >
                            <CheckCircle2 aria-hidden="true" />
                            Resolve {selectedUnresolvedLabel}
                          </button>
                        </div>
                      </div>
                    </div>
                  ) : null}
                </>
              ) : (
                <p className={styles.securityNote} role="status">
                  No open unresolved names.
                </p>
              )}

              {firebaseMappingsData.mappings.length > 0 ? (
                <div className={styles.rosterEditorList}>
                  {firebaseMappingsData.mappings.map((mapping) => {
                    const reason = revokeReasons[mapping.id] ?? "";
                    return (
                      <article key={mapping.id}>
                        <span>Map</span>
                        <div>
                          <strong>{mapping.memberLabel}</strong>
                          <small>
                            Department: {mapping.departmentName} · Roster entry: {mapping.rosterDisplayName}
                          </small>
                          <label
                            htmlFor={`firebase-revoke-reason-${mapping.id}`}
                          >
                            Revocation reason (required)
                            <input
                              id={`firebase-revoke-reason-${mapping.id}`}
                              type="text"
                              value={reason}
                              placeholder="e.g. Member transferred to another department"
                              style={{ minHeight: "44px" }}
                              onChange={(event) => {
                                const value = event.target.value;
                                setRevokeReasons((prev) => ({
                                  ...prev,
                                  [mapping.id]: value,
                                }));
                              }}
                            />
                          </label>
                        </div>
                        <button
                          type="button"
                          disabled={busy || !reason.trim()}
                          style={{ minHeight: "44px", minWidth: "44px" }}
                          onClick={() =>
                            void revokeFirebaseMapping(mapping.id, reason)
                          }
                        >
                          <Trash2 aria-hidden="true" />
                          Revoke mapping
                        </button>
                      </article>
                    );
                  })}
                </div>
              ) : (
                <p className={styles.securityNote} role="status">
                  No active Firebase mappings recorded yet.
                </p>
              )}
            </>
          ) : null}
        </section>

        <section className={`${styles.toolCard} ${styles.fullWidthCard}`}>
          <p>Verified recovery status</p>
          <h3>Mac-owned encrypted backup</h3>
          <p className={styles.securityNote}>
            The Mac backup job creates and verifies the encrypted snapshot. This
            screen only reads the latest privacy-safe receipt. No backup is
            created from the browser.
          </p>
          <button type="button" disabled={busy} onClick={() => void loadBackupStatus()}>
            <DatabaseBackup aria-hidden="true" />
            Refresh receipt status
          </button>
          {backupStatus?.latest ? (
            <div className={styles.reviewFacts} role="status">
              <span>
                {backupStatus.latest.availableForEntryRepair
                  ? "Fresh and available for Entry repair"
                  : backupStatus.latest.state === "consumed"
                    ? "Consumed by an Entry repair"
                    : "Stale and unavailable for Entry repair"}
              </span>
              <span>Verified {new Date(backupStatus.latest.verifiedAt).toLocaleString()}</span>
              <span>{backupStatus.latest.counts.tables} tables · {backupStatus.latest.counts.rows} rows · {backupStatus.latest.counts.skipped} skipped</span>
              <span>{backupStatus.latest.encrypted.bytes.toLocaleString()} encrypted bytes · {backupStatus.latest.offsite.encryptedFileCount} offsite files verified</span>
            </div>
          ) : backupStatus ? (
            <p className={styles.securityNote} role="status">No Mac backup receipt has been received yet.</p>
          ) : null}
        </section>

        <section className={`${styles.toolCard} ${styles.fullWidthCard}`}>
          <p>Anonymous aggregate usage</p>
          <h3>Daily Worship activity · one year</h3>
          <p className={styles.securityNote}>
            Totals have no member names, member keys, or drill-down.
          </p>
          <button type="button" disabled={busy} onClick={() => void loadUsage()}>
            <Activity aria-hidden="true" />
            Load aggregate usage
          </button>
          {usage.length ? (
            <div className={styles.rosterEditorList}>
              {usage.map((day) => (
                <article key={day.usageDate}>
                  <span>{day.usageDate.slice(5)}</span>
                  <div>
                    <strong>{day.usageDate}</strong>
                    <small>
                      {day.opens} opens · {day.uniqueSignedInUsers} unique signed-in users · {day.confirmations} confirmations · {day.calendarSetups} calendar setups · {day.changeRequests} change requests
                    </small>
                  </div>
                </article>
              ))}
            </div>
          ) : null}
        </section>
      </div>
    </div>
  );
}
