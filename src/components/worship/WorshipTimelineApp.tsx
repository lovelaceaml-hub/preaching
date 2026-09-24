"use client";

import dynamic from "next/dynamic";
import { useCallback, useEffect, useRef, useState } from "react";
import { WorshipTestManagePanel } from "@/components/worship/WorshipTestManagePanel";
import { WorshipAvailabilityPanel } from "@/components/worship/WorshipAvailabilityPanel";
import { WorshipNewSongPanel } from "@/components/worship/WorshipNewSongPanel";
import { WorshipCoordinatorReadiness } from "@/components/worship/WorshipCoordinatorReadiness";
import { WorshipCoordinatorTools } from "@/components/worship/WorshipCoordinatorTools";
import { partnerFetch } from "@/lib/partner/client-http";
import { clearWorshipPreviewStorage } from "@/lib/worship/preview-storage";
import type { WorshipAppSnapshot, WorshipPublishedService } from "@/lib/worship/types";
import styles from "@/components/worship/design/worship-directions.module.css";
import {
  type WorshipTimelineRole,
  type WorshipPanel,
  type WorshipTimelineScreen,
  type WorkspaceAssignment,
  type WorshipDepartmentWorkspace,
  type PublishPreview,
  coordinatorSteps,
  stateScreens,
} from "@/components/worship/worship-timeline-shared";
import { TimelineHeader, TimelineNavigation, TimelineState } from "@/components/worship/WorshipTimelineChrome";
import { MemberTimeline } from "@/components/worship/WorshipMemberTimeline";
import { RosterConfirmationDialog } from "@/components/worship/WorshipRosterConfirmationDialog";
import { CoordinatorTimeline } from "@/components/worship/WorshipCoordinatorTimeline";

export {
  type WorshipTimelineRole,
  type WorshipPanel,
  type WorshipTimelineScreen,
  type WorshipDepartmentWorkspace,
} from "@/components/worship/worship-timeline-shared";

// Section 8B: Administrator authoring is a large, coordinator-only surface.
// Loading it only when the Admin panel is opened keeps it out of the member
// bundle, and the gate below (`role === "coordinator" && activePanel ===
// "admin"`) already keeps it from ever being requested by a member session.
const WorshipAdminPanel = dynamic(
  () => import("@/components/worship/WorshipAdminPanel").then((mod) => mod.WorshipAdminPanel),
  { ssr: false, loading: () => null },
);

export function memberPresiderWorkspace(
  snapshot: WorshipAppSnapshot,
): WorshipDepartmentWorkspace | null {
  const assignments = snapshot.services.flatMap((service) =>
    service.assignments
      .filter((assignment) => assignment.isOwnDuty && assignment.isPresider)
      .map((assignment) => ({ service, assignment })),
  );
  if (!assignments.length) return null;
  const serviceIds = new Set(assignments.map(({ service }) => service.id));
  const roleIds = new Set(
    assignments.map(({ assignment }) => assignment.dutyRoleId),
  );
  const first = assignments[0].assignment;
  return {
    department: {
      id: first.departmentId,
      name: first.departmentName,
      defaultAssignmentMode: "manual",
      autoAssignStrategy: "balanced",
      rosterRevision: 1,
    },
    rosterConfirmation: {
      currentRevision: 1,
      confirmedRevision: 1,
      confirmedAt: null,
      isCurrent: true,
    },
    roles: snapshot.dutyRoles
      .filter((role) => roleIds.has(role.id))
      .map((role) => ({
        id: role.id,
        name: role.name,
        isPresider: role.isPresider,
        sheetColumnKey: role.sheetColumnKey,
        positionsPerService: role.positionsPerService,
        sortOrder: role.sortOrder,
      })),
    roster: assignments.map(({ assignment }) => ({
      id: assignment.rosterEntryId,
      userId: assignment.memberUserId,
      displayName: assignment.memberDisplayName,
      active: true,
      fixedOrder: null,
    })),
    services: snapshot.services
      .filter((service) => serviceIds.has(service.id))
      .map((service) => ({
        id: service.id,
        serviceDate: service.serviceDate,
        slot: service.slot,
        name: service.name,
        localStartTime: service.localStartTime,
        state: service.state,
        sheetRowKey: service.sheetRowKey,
        sheetRevision: service.sheetRevision,
        version: service.version,
      })),
    assignments: assignments.map(({ assignment }) => ({
      id: assignment.id,
      serviceId: assignment.serviceId,
      dutyRoleId: assignment.dutyRoleId,
      rosterEntryId: assignment.rosterEntryId,
      position: assignment.position,
      state: assignment.state,
      source: assignment.source,
      acknowledgedAt: assignment.acknowledgedAt,
    })),
    publishBatches: [],
  };
}

