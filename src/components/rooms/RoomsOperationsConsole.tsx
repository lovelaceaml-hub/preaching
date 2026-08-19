"use client";

import {
  ArrowLeft,
  ArrowRight,
  BellRing,
  ChevronDown,
  ChevronRight,
  DoorOpen,
  FileWarning,
  Flag,
  History,
  Link2,
  MessageSquareText,
  RefreshCw,
  ShieldCheck,
  Smartphone,
  Users,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";

import { PartnerHttpError, partnerFetch } from "@/lib/partner/client-http";
import { type RoomAccessRequest, type RoomConsoleAppealItem, type RoomConsoleMapProjection, type RoomConsoleMember, type RoomConsolePushFailure, type RoomConsoleQueuesProjection, type RoomConsoleReservation, type RoomConsoleReservationDetail, type RoomConsoleRestorationHold, type RoomConsoleSummary, type RoomConsoleSuspension, type RoomConsoleTransferItem, type RoomConsoleWaitlistItem, type RoomHoldKind, type RoomManualHold, type RoomManualHoldDetail, type RoomPurpose, type RoomResourceType } from "@/lib/rooms/types";
import styles from "./rooms-operations-console.module.css";

type Freshness = "live" | "stale" | "offline" | "reconnecting";
type QueueId = "access" | "overrides" | "appeals" | "waitlist" | "transfers" | "issues" | "pushFailures" | "restorations" | "misuse";
type SelectedSection = QueueId | "coordinators" | null;
type Panel = "none" | "edit" | "direct" | "hold" | "hold-detail" | "open-cell";
type EditablePurpose = Exclude<RoomPurpose, "blocked">;

export type RoomsOperationsConsolePreviewFixtures = {
  details: Record<string, RoomConsoleReservationDetail>;
  holds: Record<string, RoomManualHoldDetail>;
  members: RoomConsoleMember[];
};

export type RoomsOperationsConsoleProps = {
  initialMap: RoomConsoleMapProjection;
  initialQueues: RoomConsoleQueuesProjection | null;
  initialSummary: RoomConsoleSummary | null;
  initialVerified: boolean;
  previewMode?: boolean;
  previewFixtures?: RoomsOperationsConsolePreviewFixtures;
};

type QueueDefinition = { id: QueueId; label: string; Icon: LucideIcon };

const QUEUES: QueueDefinition[] = [
  { id: "access", label: "Access requests", Icon: Users },
  { id: "overrides", label: "Priority overrides", Icon: ShieldCheck },
  { id: "appeals", label: "Appeals", Icon: MessageSquareText },
  { id: "waitlist", label: "Waitlist offers", Icon: BellRing },
  { id: "transfers", label: "Transfers", Icon: Link2 },
  { id: "issues", label: "Resource issues", Icon: FileWarning },
  { id: "pushFailures", label: "Push failures", Icon: Smartphone },
  { id: "restorations", label: "Restorations", Icon: History },
  { id: "misuse", label: "Misuse", Icon: Flag },
];

const RESOURCE_TABS: Array<{ id: RoomResourceType; label: string; detail: string }> = [
  { id: "room", label: "Study rooms", detail: "Four numbered rooms" },
  { id: "whiteboard", label: "Whiteboards", detail: "Five shared surfaces" },
  { id: "tv", label: "TVs", detail: "Three presentation screens" },
];

const PURPOSE_OPTIONS: Array<{ id: EditablePurpose; label: string }> = [
  { id: "contact", label: "Contact" },
  { id: "new-member", label: "New Member" },
  { id: "group", label: "Group Study" },
  { id: "study-member", label: "Study Member" },
  { id: "meeting", label: "Meeting" },
  { id: "other", label: "Other" },
];

const DIRECT_PURPOSE_OPTIONS = PURPOSE_OPTIONS;
const HOLD_KINDS: Array<{ id: RoomHoldKind; label: string }> = [
  { id: "maintenance", label: "Maintenance" },
  { id: "safety", label: "Safety" },
  { id: "coordinator_reserved", label: "Coordinator reserved" },
];

const TIME_SLOTS = Array.from({ length: 26 }, (_, index) => timeValue(600 + index * 30));

function timeValue(total: number): string {
  return `${String(Math.floor(total / 60)).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`;
}

function minutes(value: string): number {
  const [hour, minute] = value.split(":").map(Number);
  return hour * 60 + minute;
}

function overlaps(start: number, end: number, otherStart: number, otherEnd: number): boolean {
  return start < otherEnd && otherStart < end;
}

function timeLabel(value: string): string {
  const total = minutes(value);
  const hour = Math.floor(total / 60);
  return `${hour % 12 || 12}:${String(total % 60).padStart(2, "0")} ${hour >= 12 ? "PM" : "AM"}`;
}

function dateLabel(value: string, long = true): string {
  return new Intl.DateTimeFormat("en-US", {
    timeZone: "UTC",
    weekday: long ? "long" : "short",
    month: long ? "long" : "short",
    day: "numeric",
  }).format(new Date(`${value}T12:00:00Z`));
}

function dateParts(value: string): { month: string; day: string; weekday: string } {
  const date = new Date(`${value}T12:00:00Z`);
  return {
    month: new Intl.DateTimeFormat("en-US", { timeZone: "UTC", month: "short" }).format(date).toUpperCase(),
    day: new Intl.DateTimeFormat("en-US", { timeZone: "UTC", day: "numeric" }).format(date),
    weekday: new Intl.DateTimeFormat("en-US", { timeZone: "UTC", weekday: "short" }).format(date).toUpperCase(),
  };
}

function purposeLabel(value: string): string {
  return PURPOSE_OPTIONS.find((option) => option.id === value)?.label ?? (value === "blocked" ? "Hold" : value);
}

function holdKindLabel(value: RoomHoldKind): string {
  return HOLD_KINDS.find((kind) => kind.id === value)?.label ?? "Hold";
}

function freshnessLabel(value: Freshness): string {
  if (value === "live") return "Verified schedule";
  if (value === "offline") return "Offline · last verified";
  if (value === "reconnecting") return "Reconnecting";
  return "Stale · verify before acting";
}

function blockedReasonLabel(value: RoomConsoleReservation["editable"]["blockedReason"]): string {
  if (value === "started") return "Started — only the private note can change";
  if (value === "override_pending") return "Decide the pending priority request first";
  if (value === "transfer_pending") return "Revoke the pending transfer first";
  if (value === "legacy_bundle_read_only") return "Legacy bundle — note only";
  if (value === "legacy_hold") return "Legacy hold — note only";
  if (value === "not_confirmed") return "Only confirmed reservations can be edited";
  return "";
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" ? value as Record<string, unknown> : {};
}

function stringValue(value: unknown, fallback = ""): string {
  return typeof value === "string" ? value : fallback;
}

function queueFor(
  queues: RoomConsoleQueuesProjection | null,
  id: QueueId,
): { available: boolean; count: number; items: unknown[]; oldestAgeMinutes: number | null } {
  const value = queues?.queues[id] as { available: boolean; count: number; items: unknown[]; oldestAgeMinutes: number | null } | undefined;
  return value ?? { available: false, count: 0, items: [], oldestAgeMinutes: null };
}

function formatError(error: unknown): string {
  if (error instanceof PartnerHttpError) {
    const suggestedEnd = stringValue(asRecord(error.details).suggestedEnd);
    if (error.code === "unit_unavailable" && suggestedEnd) {
      return `${error.code}: That unit is unavailable for that window. It is free until ${timeLabel(suggestedEnd)} — shorten the end or pick another unit.`;
    }
    return `${error.code}: ${error.message}`;
  }
  return error instanceof Error ? error.message : "The coordinator action could not be completed.";
}

function reservationForCell(
  map: RoomConsoleMapProjection,
  date: string,
  unitId: string,
  slot: string,
): RoomConsoleReservation | undefined {
  const slotStart = minutes(slot);
  return map.reservations.find((reservation) => (
    reservation.date === date
    && (reservation.status === "confirmed" || reservation.status === "pending_legacy")
    && reservation.allocations.some((allocation) => allocation.unitId === unitId)
    && overlaps(slotStart, slotStart + 30, minutes(reservation.start), minutes(reservation.end))
  ));
}

function holdForCell(
  map: RoomConsoleMapProjection,
  date: string,
  unitId: string,
  slot: string,
): RoomManualHold | undefined {
  const slotStart = minutes(slot);
  return map.holds.find((hold) => (
    hold.date === date
    && hold.unitId === unitId
    && overlaps(slotStart, slotStart + 30, minutes(hold.start), minutes(hold.end))
  ));
}

function restorationForCell(
  map: RoomConsoleMapProjection,
  date: string,
  unitId: string,
  slot: string,
): RoomConsoleRestorationHold | undefined {
  const slotStart = minutes(slot);
  return map.restorationHolds.find((hold) => (
    hold.date === date
    && hold.unitId === unitId
    && overlaps(slotStart, slotStart + 30, minutes(hold.start), minutes(hold.end))
  ));
}

function previewMapForDate(map: RoomConsoleMapProjection, date: string): RoomConsoleMapProjection {
  return {
    ...map,
    date,
    reservations: map.reservations.filter((reservation) => reservation.date === date),
    holds: map.holds.filter((hold) => hold.date === date),
    restorationHolds: map.restorationHolds.filter((hold) => hold.date === date),
  };
}

function editablePurpose(value: string): EditablePurpose {
  return PURPOSE_OPTIONS.some((option) => option.id === value)
    ? value as EditablePurpose
    : "contact";
}

type EditDraft = {
  start: string;
  end: string;
  unitId: string;
  ownerUserId: string;
  purpose: EditablePurpose;
  details: string;
  privateNote: string;
  reason: string;
};

type DirectDraft = {
  ownerUserId: string;
  resourceType: RoomResourceType;
  unitId: string;
  date: string;
  start: string;
  end: string;
  purpose: EditablePurpose;
  purposeDetails: string;
};

type HoldDraft = {
  resourceType: RoomResourceType;
  unitId: string;
  date: string;
  start: string;
  end: string;
  kind: RoomHoldKind;
  label: string;
  reason: string;
};

type ConflictItem = { kind: string; start: string; end: string };
type PollRequest = (date: string, generation: number) => Promise<void>;

function editDraftFor(detail: RoomConsoleReservationDetail): EditDraft {
  return {
    start: detail.start,
    end: detail.end,
    unitId: detail.allocations[0]?.unitId ?? "any",
    ownerUserId: detail.ownerUserId ?? "",
    purpose: editablePurpose(detail.purpose),
    details: detail.details,
    privateNote: detail.privateNote ?? "",
    reason: "",
  };
}

function defaultDirectDraft(date: string, resourceType: RoomResourceType, unitId = ""): DirectDraft {
  return {
    ownerUserId: "",
    resourceType,
    unitId,
    date,
    start: "10:00",
    end: "11:00",
    purpose: "contact",
    purposeDetails: "",
  };
}

function defaultHoldDraft(date: string, resourceType: RoomResourceType, unitId = ""): HoldDraft {
  return {
    resourceType,
    unitId,
    date,
    start: "10:00",
    end: "11:00",
    kind: "maintenance",
    label: "Maintenance hold",
    reason: "",
  };
}

export function RoomsOperationsConsole({
  initialMap,
  initialQueues,
  initialSummary,
  initialVerified,
  previewMode = false,
  previewFixtures,
}: RoomsOperationsConsoleProps) {
  const initialMapRef = useRef(initialMap);
  const [map, setMap] = useState(initialMap);
  const [queues, setQueues] = useState<RoomConsoleQueuesProjection | null>(initialQueues);
  const [summary, setSummary] = useState<RoomConsoleSummary | null>(initialSummary);
  const [selectedDate, setSelectedDate] = useState(initialMap.date);
  const selectedDateRef = useRef(initialMap.date);
  const [resource, setResource] = useState<RoomResourceType>("room");
  const [selectedSection, setSelectedSection] = useState<SelectedSection>(null);
  const [panel, setPanel] = useState<Panel>("none");
  // Hydration cannot trust useOnline's server snapshot: it is intentionally
  // optimistic so the server and browser render the same first frame. Start
  // fail-closed, then synchronize with navigator.onLine in the first effect.
  const [freshness, setFreshness] = useState<Freshness>(() => previewMode ? "live" : "stale");
  const [mapVerified, setMapVerified] = useState(initialVerified);
  const [lastVerifiedAt, setLastVerifiedAt] = useState<number | null>(() => previewMode && initialVerified ? Date.now() : null);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [conflicts, setConflicts] = useState<ConflictItem[]>([]);
  const [busyKeys, setBusyKeys] = useState<string[]>([]);
  const [members, setMembers] = useState<RoomConsoleMember[]>(previewFixtures?.members ?? []);
  const [detail, setDetail] = useState<RoomConsoleReservationDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [holdDetail, setHoldDetail] = useState<RoomManualHoldDetail | null>(null);
  const [holdDetailLoading, setHoldDetailLoading] = useState(false);
  const [editDraft, setEditDraft] = useState<EditDraft | null>(null);
  const [directDraft, setDirectDraft] = useState<DirectDraft>(() => defaultDirectDraft(initialMap.date, "room"));
  const [holdDraft, setHoldDraft] = useState<HoldDraft>(() => defaultHoldDraft(initialMap.date, "room"));
  const [actionDrafts, setActionDrafts] = useState<Record<string, string>>({});
  const [overrideResolutions, setOverrideResolutions] = useState<Record<string, string>>({});
  const membersLoadedRef = useRef(Boolean(previewFixtures?.members));
  const membersInFlightRef = useRef<Promise<void> | null>(null);
  const mapGenerationRef = useRef(0);
  const mapInFlightRef = useRef<Promise<void> | null>(null);
  const mapRequestRef = useRef<{ date: string; generation: number } | null>(null);
  const queuedMapRef = useRef<{ date: string; generation: number } | null>(null);
  const startMapRequestRef = useRef<PollRequest>(() => Promise.resolve());
  const queueGenerationRef = useRef(0);
  const queueInFlightRef = useRef<Promise<void> | null>(null);
  const queueRequestRef = useRef<{ date: string; generation: number } | null>(null);
  const queuedQueueRef = useRef<{ date: string; generation: number } | null>(null);
  const startQueueRequestRef = useRef<PollRequest>(() => Promise.resolve());
  const mapHealthyRef = useRef(initialVerified);
  const queueHealthyRef = useRef(initialQueues !== null);
  const summaryInFlightRef = useRef<Promise<void> | null>(null);
  const summaryRequestedRef = useRef(Boolean(initialSummary));
  const lastFocusRef = useRef<HTMLElement | null>(null);

  function rememberFocus(): void {
    if (typeof document !== "undefined" && document.activeElement instanceof HTMLElement) {
      lastFocusRef.current = document.activeElement;
    }
  }

  function restoreFocus(): void {
    const target = lastFocusRef.current;
    lastFocusRef.current = null;
    target?.focus();
  }

  useEffect(() => {
    if (previewMode) return;
    const timer = window.setTimeout(() => {
      if (!navigator.onLine) {
        mapHealthyRef.current = false;
        queueHealthyRef.current = false;
        setFreshness("offline");
        return;
      }
      mapHealthyRef.current = initialVerified;
      setMapVerified(initialVerified);
      if (initialVerified && queueHealthyRef.current) {
        setFreshness("live");
        setLastVerifiedAt(Date.now());
      }
    }, 0);
    return () => window.clearTimeout(timer);
  }, [initialVerified, previewMode]);

  const canMutate = freshness === "live";
  const activeUnits = useMemo(
    () => map.units.filter((unit) => unit.resourceType === resource),
    [map.units, resource],
  );
  const oldestQueueAge = useMemo(() => {
    const ages = QUEUES.map((queue) => queueFor(queues, queue.id).oldestAgeMinutes)
      .filter((age): age is number => age !== null);
    return ages.length ? Math.max(...ages) : 0;
  }, [queues]);

  const startMapRequest = useCallback((date: string, generation: number): Promise<void> => {
    if (previewMode || document.visibilityState !== "visible") return Promise.resolve();
    if (mapInFlightRef.current) {
      queuedMapRef.current = { date, generation };
      return mapInFlightRef.current;
    }
    mapRequestRef.current = { date, generation };
    const work = (async () => {
      if (!navigator.onLine) {
        if (selectedDateRef.current === date && generation === mapGenerationRef.current) {
          mapHealthyRef.current = false;
          setFreshness("offline");
        }
        return;
      }
      try {
        const next = await partnerFetch<RoomConsoleMapProjection>(`/api/rooms/console?date=${encodeURIComponent(date)}`);
        if (generation !== mapGenerationRef.current || selectedDateRef.current !== date) return;
        setMap(next);
        setMapVerified(true);
        mapHealthyRef.current = true;
        setFreshness(queueHealthyRef.current ? "live" : "stale");
        setLastVerifiedAt(Date.now());
        if (queueHealthyRef.current) setError("");
      } catch (nextError) {
        if (generation !== mapGenerationRef.current || selectedDateRef.current !== date) return;
        mapHealthyRef.current = false;
        setMapVerified(false);
        setFreshness(navigator.onLine ? "stale" : "offline");
        setError(formatError(nextError));
      }
    })();
    const tracked = work.finally(() => {
      if (mapInFlightRef.current !== tracked) return;
      mapInFlightRef.current = null;
      mapRequestRef.current = null;
      const queued = queuedMapRef.current;
      queuedMapRef.current = null;
      if (queued && document.visibilityState === "visible") void startMapRequestRef.current(queued.date, queued.generation);
    });
    mapInFlightRef.current = tracked;
    return tracked;
  }, [previewMode]);

  useEffect(() => {
    startMapRequestRef.current = startMapRequest;
  }, [startMapRequest]);

  const refreshMap = useCallback((date = selectedDateRef.current): Promise<void> => {
    const generation = ++mapGenerationRef.current;
    return startMapRequest(date, generation);
  }, [startMapRequest]);

  const startQueueRequest = useCallback((date: string, generation: number): Promise<void> => {
    if (previewMode || document.visibilityState !== "visible") return Promise.resolve();
    if (queueInFlightRef.current) {
      queuedQueueRef.current = { date, generation };
      return queueInFlightRef.current;
    }
    queueRequestRef.current = { date, generation };
    const work = (async () => {
      if (!navigator.onLine) {
        queueHealthyRef.current = false;
        if (selectedDateRef.current === date && generation === queueGenerationRef.current) setFreshness("offline");
        return;
      }
      try {
        const next = await partnerFetch<RoomConsoleQueuesProjection>(`/api/rooms/console/queues?date=${encodeURIComponent(date)}`);
        if (generation !== queueGenerationRef.current || selectedDateRef.current !== date) return;
        setQueues(next);
        queueHealthyRef.current = true;
        if (mapHealthyRef.current) {
          setFreshness("live");
          setError("");
        }
      } catch (nextError) {
        if (generation !== queueGenerationRef.current || selectedDateRef.current !== date) return;
        queueHealthyRef.current = false;
        setFreshness(navigator.onLine ? "stale" : "offline");
        setError(formatError(nextError));
      }
    })();
    const tracked = work.finally(() => {
      if (queueInFlightRef.current !== tracked) return;
      queueInFlightRef.current = null;
      queueRequestRef.current = null;
      const queued = queuedQueueRef.current;
      queuedQueueRef.current = null;
      if (queued && document.visibilityState === "visible") void startQueueRequestRef.current(queued.date, queued.generation);
    });
    queueInFlightRef.current = tracked;
    return tracked;
  }, [previewMode]);

  useEffect(() => {
    startQueueRequestRef.current = startQueueRequest;
  }, [startQueueRequest]);

  const refreshQueues = useCallback((date = selectedDateRef.current): Promise<void> => {
    const generation = ++queueGenerationRef.current;
    return startQueueRequest(date, generation);
  }, [startQueueRequest]);

  const refreshSummary = useCallback(async (force = false): Promise<void> => {
    if (previewMode || (!force && summaryRequestedRef.current)) return;
    if (summaryInFlightRef.current) return summaryInFlightRef.current;
    summaryRequestedRef.current = true;
    const work = (async () => {
      try {
        const next = await partnerFetch<RoomConsoleSummary>("/api/rooms/console/summary?days=30");
        setSummary(next);
      } catch (nextError) {
        setError(formatError(nextError));
      }
    })();
    const tracked = work.finally(() => {
      if (summaryInFlightRef.current === tracked) summaryInFlightRef.current = null;
    });
    summaryInFlightRef.current = tracked;
    return tracked;
  }, [previewMode]);

  const refreshAll = useCallback(async (): Promise<void> => {
    await refreshMap();
    await refreshQueues();
    await refreshSummary(true);
  }, [refreshMap, refreshQueues, refreshSummary]);

  useEffect(() => {
    if (!initialQueues && !previewMode) void refreshQueues(selectedDateRef.current);
    if (!initialSummary && !previewMode) void refreshSummary();
  }, [initialQueues, initialSummary, previewMode, refreshQueues, refreshSummary]);

  useEffect(() => {
    if (previewMode) return undefined;
    const mapTimer = window.setInterval(() => {
      if (document.visibilityState === "visible") void refreshMap();
    }, 10_000);
    const queueTimer = window.setInterval(() => {
      if (document.visibilityState === "visible") void refreshQueues();
    }, 30_000);
    const refreshVisible = () => {
      if (document.visibilityState !== "visible") return;
      setFreshness((current) => current === "live" ? current : "reconnecting");
      void refreshMap();
      void refreshQueues();
    };
    const handleOnline = () => refreshVisible();
    const handleOffline = () => {
      mapHealthyRef.current = false;
      queueHealthyRef.current = false;
      setFreshness("offline");
    };
    const handleVisibility = () => refreshVisible();
    window.addEventListener("online", handleOnline);
    window.addEventListener("offline", handleOffline);
    document.addEventListener("visibilitychange", handleVisibility);
    return () => {
      window.clearInterval(mapTimer);
      window.clearInterval(queueTimer);
      window.removeEventListener("online", handleOnline);
      window.removeEventListener("offline", handleOffline);
      document.removeEventListener("visibilitychange", handleVisibility);
    };
  }, [previewMode, refreshMap, refreshQueues]);

  useEffect(() => {
    if (previewMode) return undefined;
    const timer = window.setInterval(() => {
      if (lastVerifiedAt && Date.now() - lastVerifiedAt > 15_000) {
        setFreshness((current) => current === "live" ? "stale" : current);
      }
    }, 1_000);
    return () => window.clearInterval(timer);
  }, [lastVerifiedAt, previewMode]);

  useEffect(() => {
    if (panel === "none" && !selectedSection) return undefined;
    const timer = window.setTimeout(() => {
      const id = panel !== "none"
        ? panel === "edit" ? "edit-reservation-title"
          : panel === "direct" ? "direct-add-title"
            : panel === "hold" ? "hold-title"
              : panel === "hold-detail" ? "hold-detail-title"
                : "open-cell-title"
        : "queue-detail-title";
      document.getElementById(id)?.focus();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [detailLoading, holdDetailLoading, panel, selectedSection]);

  const ensureMembers = useCallback(async (): Promise<void> => {
    if (membersLoadedRef.current || previewMode) return;
    if (membersInFlightRef.current) return membersInFlightRef.current;
    const work = (async () => {
      try {
        const next = await partnerFetch<RoomConsoleMember[]>("/api/rooms/console/members");
        setMembers(next);
        membersLoadedRef.current = true;
      } catch (nextError) {
        setError(formatError(nextError));
      }
    })();
    const tracked = work.finally(() => {
      if (membersInFlightRef.current === tracked) membersInFlightRef.current = null;
    });
    membersInFlightRef.current = tracked;
    return tracked;
  }, [previewMode]);

  function setActionDraft(key: string, value: string): void {
    setActionDrafts((current) => ({ ...current, [key]: value }));
  }

  function actionDraft(key: string): string {
    return actionDrafts[key] ?? "";
  }

  function setBusy(key: string, value: boolean): void {
    setBusyKeys((current) => value
      ? current.includes(key) ? current : [...current, key]
      : current.filter((item) => item !== key));
  }

  async function runMutation(
    key: string,
    path: string,
    method: "POST" | "PATCH" | "DELETE" = "POST",
    body?: Record<string, unknown>,
    success = "Coordinator action saved.",
  ): Promise<boolean> {
    if (!canMutate || busyKeys.includes(key)) return false;
    if (previewMode) {
      setNotice(success);
      return true;
    }
    setBusy(key, true);
    setError("");
    setConflicts([]);
    try {
      await partnerFetch(path, {
        method,
        ...(body ? { body: JSON.stringify(body) } : {}),
      });
      setNotice(success);
      await refreshMap();
      await refreshQueues();
      await refreshSummary(true);
      return true;
    } catch (nextError) {
      setError(formatError(nextError));
      if (nextError instanceof PartnerHttpError && Array.isArray(nextError.details?.conflicts)) {
        setConflicts(nextError.details.conflicts.flatMap((item) => {
          const conflict = asRecord(item);
          const kind = stringValue(conflict.kind);
          const start = stringValue(conflict.start);
          const end = stringValue(conflict.end);
          return kind && start && end ? [{ kind, start, end }] : [];
        }));
      }
      return false;
    } finally {
      setBusy(key, false);
    }
  }

  async function changeDate(date: string): Promise<void> {
    if (date === selectedDateRef.current) return;
    selectedDateRef.current = date;
    setSelectedDate(date);
    mapHealthyRef.current = false;
    queueHealthyRef.current = false;
    setMapVerified(false);
    setSelectedSection(null);
    setPanel("none");
    setError("");
    if (previewMode) {
      setMap(previewMapForDate(initialMapRef.current, date));
      setQueues((current) => current ? { ...current, date } : current);
      mapHealthyRef.current = true;
      queueHealthyRef.current = true;
      setMapVerified(true);
      setFreshness("live");
      return;
    }
    setFreshness(navigator.onLine ? "reconnecting" : "offline");
    const mapGeneration = ++mapGenerationRef.current;
    const queueGeneration = ++queueGenerationRef.current;
    await startMapRequest(date, mapGeneration);
    await startQueueRequest(date, queueGeneration);
  }

  async function openReservation(reservationId: string): Promise<void> {
    rememberFocus();
    setPanel("edit");
    setSelectedSection(null);
    setDetail(null);
    setEditDraft(null);
    setError("");
    setDetailLoading(true);
    try {
      const next = previewMode
        ? previewFixtures?.details[reservationId]
        : await partnerFetch<RoomConsoleReservationDetail>(`/api/rooms/console/reservations/${encodeURIComponent(reservationId)}`);
      if (!next) throw new Error("Reservation detail is not available in this preview.");
      setDetail(next);
      setEditDraft(editDraftFor(next));
      await ensureMembers();
    } catch (nextError) {
      setError(formatError(nextError));
    } finally {
      setDetailLoading(false);
    }
  }

  async function openHoldDetail(holdId: string): Promise<void> {
    rememberFocus();
    setPanel("hold-detail");
    setHoldDetail(null);
    setError("");
    setHoldDetailLoading(true);
    try {
      const next = previewMode
        ? previewFixtures?.holds[holdId]
        : await partnerFetch<RoomManualHoldDetail>(`/api/rooms/console/holds/${encodeURIComponent(holdId)}`);
      if (!next) throw new Error("Hold detail is not available in this preview.");
      setHoldDetail(next);
    } catch (nextError) {
      setError(formatError(nextError));
    } finally {
      setHoldDetailLoading(false);
    }
  }

  async function openDirectAdd(options: { resourceType?: RoomResourceType; unitId?: string; start?: string; end?: string; ownerUserId?: string } = {}): Promise<void> {
    rememberFocus();
    setPanel("direct");
    setSelectedSection(null);
    setDirectDraft({
      ...defaultDirectDraft(selectedDateRef.current, options.resourceType ?? resource, options.unitId ?? ""),
      start: options.start ?? "10:00",
      end: options.end ?? "11:00",
      ownerUserId: options.ownerUserId ?? "",
    });
    setError("");
    await ensureMembers();
  }

  async function openHold(options: { resourceType?: RoomResourceType; unitId?: string; start?: string; end?: string } = {}): Promise<void> {
    rememberFocus();
    setPanel("hold");
    setSelectedSection(null);
    setHoldDraft({
      ...defaultHoldDraft(selectedDateRef.current, options.resourceType ?? resource, options.unitId ?? ""),
      start: options.start ?? "10:00",
      end: options.end ?? "11:00",
    });
    setError("");
  }

  function closePanel(): void {
    setPanel("none");
    setDetail(null);
    setHoldDetail(null);
    setError("");
    window.setTimeout(restoreFocus, 0);
  }

  function mutationAttributes(key: string, blocked = false): { disabled: boolean; "aria-describedby": string; "aria-busy": boolean | undefined } {
    return {
      disabled: blocked || !canMutate || busyKeys.includes(key),
      "aria-describedby": "console-freshness-message console-action-status",
      "aria-busy": busyKeys.includes(key) || undefined,
    };
  }

  function openQueueDetail(section: SelectedSection): void {
    rememberFocus();
    setSelectedSection(section);
  }

  function closeQueueDetail(): void {
    setSelectedSection(null);
    window.setTimeout(restoreFocus, 0);
  }

  function renderMapCell(unit: RoomConsoleMapProjection["units"][number], slot: string): ReactNode {
    const slotEnd = timeValue(minutes(slot) + 30);
    const service = map.serviceBands.find((band) => overlaps(minutes(slot), minutes(slotEnd), minutes(band.start), minutes(band.end)));
    const closure = map.closures.find((band) => overlaps(minutes(slot), minutes(slotEnd), minutes(band.start), minutes(band.end)));
    const reservation = reservationForCell(map, selectedDate, unit.id, slot);
    const hold = holdForCell(map, selectedDate, unit.id, slot);
    const restoration = restorationForCell(map, selectedDate, unit.id, slot);
    const startOfSpan = (start: string) => minutes(start) === minutes(slot);
    if (!mapVerified || map.date !== selectedDate) {
      return <span className={styles.blockedCell} key={`${unit.id}-${slot}`}><span>Unverified</span><small>Refresh to load</small></span>;
    }
    if (reservation) {
      const legacyHold = reservation.purpose === "blocked";
      const legacy = reservation.status === "pending_legacy";
      const checkIn = startOfSpan(reservation.start)
        ? reservation.checkInState === "not_checked_in" ? "Not checked in" : reservation.checkInState === "checked_in" ? "Here" : ""
        : "";
      return <button className={`${styles.reservedCell} ${legacy || legacyHold ? styles.legacyCell : ""}`} key={`${unit.id}-${slot}`} type="button" onClick={() => void openReservation(reservation.id)} aria-label={`${legacyHold ? "Legacy hold" : legacy ? "Legacy reservation" : "Reserved"} on ${unit.label} at ${timeLabel(slot)}`}><span>{legacyHold ? "Hold (legacy)" : legacy ? "Legacy" : startOfSpan(reservation.start) ? reservation.ownerDisplayName : "Reserved"}</span><small>{legacy ? "Approve legacy" : legacyHold ? "Note only" : startOfSpan(reservation.start) ? `${reservation.purposeLabel}${checkIn ? ` · ${checkIn}` : ""}` : "Reserved"}</small></button>;
    }
    if (hold) {
      return <button className={styles.holdCell} key={`${unit.id}-${slot}`} type="button" onClick={() => void openHoldDetail(hold.id)} aria-label={`${hold.label} hold on ${unit.label} at ${timeLabel(slot)}`}><span>{hold.kind === "coordinator_reserved" ? "Hold" : holdKindLabel(hold.kind)}</span><small>{startOfSpan(hold.start) ? hold.label : "Reserved"}</small></button>;
    }
    if (restoration) {
      return <button className={styles.restorationCell} key={`${unit.id}-${slot}`} type="button" onClick={() => setNotice(`Restoration hold owed to ${restoration.publicName}.`)} aria-label={`Restoration hold owed to ${restoration.publicName} on ${unit.label} at ${timeLabel(slot)}`}><span>Restoration</span><small>{startOfSpan(restoration.start) ? `Owed to ${restoration.publicName}` : "Reserved"}</small></button>;
    }
    if (service || closure) {
      return <span className={styles.blockedCell} key={`${unit.id}-${slot}`}><span>Unavailable</span><small>{service?.label ?? closure?.label}</small></span>;
    }
    return <button className={styles.openCell} key={`${unit.id}-${slot}`} type="button" onClick={() => { rememberFocus(); setPanel("open-cell"); setDirectDraft((current) => ({ ...current, resourceType: unit.resourceType, unitId: unit.id, date: selectedDate, start: slot, end: slotEnd })); setHoldDraft((current) => ({ ...current, resourceType: unit.resourceType, unitId: unit.id, date: selectedDate, start: slot, end: slotEnd })); }} aria-label={`${unit.label} open at ${timeLabel(slot)}`}><span>Open</span><small>Act on this span</small></button>;
  }

  function renderMap(): ReactNode {
    const resourceName = RESOURCE_TABS.find((tab) => tab.id === resource)?.label ?? "Resources";
    return <section className={styles.mapCard} aria-labelledby="console-map-title" data-map-date={map.date}>
      <div className={styles.mapHeader}><div><strong id="console-map-title">{dateLabel(selectedDate)}</strong><span>10:00 AM–11:00 PM · full-day operations map</span></div><span>{map.lastUpdatedAt ? `Data updated ${new Date(map.lastUpdatedAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}` : "Verification timestamp unavailable"}</span></div>
      <div className={styles.resourceTabs} role="group" aria-label="Coordinator map resource">
        {RESOURCE_TABS.map((tab) => <button type="button" key={tab.id} aria-pressed={resource === tab.id} className={resource === tab.id ? styles.tabActive : ""} onClick={() => setResource(tab.id)}><span>{tab.label}</span><small>{map.units.filter((unit) => unit.resourceType === tab.id).length} units · {tab.detail}</small></button>)}
      </div>
      <div className={styles.timeline} role="region" aria-label={`${resourceName} full-day coordinator schedule`} tabIndex={0}>
        {!mapVerified || map.date !== selectedDate ? <div className={styles.unverifiedOverlay}>Schedule not verified — refresh to load</div> : null}
        <div className={styles.timelineInner} style={{ "--room-unit-count": activeUnits.length } as CSSProperties}>
          <div className={styles.timelineHeader}><span>Time</span>{activeUnits.map((unit) => <span key={unit.id}>{unit.label}</span>)}</div>
          {TIME_SLOTS.map((slot) => {
            const bands = [
              ...map.serviceBands.filter((band) => minutes(band.start) === minutes(slot)).map((band) => ({ label: band.label, start: band.start, end: band.end })),
              ...map.closures.filter((band) => minutes(band.start) === minutes(slot)).map((band) => ({ label: band.label, start: band.start, end: band.end })),
            ];
            return <div className={styles.timelineGroup} key={slot}>{bands.map((band) => <div className={styles.serviceBandRow} key={`${slot}-${band.label}-${band.start}`}><strong>{band.label}</strong><span>{timeLabel(band.start)}–{timeLabel(band.end)}</span></div>)}<div className={styles.timelineRow}><time dateTime={`${selectedDate}T${slot}:00`}>{timeLabel(slot)}</time>{activeUnits.map((unit) => renderMapCell(unit, slot))}</div></div>;
          })}
        </div>
      </div>
      <div className={styles.actionStrip}><span><ShieldCheck aria-hidden="true" /> Open cells stay conflict-checked. Choose the member before a direct add.</span><div>{map.capabilities.features.memberBooking ? <button type="button" className={styles.secondaryButton} {...mutationAttributes("open-direct-add")} onClick={() => void openDirectAdd()}>Direct add</button> : null}<button type="button" className={styles.primaryButton} {...mutationAttributes("open-hold")} onClick={() => void openHold()}>Add hold <ArrowRight aria-hidden="true" /></button></div></div>
    </section>;
  }

  function renderSummary(): ReactNode {
    const activeSpans = map.reservations.filter((reservation) => reservation.status === "confirmed" || reservation.status === "pending_legacy").length + map.holds.length + map.restorationHolds.length;
    const pushCount = summary?.pushFailures.open ?? queueFor(queues, "pushFailures").count;
    return <div className={styles.summaryCard}><span className={styles.kicker}>PRIVATE SUMMARY</span><strong>{activeSpans} active spans</strong><span>{summary?.lastMinuteChanges ?? 0} last-minute changes · {pushCount} open push follow-ups</span><span>Oldest queue age: {oldestQueueAge} minutes</span></div>;
  }

  function renderRail(): ReactNode {
    const loading = queues === null;
    return <aside className={styles.queueRail} aria-label="Coordinator operations queues">
      {loading ? <p className={styles.notice}>Loading queues…</p> : null}
      {renderSummary()}
      {QUEUES.map(({ id, label, Icon }) => {
        const queue = queueFor(queues, id);
        return <button type="button" key={id} className={`${styles.queueRow} ${!queue.available ? styles.queueDisabled : ""}`} disabled={loading || !queue.available} aria-pressed={selectedSection === id} onClick={() => openQueueDetail(id)}><Icon aria-hidden="true" /><span><strong>{label}</strong><small>{loading ? "…" : queue.available ? `${queue.count} open` : "Not enabled"}</small></span><ChevronRight aria-hidden="true" /></button>;
      })}
      {queues?.coordinators.available ? <button type="button" className={styles.queueRow} aria-pressed={selectedSection === "coordinators"} onClick={() => openQueueDetail("coordinators")}><Users aria-hidden="true" /><span><strong>Coordinators</strong><small>{queues.coordinators.items.length} active</small></span><ChevronRight aria-hidden="true" /></button> : null}
    </aside>;
  }

  function renderAccessQueue(items: unknown[]): ReactNode {
    const accessItems = items as RoomAccessRequest[];
    if (!map.capabilities.canAppointCoordinators) return <p className={styles.notice}>Administrator review required.</p>;
    return <div className={styles.itemList}>{accessItems.length ? accessItems.map((item) => <article className={styles.queueItem} key={item.id}><strong>{item.requesterDisplayName}</strong><span>Rooms access request · {dateLabel(item.requestedAt.slice(0, 10), false)}</span><label>Review note<input value={actionDraft(`access:${item.id}`)} onChange={(event) => setActionDraft(`access:${item.id}`, event.target.value)} /></label><div className={styles.buttonRow}><button type="button" className={styles.primaryButton} {...mutationAttributes(`access-approve:${item.id}`)} onClick={() => void runMutation(`access-approve:${item.id}`, `/api/rooms/access-requests/${encodeURIComponent(item.id)}/review`, "POST", { decision: "approve", reason: actionDraft(`access:${item.id}`) }, "Access request approved.")}>Approve</button><button type="button" className={styles.secondaryButton} {...mutationAttributes(`access-decline:${item.id}`)} onClick={() => void runMutation(`access-decline:${item.id}`, `/api/rooms/access-requests/${encodeURIComponent(item.id)}/review`, "POST", { decision: "decline", reason: actionDraft(`access:${item.id}`) }, "Access request declined.")}>Decline</button></div></article>) : <p>No access requests are waiting.</p>}</div>;
  }

  function renderOverridesQueue(items: unknown[]): ReactNode {
    return <div className={styles.itemList}>{items.length ? items.map((rawItem) => {
      const item = asRecord(rawItem);
      const id = stringValue(item.id);
      const resolution = overrideResolutions[id] ?? "equivalent_move";
      const exceptionalNeed = actionDraft(`override-exceptional:${id}`) === "true" || (actionDraft(`override-exceptional:${id}`) === "" && item.exceptionalNeed === true);
      const exceptionalJustification = actionDraft(`override-justification:${id}`) || stringValue(item.exceptionalJustification);
      const competingCount = typeof item.competingCount === "number"
        ? item.competingCount
        : items.filter((candidate) => {
          const other = asRecord(candidate);
          return other.id !== id
            && other.date === item.date
            && other.start === item.start
            && other.end === item.end
            && other.resourceType === item.resourceType;
        }).length;
      return <article className={styles.queueItem} key={id}><div className={styles.itemHeading}><strong>{purposeLabel(stringValue(item.purpose))}</strong><span>Priority {String(item.effectivePriorityLevel ?? item.priorityLevel ?? "—")}</span></div><span>{stringValue(item.requesterDisplayName, "Requester")} · {stringValue(item.displacedDisplayName, "Owner")}</span><span>{dateLabel(stringValue(item.date), false)} · {timeLabel(stringValue(item.start, "10:00"))}–{timeLabel(stringValue(item.end, "11:00"))} · {stringValue(item.resourceType, "resource")} · {competingCount} competing</span><div className={styles.notice}><strong>Coordinator-only reasons</strong><span>{stringValue(item.operationalReason, "Operational reason unavailable.")}</span><span>{stringValue(item.slotReason, "Slot reason unavailable.")}</span></div>{item.staleTargetVersion === true ? <div className={styles.warning}>Stale target warning — reload before deciding.</div> : null}<fieldset><legend>Resolution ladder</legend><div className={styles.choiceGrid}>{["equivalent_move", "shortening", "cancellation", "replacement_offer"].map((value) => <label className={styles.choice} key={value}><input type="radio" name={`resolution-${id}`} checked={resolution === value} onChange={() => setOverrideResolutions((current) => ({ ...current, [id]: value }))} />{value.replaceAll("_", " ")}</label>)}</div></fieldset><label>Decision note<input value={actionDraft(`override:${id}`)} onChange={(event) => setActionDraft(`override:${id}`, event.target.value)} /></label><label className={styles.choice}><input type="checkbox" checked={exceptionalNeed} onChange={(event) => setActionDraft(`override-exceptional:${id}`, String(event.target.checked))} /> Exceptional need</label>{exceptionalNeed ? <label>Exceptional-need justification<input value={exceptionalJustification} required minLength={2} onChange={(event) => setActionDraft(`override-justification:${id}`, event.target.value)} /></label> : null}<div className={styles.buttonRow}><button type="button" className={styles.primaryButton} {...mutationAttributes(`override-approve:${id}`)} onClick={() => void runMutation(`override-approve:${id}`, `/api/rooms/overrides/${encodeURIComponent(id)}/decision`, "POST", { outcome: "approve", note: actionDraft(`override:${id}`), resolution, exceptionalNeed, exceptionalJustification }, "Priority override approved.")}>Approve</button><button type="button" className={styles.secondaryButton} {...mutationAttributes(`override-decline:${id}`)} onClick={() => void runMutation(`override-decline:${id}`, `/api/rooms/overrides/${encodeURIComponent(id)}/decision`, "POST", { outcome: "decline", note: actionDraft(`override:${id}`), resolution: null, exceptionalNeed: false, exceptionalJustification: "" }, "Priority override declined.")}>Decline</button></div><label>Corrected category<select value={actionDraft(`reclassify-purpose:${id}`) || stringValue(item.purpose, "contact")} onChange={(event) => setActionDraft(`reclassify-purpose:${id}`, event.target.value)}>{DIRECT_PURPOSE_OPTIONS.map((option) => <option key={option.id} value={option.id}>{option.label}</option>)}</select></label><button type="button" className={styles.linkButton} {...mutationAttributes(`override-reclassify:${id}`)} onClick={() => void runMutation(`override-reclassify:${id}`, `/api/rooms/overrides/${encodeURIComponent(id)}/reclassify`, "POST", { correctedPurpose: actionDraft(`reclassify-purpose:${id}`) || stringValue(item.purpose, "contact"), reason: actionDraft(`override:${id}`) }, "Priority request reclassified.")}>Reclassify with note</button></article>;
    }) : <p>No priority overrides are waiting.</p>}</div>;
  }

  function renderAppealsQueue(items: unknown[]): ReactNode {
    if (!map.capabilities.canAppointCoordinators) return <p className={styles.notice}>Administrator decisions are read-only to coordinators.</p>;
    return <div className={styles.itemList}>{(items as RoomConsoleAppealItem[]).length ? (items as RoomConsoleAppealItem[]).map((item) => <article className={styles.queueItem} key={item.appealId}><strong>{item.priorityCategory}</strong><span>{item.requesterPublicName} · submitted {dateLabel(item.submittedAt.slice(0, 10), false)}</span><label>Decision note<input value={actionDraft(`appeal:${item.appealId}`)} onChange={(event) => setActionDraft(`appeal:${item.appealId}`, event.target.value)} /></label><div className={styles.buttonRow}><button type="button" className={styles.primaryButton} {...mutationAttributes(`appeal-uphold:${item.appealId}`)} onClick={() => void runMutation(`appeal-uphold:${item.appealId}`, `/api/rooms/override-appeals/${encodeURIComponent(item.appealId)}/decision`, "POST", { outcome: "uphold", note: actionDraft(`appeal:${item.appealId}`) }, "Appeal upheld.")}>Uphold</button><button type="button" className={styles.secondaryButton} {...mutationAttributes(`appeal-reverse:${item.appealId}`)} onClick={() => void runMutation(`appeal-reverse:${item.appealId}`, `/api/rooms/override-appeals/${encodeURIComponent(item.appealId)}/decision`, "POST", { outcome: "reverse", note: actionDraft(`appeal:${item.appealId}`) }, "Appeal reversal recorded.")}>Reverse</button></div></article>) : <p>No appeals are waiting.</p>}</div>;
  }

  function renderWaitlistQueue(items: unknown[]): ReactNode {
    return <div className={styles.itemList}><div className={styles.queueItem}><p>Process the existing sweep. Live offers keep their 15-minute promise.</p><button type="button" className={styles.primaryButton} {...mutationAttributes("waitlist-process")} onClick={() => void runMutation("waitlist-process", "/api/rooms/console/waitlist/process", "POST", undefined, "Waitlist sweep processed.")}>Process waitlist now</button></div>{(items as RoomConsoleWaitlistItem[]).map((item) => <article className={styles.queueItem} key={item.entryId}><strong>#{item.position} · {item.publicName}</strong><span>Priority {item.priorityLevel} · {item.resourceType} · {timeLabel(item.start)}–{timeLabel(item.end)} · {item.state}</span>{item.offer ? <small>Offer expires {new Date(item.offer.expiresAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}</small> : null}</article>)}</div>;
  }

  function renderTransfersQueue(items: unknown[]): ReactNode {
    return <div className={styles.itemList}>{(items as RoomConsoleTransferItem[]).length ? (items as RoomConsoleTransferItem[]).map((item) => <article className={styles.queueItem} key={item.offerId}><strong>{item.resourceLabel}</strong><span>{item.fromPublicName}{item.toPublicName ? ` → ${item.toPublicName}` : ""} · {timeLabel(item.start)}–{timeLabel(item.end)}</span><label>Why revoke this offer?<input value={actionDraft(`transfer:${item.offerId}`)} onChange={(event) => setActionDraft(`transfer:${item.offerId}`, event.target.value)} /></label><button type="button" className={styles.secondaryButton} {...mutationAttributes(`transfer-revoke:${item.offerId}`)} onClick={() => void runMutation(`transfer-revoke:${item.offerId}`, `/api/rooms/console/transfers/${encodeURIComponent(item.offerId)}/revoke`, "POST", { reason: actionDraft(`transfer:${item.offerId}`) }, "Transfer offer revoked.")}>Revoke offer</button></article>) : <p>No pending transfers are waiting.</p>}</div>;
  }

  function renderIssuesQueue(items: unknown[]): ReactNode {
    return <div className={styles.itemList}>{items.length ? items.map((rawItem) => {
      const item = asRecord(rawItem);
      const id = stringValue(item.id);
      const unitId = stringValue(item.resourceUnitId);
      return <article className={styles.queueItem} key={id}><strong>{stringValue(item.unitLabel, "Resource issue")}</strong><span>{stringValue(item.reportText, "Issue report received.")}</span><span>{stringValue(item.resourceUnitId, "Unit unavailable")} · reported {stringValue(item.reportedAt, "time unavailable")}</span><div className={styles.buttonRow}><button type="button" className={styles.secondaryButton} {...mutationAttributes(`issue-ack:${id}`)} onClick={() => void runMutation(`issue-ack:${id}`, `/api/rooms/issue-reports/${encodeURIComponent(id)}/acknowledge`, "POST", { note: "Acknowledged by coordinator." }, "Issue acknowledged only — no hold was created.")}>Acknowledge only — no hold</button><button type="button" className={styles.linkButton} {...mutationAttributes(`issue-hold:${id}`)} onClick={() => void openHold({ unitId, resourceType: (stringValue(item.resourceType, resource) as RoomResourceType) })}>Open separate hold editor</button></div></article>;
    }) : <p>No resource issues are waiting.</p>}</div>;
  }

  function renderPushFailuresQueue(items: unknown[]): ReactNode {
    return <div className={styles.itemList}>{(items as RoomConsolePushFailure[]).length ? (items as RoomConsolePushFailure[]).map((item) => <article className={styles.queueItem} key={item.notificationId}><div className={styles.itemHeading}><strong>{item.kind}</strong><span>{item.outcome}</span></div><span>{item.recipientPublicName} · {item.failureCode ?? "delivery unavailable"}{item.lastMinute ? " · last-minute" : ""}</span><span>{item.retries} retries{item.lastRetryAt ? ` · last ${new Date(item.lastRetryAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}` : ""}</span><div className={styles.buttonRow}><button type="button" className={styles.primaryButton} {...mutationAttributes(`push-retry:${item.notificationId}`)} onClick={() => void runMutation(`push-retry:${item.notificationId}`, `/api/rooms/console/push-failures/${encodeURIComponent(item.notificationId)}/retry`, "POST", undefined, "Generic alert retry attempted.")}>Retry generic alert</button><button type="button" className={styles.secondaryButton} {...mutationAttributes(`push-resolve:${item.notificationId}`)} onClick={() => void runMutation(`push-resolve:${item.notificationId}`, `/api/rooms/console/push-failures/${encodeURIComponent(item.notificationId)}/resolve`, "POST", { reason: actionDraft(`push:${item.notificationId}`) }, "Push follow-up marked complete.")}>Mark follow-up complete</button>{item.reservationId ? <button type="button" className={styles.linkButton} onClick={() => void openReservation(item.reservationId!)}>Edit reservation</button> : null}</div><label>Why complete the follow-up?<input value={actionDraft(`push:${item.notificationId}`)} onChange={(event) => setActionDraft(`push:${item.notificationId}`, event.target.value)} /></label></article>) : <p>No push failures are waiting.</p>}</div>;
  }

  function renderRestorationsQueue(items: unknown[]): ReactNode {
    return <div className={styles.itemList}>{(items as RoomConsoleRestorationHold[]).length ? (items as RoomConsoleRestorationHold[]).map((item) => <article className={styles.queueItem} key={item.holdId}><strong>Owed to {item.publicName}</strong><span>{item.resourceType}{item.unitId ? ` · ${item.unitId}` : ""} · {item.date} · {timeLabel(item.start)}–{timeLabel(item.end)}</span><small>Expires {new Date(item.expiresAt).toLocaleString([], { dateStyle: "medium", timeStyle: "short" })}</small></article>) : <p>No open restoration holds are waiting.</p>}</div>;
  }

  function renderMisuseQueue(items: unknown[]): ReactNode {
    if (!map.capabilities.canAppointCoordinators) return <p className={styles.notice}>Administrator review required.</p>;
    const suspensions = items as RoomConsoleSuspension[];
    return <div className={styles.itemList}>{suspensions.map((item) => <article className={styles.queueItem} key={item.suspensionId}><strong>{item.displayName}</strong><span>Active until {new Date(item.endsAt).toLocaleString()}</span><label>Lift note<input value={actionDraft(`lift:${item.suspensionId}`)} onChange={(event) => setActionDraft(`lift:${item.suspensionId}`, event.target.value)} /></label><button type="button" className={styles.secondaryButton} {...mutationAttributes(`lift:${item.suspensionId}`)} onClick={() => void runMutation(`lift:${item.suspensionId}`, `/api/rooms/override-suspensions/${encodeURIComponent(item.suspensionId)}/lift`, "POST", { reason: actionDraft(`lift:${item.suspensionId}`) }, "Override privileges lifted.")}>Lift</button></article>)}<form className={styles.formCard} onSubmit={(event) => { event.preventDefault(); void runMutation("suspend", "/api/rooms/override-suspensions", "POST", { userId: actionDraft("suspend-user"), reason: actionDraft("suspend-note"), endsAt: actionDraft("suspend-ends") }, "Override privileges suspended."); }}><h3>Suspend override privileges</h3><label>Member<select value={actionDraft("suspend-user")} onChange={(event) => setActionDraft("suspend-user", event.target.value)}><option value="">Choose a member</option>{members.map((member) => <option key={member.id} value={member.id}>{member.displayName}</option>)}</select></label><label>Why suspend privileges?<input value={actionDraft("suspend-note")} onChange={(event) => setActionDraft("suspend-note", event.target.value)} /></label><label>Ends at<input type="datetime-local" value={actionDraft("suspend-ends")} onChange={(event) => setActionDraft("suspend-ends", event.target.value)} /></label><button type="submit" className={styles.primaryButton} {...mutationAttributes("suspend")}>Suspend</button></form></div>;
  }

  function renderCoordinators(): ReactNode {
    const coordinatorItems = queues?.coordinators.items.map(asRecord).filter((item) => item.endedAt === null) ?? [];
    const candidates = queues?.coordinators.candidates.map(asRecord) ?? [];
    return <div className={styles.itemList}>{coordinatorItems.map((item) => <article className={styles.queueItem} key={stringValue(item.id)}><strong>{stringValue(item.displayName)}</strong><span>Active Room Coordinator</span><label>Why end this appointment?<input value={actionDraft(`coordinator-end:${stringValue(item.id)}`)} onChange={(event) => setActionDraft(`coordinator-end:${stringValue(item.id)}`, event.target.value)} /></label><button type="button" className={styles.secondaryButton} {...mutationAttributes(`coordinator-end:${stringValue(item.id)}`)} onClick={() => void runMutation(`coordinator-end:${stringValue(item.id)}`, "/api/rooms/coordinators", "DELETE", { appointmentId: stringValue(item.id), reason: actionDraft(`coordinator-end:${stringValue(item.id)}`) }, "Coordinator appointment ended.")}>End appointment</button></article>)}<form className={styles.formCard} onSubmit={(event) => { event.preventDefault(); void runMutation("coordinator-appoint", "/api/rooms/coordinators", "POST", { userId: actionDraft("coordinator-candidate"), reason: actionDraft("coordinator-note") }, "Coordinator appointed."); }}><h3>Appoint from candidates</h3><label>Member<select value={actionDraft("coordinator-candidate")} onChange={(event) => setActionDraft("coordinator-candidate", event.target.value)}><option value="">Choose a member</option>{candidates.map((item) => <option key={stringValue(item.id)} value={stringValue(item.id)}>{stringValue(item.displayName)}</option>)}</select></label><label>Appointment note<input value={actionDraft("coordinator-note")} onChange={(event) => setActionDraft("coordinator-note", event.target.value)} /></label><button type="submit" className={styles.primaryButton} {...mutationAttributes("coordinator-appoint")}>Appoint coordinator</button></form></div>;
  }

  function renderQueueDetail(): ReactNode {
    if (!selectedSection) return null;
    if (selectedSection === "coordinators") return <QueueDetailShell label="Coordinators" onBack={closeQueueDetail}>{renderCoordinators()}</QueueDetailShell>;
    const definition = QUEUES.find((queue) => queue.id === selectedSection);
    if (!definition) return null;
    const queue = queueFor(queues, selectedSection);
    let content: ReactNode;
    if (!queue.available) content = <p className={styles.notice}>Not enabled</p>;
    else if (selectedSection === "access") content = renderAccessQueue(queue.items);
    else if (selectedSection === "overrides") content = renderOverridesQueue(queue.items);
    else if (selectedSection === "appeals") content = renderAppealsQueue(queue.items);
    else if (selectedSection === "waitlist") content = renderWaitlistQueue(queue.items);
    else if (selectedSection === "transfers") content = renderTransfersQueue(queue.items);
    else if (selectedSection === "issues") content = renderIssuesQueue(queue.items);
    else if (selectedSection === "pushFailures") content = renderPushFailuresQueue(queue.items);
    else if (selectedSection === "restorations") content = renderRestorationsQueue(queue.items);
    else content = renderMisuseQueue(queue.items);
    return <QueueDetailShell label={definition.label} count={queue.count} onBack={closeQueueDetail}>{content}</QueueDetailShell>;
  }

  function renderEditPanel(): ReactNode {
    if (detailLoading) return <section className={styles.panel} aria-labelledby="edit-reservation-title"><h2 id="edit-reservation-title" tabIndex={-1}>Edit reservation</h2><p>Loading the protected reservation detail…</p></section>;
    if (!detail || !editDraft) return <section className={styles.panel} aria-labelledby="edit-reservation-title"><h2 id="edit-reservation-title" tabIndex={-1}>Edit reservation</h2><p>Reservation detail is unavailable.</p></section>;
    const rowEditable = detail.editable.row;
    const units = map.units.filter((unit) => unit.resourceType === detail.allocations[0]?.resourceType);
    return <section className={styles.panel} aria-labelledby="edit-reservation-title"><div className={styles.panelHeader}><div><p className={styles.kicker}>COORDINATOR · RESERVATION</p><h2 id="edit-reservation-title" tabIndex={-1}>Edit reservation</h2></div><button type="button" className={styles.linkButton} onClick={closePanel}>Close</button></div><div className={styles.readOnlyLine}><strong>Date</strong><span>{dateLabel(detail.date)}</span><small>To move to another day: cancel, then Direct add.</small></div>{!rowEditable ? <div className={styles.warning}>{blockedReasonLabel(detail.editable.blockedReason)}</div> : null}<div className={styles.formGrid}><label>Start<input type="time" value={editDraft.start} disabled={!rowEditable || !canMutate} onChange={(event) => setEditDraft({ ...editDraft, start: event.target.value })} /></label><label>End<input type="time" value={editDraft.end} disabled={!rowEditable || !canMutate} onChange={(event) => setEditDraft({ ...editDraft, end: event.target.value })} /></label><label>Numbered unit<select value={editDraft.unitId} disabled={!rowEditable || !canMutate} onChange={(event) => setEditDraft({ ...editDraft, unitId: event.target.value })}><option value="any">Any available</option>{units.map((unit) => <option key={unit.id} value={unit.id}>{unit.label}</option>)}</select></label><label>Owner<select value={editDraft.ownerUserId} disabled={!rowEditable || !canMutate} onChange={(event) => setEditDraft({ ...editDraft, ownerUserId: event.target.value })}><option value="" disabled>Choose a member</option>{members.map((member) => <option key={member.id} value={member.id}>{member.displayName}</option>)}</select></label><label>Purpose<select value={editDraft.purpose} disabled={!rowEditable || !canMutate} onChange={(event) => setEditDraft({ ...editDraft, purpose: editablePurpose(event.target.value) })}>{PURPOSE_OPTIONS.map((option) => <option key={option.id} value={option.id}>{option.label}</option>)}</select></label><label className={styles.fullField}>Details<textarea value={editDraft.details} disabled={!rowEditable || !canMutate} onChange={(event) => setEditDraft({ ...editDraft, details: event.target.value })} /></label><label className={styles.fullField}>Private note <span className={styles.fieldHint}>Server-only. Encrypted.</span><textarea value={editDraft.privateNote} disabled={!canMutate} onChange={(event) => setEditDraft({ ...editDraft, privateNote: event.target.value })} /></label><label className={styles.fullField}>Edit note<input value={editDraft.reason} disabled={!canMutate} required minLength={2} maxLength={500} onChange={(event) => setEditDraft({ ...editDraft, reason: event.target.value })} /></label></div><div className={styles.buttonRow}>{detail.status === "pending_legacy" ? <button type="button" className={styles.primaryButton} {...mutationAttributes("edit-approve-legacy")} onClick={() => void runMutation("edit-approve-legacy", "/api/rooms/manage", "POST", { action: "approve-legacy", reservationId: detail.id }, "Legacy reservation approved and audited.")}>Approve legacy</button> : null}<button type="button" className={styles.primaryButton} {...mutationAttributes("edit-save")} onClick={() => void runMutation("edit-save", `/api/rooms/console/reservations/${encodeURIComponent(detail.id)}`, "PATCH", { version: detail.version, reason: editDraft.reason, ...(rowEditable ? { start: editDraft.start, end: editDraft.end, unitId: editDraft.unitId, ...(editDraft.ownerUserId ? { ownerUserId: editDraft.ownerUserId } : {}), purpose: editDraft.purpose, details: editDraft.details } : {}), privateNote: editDraft.privateNote }, "Reservation edit saved and audited.")}>Save audited edit</button><button type="button" className={styles.secondaryButton} {...mutationAttributes("edit-cancel")} onClick={() => void runMutation("edit-cancel", "/api/rooms/manage", "POST", { action: "cancel", reservationId: detail.id, reason: editDraft.reason }, "Reservation cancelled.")}>Cancel</button><button type="button" className={styles.secondaryButton} {...mutationAttributes("edit-end")} onClick={() => void runMutation("edit-end", "/api/rooms/manage", "POST", { action: "end-early", reservationId: detail.id, end: editDraft.end }, "Reservation ended early.")}>End early</button></div></section>;
  }

  function renderDirectPanel(): ReactNode {
    const units = map.units.filter((unit) => unit.resourceType === directDraft.resourceType);
    return <section className={styles.panel} aria-labelledby="direct-add-title">
      <div className={styles.panelHeader}><div><p className={styles.kicker}>COORDINATOR · DIRECT ADD</p><h2 id="direct-add-title" tabIndex={-1}>Direct add</h2></div><button type="button" className={styles.linkButton} onClick={closePanel}>Close</button></div>
      <p className={styles.lede}>Choose a Rooms-approved member. The date stays inside the eligible service-day set and the server checks the complete span.</p>
      <div className={styles.formGrid}>
        <label>Owner<select value={directDraft.ownerUserId} disabled={!canMutate} onChange={(event) => setDirectDraft({ ...directDraft, ownerUserId: event.target.value })}><option value="">Choose a member</option>{members.map((member) => <option key={member.id} value={member.id}>{member.displayName}</option>)}</select></label>
        <label>Resource<select value={directDraft.resourceType} disabled={!canMutate} onChange={(event) => setDirectDraft({ ...directDraft, resourceType: event.target.value as RoomResourceType, unitId: "" })}>{RESOURCE_TABS.map((tab) => <option key={tab.id} value={tab.id}>{tab.label}</option>)}</select></label>
        <label>Unit<select value={directDraft.unitId} disabled={!canMutate} onChange={(event) => setDirectDraft({ ...directDraft, unitId: event.target.value })}><option value="">Any available</option>{units.map((unit) => <option key={unit.id} value={unit.id}>{unit.label}</option>)}</select></label>
        <label>Date<input value={directDraft.date} readOnly /></label>
        <label>Start<select value={directDraft.start} disabled={!canMutate} onChange={(event) => setDirectDraft({ ...directDraft, start: event.target.value })}>{TIME_SLOTS.slice(0, -1).map((value) => <option key={value}>{value}</option>)}</select></label>
        <label>End<select value={directDraft.end} disabled={!canMutate} onChange={(event) => setDirectDraft({ ...directDraft, end: event.target.value })}>{TIME_SLOTS.slice(1).map((value) => <option key={value}>{value}</option>)}</select></label>
        <label>Purpose<select value={directDraft.purpose} disabled={!canMutate} onChange={(event) => setDirectDraft({ ...directDraft, purpose: editablePurpose(event.target.value) })}>{DIRECT_PURPOSE_OPTIONS.map((option) => <option key={option.id} value={option.id}>{option.label}</option>)}</select></label>
        <label className={styles.fullField}>Purpose details when needed<textarea value={directDraft.purposeDetails} disabled={!canMutate} maxLength={240} onChange={(event) => setDirectDraft({ ...directDraft, purposeDetails: event.target.value })} /></label>
      </div>
      <div className={styles.buttonRow}><button type="button" className={styles.primaryButton} {...mutationAttributes("direct-submit", !directDraft.ownerUserId)} onClick={() => void runMutation("direct-submit", "/api/rooms/manage", "POST", { action: "direct-add", ownerUserId: directDraft.ownerUserId, resourceType: directDraft.resourceType, preferredUnitId: directDraft.unitId || null, date: directDraft.date, start: directDraft.start, end: directDraft.end, purpose: directDraft.purpose, purposeDetails: directDraft.purposeDetails }, "Direct reservation added and audited.")}>Save direct add</button></div>
    </section>;
  }

  function renderHoldPanel(): ReactNode {
    const units = map.units.filter((unit) => unit.resourceType === holdDraft.resourceType);
    const activeHolds = map.holds.filter((hold) => hold.date === selectedDate);
    return <section className={styles.panel} aria-labelledby="hold-title">
      <div className={styles.panelHeader}><div><p className={styles.kicker}>COORDINATOR · MANUAL HOLD</p><h2 id="hold-title" tabIndex={-1}>Add hold</h2></div><button type="button" className={styles.linkButton} onClick={closePanel}>Close</button></div>
      <p className={styles.lede}>Holds are separate from issue reports and block capacity only for this numbered unit and span.</p>
      <div className={styles.formGrid}>
        <label>Kind<select value={holdDraft.kind} disabled={!canMutate} onChange={(event) => setHoldDraft({ ...holdDraft, kind: event.target.value as RoomHoldKind })}>{HOLD_KINDS.map((kind) => <option key={kind.id} value={kind.id}>{kind.label}</option>)}</select></label>
        <label>Unit<select value={holdDraft.unitId} disabled={!canMutate} onChange={(event) => setHoldDraft({ ...holdDraft, unitId: event.target.value })}><option value="">Choose a unit</option>{units.map((unit) => <option key={unit.id} value={unit.id}>{unit.label}</option>)}</select></label>
        <label>Date<input value={holdDraft.date} readOnly /></label>
        <label>Start<select value={holdDraft.start} disabled={!canMutate} onChange={(event) => setHoldDraft({ ...holdDraft, start: event.target.value })}>{TIME_SLOTS.slice(0, -1).map((value) => <option key={value}>{value}</option>)}</select></label>
        <label>End<select value={holdDraft.end} disabled={!canMutate} onChange={(event) => setHoldDraft({ ...holdDraft, end: event.target.value })}>{TIME_SLOTS.slice(1).map((value) => <option key={value}>{value}</option>)}</select></label>
        <label className={styles.fullField}>Label<input value={holdDraft.label} disabled={!canMutate} maxLength={160} onChange={(event) => setHoldDraft({ ...holdDraft, label: event.target.value })} /></label>
        <label className={styles.fullField}>Hold reason<textarea value={holdDraft.reason} disabled={!canMutate} minLength={2} maxLength={500} onChange={(event) => setHoldDraft({ ...holdDraft, reason: event.target.value })} /></label>
      </div>
      <div className={styles.buttonRow}><button type="button" className={styles.primaryButton} {...mutationAttributes("hold-submit")} onClick={() => void runMutation("hold-submit", "/api/rooms/console/holds", "POST", { resourceType: holdDraft.resourceType, unitId: holdDraft.unitId, date: holdDraft.date, start: holdDraft.start, end: holdDraft.end, kind: holdDraft.kind, label: holdDraft.label, reason: holdDraft.reason }, "Manual hold created. Reservations were not moved.")}>Create manual hold</button></div>
      <div className={styles.itemList}><h3>Active holds</h3>{activeHolds.length ? activeHolds.map((hold) => <article className={styles.queueItem} key={hold.id}><strong>{hold.label}</strong><span>{holdKindLabel(hold.kind)} · {hold.unitLabel} · {timeLabel(hold.start)}–{timeLabel(hold.end)}</span><button type="button" className={styles.secondaryButton} onClick={() => void openHoldDetail(hold.id)}>View hold</button></article>) : <p>No active holds for this date.</p>}</div>
    </section>;
  }

  function renderHoldDetailPanel(): ReactNode {
    return <section className={styles.panel} aria-labelledby="hold-detail-title"><div className={styles.panelHeader}><div><p className={styles.kicker}>COORDINATOR · HOLD DETAIL</p><h2 id="hold-detail-title" tabIndex={-1}>Hold detail</h2></div><button type="button" className={styles.linkButton} onClick={closePanel}>Close</button></div>{holdDetailLoading ? <p>Loading protected hold detail…</p> : holdDetail ? <div className={styles.detailCard}><strong>{holdDetail.label}</strong><span>{holdKindLabel(holdDetail.kind)} · {holdDetail.unitLabel} · {timeLabel(holdDetail.start)}–{timeLabel(holdDetail.end)}</span><p>{holdDetail.reason}</p><label>Why end this hold?<input value={actionDraft(`hold-end:${holdDetail.id}`)} onChange={(event) => setActionDraft(`hold-end:${holdDetail.id}`, event.target.value)} /></label><button type="button" className={styles.secondaryButton} {...mutationAttributes(`hold-end:${holdDetail.id}`)} onClick={() => void runMutation(`hold-end:${holdDetail.id}`, `/api/rooms/console/holds/${encodeURIComponent(holdDetail.id)}/end`, "POST", { endingReason: actionDraft(`hold-end:${holdDetail.id}`) }, "Manual hold ended and audited.")}>End hold</button></div> : <p>Hold detail is unavailable.</p>}</section>;
  }

  function renderOpenCellPanel(): ReactNode {
    return <section className={styles.panel} aria-labelledby="open-cell-title"><div className={styles.panelHeader}><div><p className={styles.kicker}>COORDINATOR · OPEN SPAN</p><h2 id="open-cell-title" tabIndex={-1}>Choose an action</h2></div><button type="button" className={styles.linkButton} onClick={closePanel}>Close</button></div><p className={styles.lede}>{dateLabel(selectedDate)} · {timeLabel(directDraft.start)}–{timeLabel(directDraft.end)} · {map.units.find((unit) => unit.id === directDraft.unitId)?.label ?? "selected resource"}</p><div className={styles.buttonRow}>{map.capabilities.features.memberBooking ? <button type="button" className={styles.primaryButton} {...mutationAttributes("open-cell-direct")} onClick={() => void openDirectAdd({ resourceType: directDraft.resourceType, unitId: directDraft.unitId, start: directDraft.start, end: directDraft.end })}>Direct add</button> : null}<button type="button" className={styles.secondaryButton} {...mutationAttributes("open-cell-hold")} onClick={() => void openHold({ resourceType: holdDraft.resourceType, unitId: holdDraft.unitId, start: holdDraft.start, end: holdDraft.end })}>Add hold</button></div></section>;
  }

  function renderPanel(): ReactNode {
    if (panel === "edit") return renderEditPanel();
    if (panel === "direct") return renderDirectPanel();
    if (panel === "hold") return renderHoldPanel();
    if (panel === "hold-detail") return renderHoldDetailPanel();
    if (panel === "open-cell") return renderOpenCellPanel();
    return null;
  }

  function renderOperationsSummary(): ReactNode {
    if (!summary) return <details className={styles.operationsSummary}><summary>Operations summary <ChevronDown aria-hidden="true" /></summary><p>Summary is loading.</p></details>;
    return <details className={styles.operationsSummary}><summary>Operations summary <ChevronDown aria-hidden="true" /></summary><div className={styles.summaryGrid}><span>Window</span><strong>{summary.windowDays} days</strong><span>Generated</span><strong>{new Date(summary.generatedAt).toLocaleString()}</strong><span>Last-minute changes</span><strong>{summary.lastMinuteChanges}</strong><span>Open push failures</span><strong>{summary.pushFailures.open}</strong><span>Push retries</span><strong>{summary.pushFailures.retried}</strong><span>Push resolutions</span><strong>{summary.pushFailures.resolved}</strong><span>Restoration holds created</span><strong>{summary.restorations.holdsCreated}</strong><span>Restoration claims</span><strong>{summary.restorations.claimed}</strong><span>Restoration expiries</span><strong>{summary.restorations.expired}</strong><span>Active misuse suspensions</span><strong>{summary.misuseFlags.activeSuspensions}</strong><span>Misuse suspensions in window</span><strong>{summary.misuseFlags.suspensionsInWindow}</strong><span>Coordinator edits</span><strong>{summary.coordinatorEdits}</strong><span>Manual holds created</span><strong>{summary.manualHoldsCreated}</strong><span>Active manual holds</span><strong>{summary.activeManualHolds}</strong><div className={styles.summaryWide}><strong>Queue ages</strong>{Object.entries(summary.queueAges).map(([key, value]) => <span key={key}>{key}: {value.pending} pending · {value.oldestAgeMinutes ?? "—"} min oldest</span>)}</div><div className={styles.summaryWide}><strong>Override outcomes</strong>{summary.outcomesByCategory.length ? summary.outcomesByCategory.map((item) => <span key={`${item.priorityLevel}-${item.outcome}`}>Priority {item.priorityLevel} · {item.outcome}: {item.count}</span>) : <span>None in this window.</span>}</div></div></details>;
  }

  return <div className={styles.canvas} data-console-freshness={freshness} data-preview={previewMode || undefined}><a className={styles.skipLink} href="#rooms-console-main">Skip to coordinator operations</a><div className={styles.shell}><header className={styles.header}><a className={styles.brand} href="/rooms"><span className={styles.brandMark} aria-hidden="true"><DoorOpen /></span><span><small>LV Zion</small><strong>Study Rooms</strong></span></a><div className={styles.headerStatus}><span role="status" aria-live="polite">{freshnessLabel(freshness)}</span>{lastVerifiedAt ? <span>Last verified {new Date(lastVerifiedAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}</span> : null}<button type="button" className={styles.secondaryButton} onClick={() => void refreshAll()}><RefreshCw aria-hidden="true" /> Refresh</button></div></header><main id="rooms-console-main" className={styles.content}><div className={styles.heroRow}><div><p className={styles.kicker}>COORDINATOR · PRIVATE OPERATIONS MAP</p><h1>See the whole day at once.</h1><p className={styles.lede}>Full-day timeline, numbered units, queues, and a private summary. Every edit is conflict-checked and audited.</p></div><div className={styles.privateBadge}><ShieldCheck aria-hidden="true" /><span>Protected workspace<br /><strong>{map.capabilities.accountRole}</strong></span></div></div><div className={styles.datePicker} aria-label="Eligible Study Rooms dates">{map.dates.map((date) => { const parts = dateParts(date); return <button type="button" key={date} aria-pressed={selectedDate === date} className={selectedDate === date ? styles.dateActive : ""} onClick={() => void changeDate(date)}><small>{parts.weekday}</small><strong>{parts.day}</strong><span>{parts.month}</span></button>; })}</div><div className={styles.freshnessLine} id="console-freshness-message"><span className={freshness === "live" ? styles.liveDot : styles.staleDot} aria-hidden="true" /><strong>{freshnessLabel(freshness)}</strong><span>{freshness === "live" ? "Actions are available." : "Verify the schedule before acting"}</span></div><div id="console-action-status" className={error ? styles.error : styles.notice} role="status" aria-live="polite">{error || notice || (freshness === "live" ? "" : "Verify the schedule before acting")}</div>{conflicts.length ? <ul className={styles.conflictList} aria-label="Generic hold conflicts">{conflicts.map((conflict, index) => <li key={`${conflict.kind}-${index}`}>{conflict.kind.replaceAll("_", " ")} · {timeLabel(conflict.start)}–{timeLabel(conflict.end)}</li>)}</ul> : null}<div className={styles.consoleLayout}><section>{renderMap()}{renderPanel()}{renderOperationsSummary()}</section><div className={`${styles.operationsSide} ${selectedSection ? styles.hasQueueDetail : ""}`}>{renderRail()}{selectedSection ? renderQueueDetail() : null}</div></div><footer className={styles.footerNotice}><ShieldCheck aria-hidden="true" /><span>Self-approval is blocked. Sensitive reasons stay server-only; affected members see only abbreviated category and notice.</span></footer></main></div></div>;
}

function QueueDetailShell({ label, count, onBack, children }: { label: string; count?: number; onBack: () => void; children: ReactNode }) {
  return <section className={styles.queueDetail} aria-labelledby="queue-detail-title"><button type="button" className={styles.linkButton} onClick={onBack}><ArrowLeft aria-hidden="true" /> Back to operations</button><div className={styles.queueDetailHeading}><ShieldCheck aria-hidden="true" /><span><strong>{count ?? ""}</strong><small>{label}</small></span></div><h2 id="queue-detail-title" tabIndex={-1}>{label}</h2>{children}</section>;
}