export function WorshipTimelineApp({
  snapshot,
  displayName,
  unavailable = false,
  workspaceUnavailable = false,
  preview = false,
  publicDemo = false,
  sharedChrome = false,
  initialRole,
  initialScreen = "schedule",
  initialWorkspace = null,
  songPlannerAvailable = false,
  songAccess,
  songLocalOnly = false,
  testMode = false,
  testPersona,
  lockCoordinatorMode = false,
  initialReadinessOpen = true,
  authoringEnabled = false,
}: {
  snapshot: WorshipAppSnapshot;
  displayName: string;
  unavailable?: boolean;
  workspaceUnavailable?: boolean;
  preview?: boolean;
  publicDemo?: boolean;
  /** The production/demo app bar sits above this fixed canvas. */
  sharedChrome?: boolean;
  initialRole?: WorshipTimelineRole;
  initialScreen?: WorshipTimelineScreen;
  initialWorkspace?: WorshipDepartmentWorkspace | null;
  /**
   * Decided on the server (feature switch + migration 030 + a non-empty
   * catalog), never in the browser: the tab must not appear for a site whose
   * song data has not been imported yet.
   */
  songPlannerAvailable?: boolean;
  songAccess?: { canView: boolean; canEdit: boolean; canAdminister?: boolean };
  songLocalOnly?: boolean;
  /** Authenticated non-production preview. All mutations stay browser-local. */
  testMode?: boolean;
  testPersona?: "member" | "presider" | "coordinator" | "administrator";
  /** Manage is a destination, not a Coordinator/Member mode switch. */
  lockCoordinatorMode?: boolean;
  initialReadinessOpen?: boolean;
  /** Section 8B: Administrator authoring stays off until this is set server-side. */
  authoringEnabled?: boolean;
}) {
  const canCoordinate =
    snapshot.capabilities.canManageOrganization ||
    snapshot.capabilities.coordinatedDepartmentIds.length > 0;
  const [role, setRole] = useState<WorshipTimelineRole>(
    initialRole ?? (canCoordinate ? "coordinator" : "member"),
  );
  const [screen, setScreen] = useState<WorshipTimelineScreen>(initialScreen);
  const [menuOpen, setMenuOpen] = useState(false);
  const [workspace, setWorkspace] = useState<WorshipDepartmentWorkspace | null>(
    initialWorkspace,
  );
  const [workspaceLoading, setWorkspaceLoading] = useState(
    canCoordinate && role === "coordinator" && !initialWorkspace && !preview,
  );
  const [error, setError] = useState(
    unavailable
      ? "The secure schedule is temporarily unavailable."
      : workspaceUnavailable
        ? "The coordinator workspace is temporarily unavailable. Your published schedule is still available in Member view."
        : "",
  );
  const [busy, setBusy] = useState(false);
  const [showRosterGate, setShowRosterGate] = useState(false);
  const [publishPreview, setPublishPreview] = useState<PublishPreview | null>(null);
  const [activePanel, setActivePanel] = useState<WorshipPanel | null>(null);
  /**
   * Set by the deep link on a Presider duty row, so opening the planner lands on
   * that service's plan instead of a chooser.
   */
  const [songPlannerServiceId, setSongPlannerServiceId] = useState<string | null>(
    null,
  );
  const [inviteRosterEntryId, setInviteRosterEntryId] = useState<string | null>(null);
  const previewStorageKey = testMode
    ? `lv-zion-worship-test:${snapshot.capabilities.userId}`
    : null;
  const [previewReady, setPreviewReady] = useState(!testMode);
  const revisionRef = useRef<string | null>(null);
  const [workspaceUpdateAvailable, setWorkspaceUpdateAvailable] = useState(false);
  const [showReadiness, setShowReadiness] = useState(
    lockCoordinatorMode && initialReadinessOpen,
  );
  const [serverRevision, setServerRevision] = useState<string | null>(null);
  const [serverTimestamp, setServerTimestamp] = useState<string | null>(null);

  const initialDepartmentId =
    snapshot.capabilities.coordinatedDepartmentIds[0] ??
    (snapshot.capabilities.canManageOrganization ? snapshot.departments[0]?.id : undefined);
  const [selectedDepartmentId, setSelectedDepartmentId] = useState(
    initialWorkspace?.department.id ?? initialDepartmentId ?? "",
  );
  const coordinatedDepartments = snapshot.departments.filter(
    (department) =>
      snapshot.capabilities.canManageOrganization ||
      snapshot.capabilities.coordinatedDepartmentIds.includes(department.id),
  );

  useEffect(() => {
    if (!previewStorageKey) return;
    const timeout = window.setTimeout(() => {
      try {
        const saved = window.localStorage.getItem(previewStorageKey);
        if (saved) {
          const parsed = JSON.parse(saved) as {
            role?: WorshipTimelineRole;
            screen?: WorshipTimelineScreen;
            workspace?: WorshipDepartmentWorkspace | null;
          };
          if (parsed.role === "member" || parsed.role === "coordinator") {
            setRole(parsed.role);
          }
          if (
            parsed.screen &&
            [...coordinatorSteps, ...stateScreens].some(
              (item) => item.id === parsed.screen,
            )
          ) {
            setScreen(parsed.screen);
          }
          if (parsed.workspace) setWorkspace(parsed.workspace);
        }
      } catch {
        window.localStorage.removeItem(previewStorageKey);
      } finally {
        setPreviewReady(true);
      }
    }, 0);
    return () => window.clearTimeout(timeout);
  }, [previewStorageKey]);

  useEffect(() => {
    if (!previewStorageKey || !previewReady) return;
    window.localStorage.setItem(
      previewStorageKey,
      JSON.stringify({ role, screen, workspace }),
    );
  }, [previewReady, previewStorageKey, role, screen, workspace]);

  const loadWorkspace = useCallback(async () => {
    if (!selectedDepartmentId || preview) return;
    setWorkspaceLoading(true);
    setError("");
    try {
      const next = await partnerFetch<WorshipDepartmentWorkspace>(
        `/api/worship/departments/${encodeURIComponent(selectedDepartmentId)}/workspace`,
        {},
        { fallbackMessage: "The coordinator workspace could not be loaded." },
      );
      setWorkspace(next);
      setWorkspaceUpdateAvailable(false);
    } catch (reason) {
      setError(
        reason instanceof Error
          ? reason.message
          : "The coordinator workspace could not be loaded.",
      );
    } finally {
      setWorkspaceLoading(false);
    }
  }, [preview, selectedDepartmentId]);

  useEffect(() => {
    if (preview || publicDemo || testMode || role !== "coordinator") return;
    let active = true;
    const check = async () => {
      try {
        const result = await partnerFetch<{ revision: string }>("/api/worship/revision");
        if (!active) return;
        if (revisionRef.current && revisionRef.current !== result.revision) {
          setWorkspaceUpdateAvailable(true);
        }
        revisionRef.current = result.revision;
      } catch {
        // Keep the coordinator's current workspace and retry safely.
      }
    };
    void check();
    const timer = window.setInterval(() => void check(), 15_000);
    return () => { active = false; window.clearInterval(timer); };
  }, [preview, publicDemo, role, testMode]);

  useEffect(() => {
    let active = true;
    if (
      preview ||
      role !== "coordinator" ||
      !selectedDepartmentId ||
      workspace?.department.id === selectedDepartmentId
    ) {
      return () => {
        active = false;
      };
    }
    partnerFetch<WorshipDepartmentWorkspace>(
      `/api/worship/departments/${encodeURIComponent(selectedDepartmentId)}/workspace`,
      {},
      { fallbackMessage: "The coordinator workspace could not be loaded." },
    )
      .then((next) => {
        if (active) setWorkspace(next);
      })
      .catch((reason) => {
        if (active) {
          setError(
            reason instanceof Error
              ? reason.message
              : "The coordinator workspace could not be loaded.",
          );
        }
      })
      .finally(() => {
        if (active) setWorkspaceLoading(false);
      });
    return () => {
      active = false;
    };
  }, [preview, role, selectedDepartmentId, workspace?.department.id]);

  function changeDepartment(nextDepartmentId: string) {
    if (nextDepartmentId === selectedDepartmentId) return;
    setSelectedDepartmentId(nextDepartmentId);
    setWorkspace(null);
    setWorkspaceLoading(!preview);
    setActivePanel(null);
    setScreen("schedule");
    setPublishPreview(null);
    setError("");
    setMenuOpen(false);
  }

  const selectScreen = (next: WorshipTimelineScreen) => {
    setScreen(next);
    setActivePanel(null);
    setMenuOpen(false);
    setError("");
    if (next !== "review") setPublishPreview(null);
  };

  async function confirmRoster() {
    if (!workspace || preview) {
      if (workspace && testMode) {
        setWorkspace({
          ...workspace,
          rosterConfirmation: {
            ...workspace.rosterConfirmation,
            confirmedRevision: workspace.rosterConfirmation.currentRevision,
            confirmedAt: new Date().toISOString(),
            isCurrent: true,
          },
        });
      }
      setShowRosterGate(false);
      selectScreen("assign");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const confirmed = await partnerFetch<WorshipDepartmentWorkspace["rosterConfirmation"]>(
        `/api/worship/departments/${encodeURIComponent(workspace.department.id)}/roster-confirmation`,
        {
          method: "POST",
          body: JSON.stringify({
            expectedRevision: workspace.rosterConfirmation.currentRevision,
          }),
        },
        { fallbackMessage: "The roster confirmation could not be saved." },
      );
      setWorkspace({
        ...workspace,
        rosterConfirmation: confirmed ?? {
          ...workspace.rosterConfirmation,
          confirmedRevision: workspace.rosterConfirmation.currentRevision,
          confirmedAt: new Date().toISOString(),
          isCurrent: true,
        },
      });
      setShowRosterGate(false);
      selectScreen("assign");
    } catch (reason) {
      setError(
        reason instanceof Error
          ? reason.message
          : "The roster confirmation could not be saved.",
      );
    } finally {
      setBusy(false);
    }
  }

  function requireRoster() {
    if (!workspace) return;
    if (preview || !workspace.rosterConfirmation.isCurrent) {
      setShowRosterGate(true);
      return;
    }
    selectScreen("assign");
  }

  async function saveAssignments(input: Array<{
    serviceId: string;
    dutyRoleId: string;
    rosterEntryId: string;
    position: number;
    doubleDutyOverrideReason?: string;
  }>): Promise<boolean> {
    if (!workspace || preview) {
      if (workspace && testMode) {
        const changedKeys = new Set(input.map((item) =>
          `${item.serviceId}:${item.dutyRoleId}:${item.position}`,
        ));
        const localAssignments: WorkspaceAssignment[] = input.map((item) => {
          const existing = workspace.assignments.find((assignment) =>
            assignment.serviceId === item.serviceId &&
            assignment.dutyRoleId === item.dutyRoleId &&
            assignment.position === item.position,
          );
          return {
            id: existing?.id ?? `preview-${item.serviceId}-${item.dutyRoleId}-${item.position}`,
            serviceId: item.serviceId,
            dutyRoleId: item.dutyRoleId,
            rosterEntryId: item.rosterEntryId,
            position: item.position,
            state: "draft",
            source: "manual",
            acknowledgedAt: null,
          };
        });
        setWorkspace({
          ...workspace,
          assignments: [
            ...workspace.assignments.filter((assignment) =>
              !changedKeys.has(`${assignment.serviceId}:${assignment.dutyRoleId}:${assignment.position}`),
            ),
            ...localAssignments,
          ],
        });
      }
      selectScreen("review");
      return true;
    }
    setBusy(true);
    setError("");
    try {
      await partnerFetch(
        "/api/worship/assignments/draft",
        {
          method: "POST",
          body: JSON.stringify({
            departmentId: workspace.department.id,
            mode: "manual",
            assignments: input,
          }),
        },
        { fallbackMessage: "The assignment draft could not be saved." },
      );
      await loadWorkspace();
      setScreen("review");
      return true;
    } catch (reason) {
      setError(
        reason instanceof Error
          ? reason.message
          : "The assignment draft could not be saved.",
      );
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function requestUnavailableDutyException(input: {
    serviceId: string;
    dutyRoleId: string;
    rosterEntryId: string;
    position: number;
  }) {
    setBusy(true);
    setError("");
    try {
      await partnerFetch(
        "/api/worship/unavailability-overrides/requests",
        {
          method: "POST",
          body: JSON.stringify(input),
        },
        {
          fallbackMessage:
            "The unavailable-duty confirmation request could not be sent.",
        },
      );
      setError(
        "Confirmation request sent. This duty remains unassigned until the member approves it.",
      );
    } catch (reason) {
      setError(
        reason instanceof Error
          ? reason.message
          : "The unavailable-duty confirmation request could not be sent.",
      );
    } finally {
      setBusy(false);
    }
  }

  async function autoAssign(
    mode: "auto_balanced" | "auto_fixed" | "auto_cast_lots",
    serviceIds: string[],
    seed?: string,
  ): Promise<boolean> {
    if (!workspace || preview) {
      if (workspace && testMode) {
        const selectedServiceIds = new Set(serviceIds);
        const assignments = [...workspace.assignments];
        let rosterIndex = 0;
        for (const service of workspace.services) {
          if (!selectedServiceIds.has(service.id)) continue;
          for (const roleItem of workspace.roles) {
            for (let position = 1; position <= roleItem.positionsPerService; position += 1) {
              const occupied = assignments.some(
                (assignment) =>
                  assignment.serviceId === service.id &&
                  assignment.dutyRoleId === roleItem.id &&
                  assignment.position === position,
              );
              if (occupied || !workspace.roster.length) continue;
              const rosterEntry = workspace.roster[rosterIndex % workspace.roster.length];
              rosterIndex += 1;
              assignments.push({
                id: `preview-auto-${service.id}-${roleItem.id}-${position}`,
                serviceId: service.id,
                dutyRoleId: roleItem.id,
                rosterEntryId: rosterEntry.id,
                position,
                state: "draft",
                source: mode,
                acknowledgedAt: null,
              });
            }
          }
        }
        setWorkspace({ ...workspace, assignments });
      }
      selectScreen("review");
      return true;
    }
    setBusy(true);
    setError("");
    try {
      await partnerFetch(
        "/api/worship/assignments/draft",
        {
          method: "POST",
          body: JSON.stringify({
            departmentId: workspace.department.id,
            mode,
            serviceIds,
            ...(mode === "auto_cast_lots" ? { seed } : {}),
          }),
        },
        { fallbackMessage: "The automatic assignment draft could not be created." },
      );
      await loadWorkspace();
      setScreen("review");
      return true;
    } catch (reason) {
      setError(
        reason instanceof Error
          ? reason.message
          : "The automatic assignment draft could not be created.",
      );
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function loadReview() {
    if (!workspace || preview) {
      selectScreen("review");
      return;
    }
    setScreen("review");
    setBusy(true);
    setError("");
    try {
      const next = await partnerFetch<PublishPreview>(
        `/api/worship/departments/${encodeURIComponent(workspace.department.id)}/publish-preview`,
        {},
        { fallbackMessage: "The Sheet preview could not be prepared." },
      );
      setPublishPreview(next);
    } catch (reason) {
      setError(
        reason instanceof Error
          ? reason.message
          : "The Sheet preview could not be prepared.",
      );
    } finally {
      setBusy(false);
    }
  }

  async function publish(warningAcknowledged: boolean) {
    if (!workspace || !publishPreview || preview) {
      if (workspace && testMode) {
        setWorkspace({
          ...workspace,
          assignments: workspace.assignments.map((assignment) => ({
            ...assignment,
            state: "published",
          })),
        });
      }
      setScreen("success");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const result = await partnerFetch<{
        batchId: string;
        state: string;
        publishedAssignmentCount: number;
        observedRevision: string;
      }>(
        `/api/worship/departments/${encodeURIComponent(workspace.department.id)}/publish`,
        {
          method: "POST",
          body: JSON.stringify({
            expectedRevision: publishPreview.expectedRevision,
            previewToken: publishPreview.previewToken,
            warningAcknowledged,
          }),
        },
        { fallbackMessage: "The schedule could not be published." },
      );
      setServerRevision(result?.observedRevision ?? publishPreview.expectedRevision);
      setServerTimestamp(new Date().toISOString());
      await loadWorkspace();
      setScreen("success");
    } catch (reason) {
      setError(
        reason instanceof Error
          ? reason.message
          : "The schedule could not be published.",
      );
    } finally {
      setBusy(false);
    }
  }

  const explicitState = stateScreens.some((state) => state.id === screen);
  const effectiveState =
    explicitState
      ? (screen as Extract<WorshipTimelineScreen, "empty" | "loading" | "error" | "success">)
      : unavailable
        ? "error"
        : role === "coordinator" && workspaceLoading
          ? "loading"
          : role === "coordinator" && !workspace
            ? error
              ? "error"
              : "empty"
            : null;

  return (
    <div
      className={`${styles.fixedCanvas} ${styles.prototype} ${styles.theme_service_timeline} ${!publicDemo ? styles.signedInTheme : ""} ${publicDemo || sharedChrome ? styles.chromeOffsetCanvas : ""}`}
      data-public-schedule={publicDemo || undefined}
      data-worship-timeline-root=""
    >
      {testMode ? (
        <aside className={styles.testModeBanner} role="status">
          <span>
            <strong>Test mode</strong>
            Real schedule read-only · changes stay in this browser · {testPersona ?? "member"} view
          </span>
          <nav aria-label="Test personas" className="flex flex-wrap gap-2 text-xs">
            <a href="/worship-test?persona=member">Member</a>
            <a href="/worship-test?persona=presider">Presider</a>
            <a href="/worship-test?persona=coordinator&view=manage">Coordinator</a>
            <a href="/worship-test?persona=administrator&view=manage">Administrator</a>
          </nav>
          <button
            type="button"
            onClick={() => {
              clearWorshipPreviewStorage(window.localStorage);
              window.location.reload();
            }}
          >
            Reset preview data
          </button>
        </aside>
      ) : null}
      {workspaceUpdateAvailable ? <aside role="status" className="sticky top-0 z-[80] flex flex-wrap items-center justify-between gap-3 bg-[#fff4d8] px-4 py-3 text-sm text-[#624817]"><span><strong>Schedule update available.</strong> Your current workspace and unsaved edits are unchanged.</span><button type="button" disabled={workspaceLoading} onClick={() => void loadWorkspace()} className="min-h-10 rounded-lg border border-[#b99656] bg-white px-4 font-semibold">Review update</button></aside> : null}
      {lockCoordinatorMode && !showReadiness && !preview && !publicDemo ? <button type="button" onClick={() => setShowReadiness(true)} className="fixed bottom-5 right-5 z-[85] min-h-11 rounded-xl bg-[#243746] px-4 font-semibold text-white shadow-lg">All departments</button> : null}
      {showReadiness && lockCoordinatorMode && !preview && !publicDemo ? <WorshipCoordinatorReadiness onClose={() => setShowReadiness(false)} /> : null}
      <a className={styles.skipLink} href="#worship-content">
        Skip to Worship Duty
      </a>
      <TimelineHeader
        role={role}
        canCoordinate={canCoordinate}
        displayName={displayName}
        preview={preview}
        testMode={testMode}
        publicDemo={publicDemo}
        lockCoordinatorMode={lockCoordinatorMode}
        menuOpen={menuOpen}
        inert={showRosterGate}
        onRoleChange={(next) => {
          setRole(next);
          setScreen("schedule");
          setActivePanel(null);
          setMenuOpen(false);
          setError("");
        }}
        onMenu={() => setMenuOpen((value) => !value)}
      />
      <div className={styles.prototypeShell} inert={showRosterGate}>
        <TimelineNavigation
          role={role}
          canManageOrganization={snapshot.capabilities.canManageOrganization}
          screen={screen}
          preview={preview}
          testMode={testMode}
          publicDemo={publicDemo}
          menuOpen={menuOpen}
          activePanel={activePanel}
          memberCanUseSongPlans={Boolean(songAccess?.canView)}
          songPlannerAvailable={
            songPlannerAvailable &&
            Boolean(songAccess?.canView) &&
            !publicDemo &&
            (!preview || testMode || songLocalOnly)
          }
          departments={coordinatedDepartments}
          selectedDepartmentId={selectedDepartmentId}
          onChange={selectScreen}
          onAssign={requireRoster}
          onPanel={(panel) => {
            setActivePanel(panel);
            if (panel !== "songs") setSongPlannerServiceId(null);
            setMenuOpen(false);
            setError("");
          }}
          onDepartmentChange={changeDepartment}
        />
        <main
          id="worship-content"
          className={styles.prototypeMain}
          data-design-ready
          data-worship-role={role}
          data-worship-screen={screen}
        >
          {activePanel === "songs" && songPlannerAvailable && songAccess?.canView ? (
            <WorshipNewSongPanel
              initialServiceId={songPlannerServiceId}
              localOnly={songLocalOnly || testMode || preview}
              localCanEdit={Boolean(songAccess?.canEdit)}
              localCanAdminister={Boolean(songAccess?.canAdminister)}
              actorId={snapshot.capabilities.userId}
              onClose={() => {
                setActivePanel(null);
                setSongPlannerServiceId(null);
              }}
            />
          ) : testMode && role === "coordinator" && activePanel && activePanel !== "availability" ? (
            <WorshipTestManagePanel
              key={activePanel}
              panel={activePanel === "songs" ? "settings" : activePanel}
              onClose={() => setActivePanel(null)}
            />
          ) : role === "coordinator" && activePanel === "admin" ? (
            <WorshipAdminPanel
              departments={snapshot.departments}
              dutyRoles={snapshot.dutyRoles}
              authoringEnabled={authoringEnabled}
              actorId={snapshot.capabilities.userId}
              onClose={() => setActivePanel(null)}
            />
          ) : role === "coordinator" &&
          workspace &&
          activePanel &&
          activePanel !== "songs" &&
          activePanel !== "availability" &&
          activePanel !== "admin" ? (
            <WorshipCoordinatorTools
              panel={activePanel}
              workspace={workspace}
              canManageOrganization={snapshot.capabilities.canManageOrganization}
              onClose={() => setActivePanel(null)}
              onWorkspaceChanged={loadWorkspace}
              initialInviteRosterEntryId={inviteRosterEntryId}
            />
          ) : role === "member" && activePanel === "availability" ? (
            <WorshipAvailabilityPanel
              rosterEntries={snapshot.ownRosterEntries}
              overrideOptions={snapshot.unavailabilityOverrideOptions}
              onClose={() => setActivePanel(null)}
            />
          ) : effectiveState ? (
            <TimelineState
              screen={effectiveState}
              role={role}
              preview={preview}
              error={error}
              serverRevision={serverRevision}
              serverTimestamp={serverTimestamp}
              onContinue={() => {
                if (effectiveState === "error" && role === "coordinator") {
                  void loadWorkspace();
                }
                setScreen("schedule");
              }}
            />
          ) : role === "coordinator" && workspace ? (
            <CoordinatorTimeline
              workspace={workspace}
              screen={screen}
              preview={preview}
              busy={busy}
              error={error}
              actorId={snapshot.capabilities.userId}
              publishPreview={publishPreview}
              onSelectScreen={selectScreen}
              onRequireRoster={requireRoster}
              onSaveAssignments={saveAssignments}
              onRequestException={(input) =>
                void requestUnavailableDutyException(input)
              }
              onAutoAssign={(mode, serviceIds, seed) =>
                autoAssign(mode, serviceIds, seed)
              }
              onLoadReview={() => void loadReview()}
              onPublish={(warningAcknowledged) => void publish(warningAcknowledged)}
              onInviteUnlinked={(rosterEntryId) => {
                setInviteRosterEntryId(rosterEntryId);
                setActivePanel("access");
              }}
            />
          ) : (
            <MemberTimeline
              snapshot={snapshot}
              screen={screen}
              preview={preview}
              publicDemo={publicDemo}
              displayName={displayName}
              onSelectScreen={selectScreen}
              onPlanSongs={
                songPlannerAvailable &&
                Boolean(songAccess?.canView) &&
                !publicDemo &&
                (!preview || testMode || songLocalOnly)
                  ? (serviceId) => {
                      setSongPlannerServiceId(serviceId);
                      setActivePanel("songs");
                      setMenuOpen(false);
                      setError("");
                    }
                  : undefined
              }
            />
          )}
        </main>
      </div>
      {showRosterGate && workspace ? (
        <RosterConfirmationDialog
          workspace={workspace}
          busy={busy}
          error={error}
          onConfirm={() => void confirmRoster()}
          onReview={() => {
            setShowRosterGate(false);
            setActivePanel("roster");
          }}
          onDismiss={() => {
            setShowRosterGate(false);
            setError("");
          }}
        />
      ) : null}
    </div>
  );
}

export function nextOwnDuty(
  services: WorshipPublishedService[],
): WorshipPublishedService | null {
  return (
    services.find((service) =>
      service.assignments.some((assignment) => assignment.isOwnDuty),
    ) ??
    services[0] ??
    null
  );
}
