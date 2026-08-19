// @vitest-environment jsdom
import { webcrypto } from "node:crypto";

import { act, type ComponentProps } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import type { RoomConsoleMapProjection, RoomConsoleQueuesProjection, RoomConsoleReservationDetail, RoomConsoleSummary } from "@/lib/rooms/types";

import { RoomsOperationsConsole } from "./RoomsOperationsConsole";

if (!globalThis.crypto?.subtle) {
  Object.defineProperty(globalThis, "crypto", { configurable: true, value: webcrypto });
}

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const units = [1, 2, 3, 4].map((number) => ({
  id: `room-${number}`,
  resourceType: "room" as const,
  unitNumber: number,
  label: `Study Room ${number}`,
}));

const reservation = {
  id: "rrsv_test",
  version: 7,
  date: "2026-08-01",
  start: "10:00",
  end: "11:00",
  status: "confirmed" as const,
  ownerUserId: "usr_grace",
  ownerDisplayName: "Grace Lee",
  purpose: "contact",
  purposeLabel: "Contact",
  hasDetails: false,
  hasPrivateNote: false,
  legacyBundle: false,
  allocations: [{ resourceType: "room" as const, unitId: "room-1", label: "Study Room 1" }],
  checkInState: "not_checked_in" as const,
  pendingOverride: false,
  pendingTransfer: false,
  started: true,
  editable: { note: true, row: false, blockedReason: "started" as const },
};

const detail: RoomConsoleReservationDetail = {
  ...reservation,
  details: "",
  privateNote: null,
};

function state<T>(items: T[], available = true) {
  return { available, count: items.length, items, oldestAgeMinutes: items.length ? 18 : null };
}

function queues(overrides: Partial<RoomConsoleQueuesProjection["queues"]> = {}): RoomConsoleQueuesProjection {
  return {
    date: "2026-08-01",
    generatedAt: "2026-08-01T18:00:00.000Z",
    queues: {
      access: state([], false),
      overrides: state([]),
      appeals: state([]),
      waitlist: state([]),
      transfers: state([]),
      issues: state([]),
      pushFailures: state([]),
      restorations: state([]),
      misuse: state([]),
      ...overrides,
    },
    coordinators: { available: false, items: [], candidates: [] },
  };
}

function summary(): RoomConsoleSummary {
  const queueAges = {
    access: { pending: 0, oldestAgeMinutes: null },
    overrides: { pending: 0, oldestAgeMinutes: null },
    appeals: { pending: 0, oldestAgeMinutes: null },
    waitlist: { pending: 0, oldestAgeMinutes: null },
    transfers: { pending: 0, oldestAgeMinutes: null },
    issues: { pending: 0, oldestAgeMinutes: null },
    pushFailures: { pending: 0, oldestAgeMinutes: null },
    restorations: { pending: 0, oldestAgeMinutes: null },
    misuse: { pending: 0, oldestAgeMinutes: null },
  };
  return {
    windowDays: 30,
    generatedAt: "2026-08-01T18:00:00.000Z",
    queueAges,
    outcomesByCategory: [],
    lastMinuteChanges: 2,
    pushFailures: { open: 1, retried: 2, resolved: 1 },
    restorations: { holdsCreated: 1, claimed: 1, expired: 0 },
    misuseFlags: { activeSuspensions: 1, suspensionsInWindow: 1 },
    coordinatorEdits: 3,
    manualHoldsCreated: 2,
    activeManualHolds: 1,
  };
}

function mapWith(overrides: Partial<RoomConsoleMapProjection> = {}): RoomConsoleMapProjection {
  return {
    date: "2026-08-01",
    dates: ["2026-08-01", "2026-08-04"],
    today: "2026-08-01",
    lastUpdatedAt: "2026-08-01T18:00:00.000Z",
    capabilities: {
      userId: "usr_admin",
      accountRole: "admin",
      canManage: true,
      canAppointCoordinators: true,
      features: { memberBooking: true, priorityWorkflows: true, dayOfEnhancements: true },
    },
    units,
    serviceBands: [],
    closures: [],
    reservations: [reservation],
    holds: [],
    restorationHolds: [],
    ...overrides,
  };
}

function jsonResponse(value: unknown, status = 200): Response {
  return new Response(JSON.stringify(value), { status, headers: { "Content-Type": "application/json" } });
}

let container: HTMLDivElement;
let root: Root | null = null;

async function renderConsole(props: Partial<ComponentProps<typeof RoomsOperationsConsole>> = {}): Promise<void> {
  await act(async () => {
    root = createRoot(container);
    root.render(<RoomsOperationsConsole initialMap={mapWith()} initialQueues={queues()} initialSummary={summary()} initialVerified {...props} />);
  });
}

async function settle(): Promise<void> {
  await act(async () => {
    for (let tick = 0; tick < 5; tick += 1) await Promise.resolve();
  });
}

async function settleNetwork(): Promise<void> {
  await act(async () => {
    for (let tick = 0; tick < 5; tick += 1) {
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
  });
}

beforeEach(() => {
  container = document.createElement("div");
  document.body.appendChild(container);
  vi.unstubAllGlobals();
  window.localStorage.clear();
  Object.defineProperty(navigator, "onLine", { configurable: true, value: true });
  Object.defineProperty(document, "visibilityState", { configurable: true, value: "visible" });
});

afterEach(async () => {
  if (root) {
    const current = root;
    await act(async () => current.unmount());
    root = null;
  }
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  window.localStorage.clear();
  container.remove();
});

test("renders nine queue rows and Not enabled for unavailable queues", async () => {
  await renderConsole();
  const rows = container.querySelectorAll("aside[aria-label='Coordinator operations queues'] > button");
  expect(rows).toHaveLength(9);
  expect(container.textContent).toContain("Not enabled");
});

test("check-in badge appears only for not_checked_in state", async () => {
  await renderConsole();
  expect(container.textContent).toContain("Not checked in");

  if (root) await act(async () => root!.unmount());
  root = null;
  await renderConsole({ initialMap: mapWith({ reservations: [{ ...reservation, checkInState: "checked_in", started: true, editable: { note: true, row: false, blockedReason: "started" } }] }) });
  expect(container.textContent).toContain("Here");

  if (root) await act(async () => root!.unmount());
  root = null;
  await renderConsole({ initialMap: mapWith({ reservations: [{ ...reservation, checkInState: "pending", started: false, editable: { note: true, row: true, blockedReason: null } }] }) });
  expect(container.textContent).not.toContain("Not checked in");
  expect(container.textContent).not.toContain("Here");
});

test("preview date switching restores the original date's cells", async () => {
  const nextReservation = { ...reservation, id: "rrsv_next", date: "2026-08-04", start: "12:00", end: "13:00", ownerDisplayName: "J. E." };
  await renderConsole({ previewMode: true, initialMap: mapWith({ reservations: [reservation, nextReservation] }) });
  expect(container.textContent).toContain("Grace Lee");
  const dates = container.querySelectorAll<HTMLButtonElement>("[aria-label='Eligible Study Rooms dates'] > button");
  await act(async () => dates[1]?.click());
  expect(container.textContent).not.toContain("Grace Lee");
  expect(container.textContent).toContain("J. E.");
  await act(async () => dates[0]?.click());
  expect(container.textContent).toContain("Grace Lee");
});

test("Unverified map shows a refresh overlay and no Open cells", async () => {
  await renderConsole({ initialVerified: false });
  const timeline = container.querySelector<HTMLElement>("[role='region']");
  expect(timeline?.textContent).toContain("Schedule not verified — refresh to load");
  expect(timeline?.textContent).toContain("Unverified");
  expect(timeline?.textContent).not.toContain("Open");
});

test("version is carried on edit PATCH and unit_unavailable keeps the unit field", async () => {
  const calls: Array<{ path: string; init: RequestInit }> = [];
  vi.stubGlobal("fetch", vi.fn(async (path: string, init: RequestInit = {}) => {
    calls.push({ path, init });
    if (path.includes("/reservations/") && init.method === "PATCH") {
      return jsonResponse({ error: { code: "unit_unavailable", message: "That numbered unit is unavailable.", details: { suggestedEnd: "11:30" } } }, 409);
    }
    if (path.includes("/members")) return jsonResponse([]);
    return jsonResponse(detail);
  }));
  await renderConsole();
  const reservationCell = container.querySelector<HTMLButtonElement>("button[aria-label*='Reserved on Study Room 1']");
  expect(reservationCell).not.toBeNull();
  await act(async () => reservationCell!.click());
  await settleNetwork();
  const save = Array.from(container.querySelectorAll<HTMLButtonElement>("button")).find((button) => button.textContent?.includes("Save audited edit"));
  expect(save).not.toBeUndefined();
  await act(async () => save!.click());
  await settleNetwork();
  const patch = calls.find((call) => call.init.method === "PATCH");
  expect(patch).toBeDefined();
  expect(JSON.parse(String(patch!.init.body))).toMatchObject({ version: 7 });
  const actionStatus = container.querySelector<HTMLElement>("#console-action-status");
  expect(actionStatus?.textContent).toContain("unit_unavailable");
  expect(actionStatus?.textContent).toContain("That unit is unavailable for that window. It is free until 11:30 AM — shorten the end or pick another unit.");
  expect(container.querySelector<HTMLSelectElement>("select")?.value).toBe("room-1");
});

test("note-only mode keeps row fields disabled", async () => {
  vi.stubGlobal("fetch", vi.fn(async (path: string) => path.includes("/members") ? jsonResponse([]) : jsonResponse(detail)));
  await renderConsole();
  await act(async () => container.querySelector<HTMLButtonElement>("button[aria-label*='Reserved on Study Room 1']")!.click());
  await settleNetwork();
  expect(container.textContent).toContain("Started — only the private note can change");
  expect(container.querySelector<HTMLInputElement>("input[type='time']")?.disabled).toBe(true);
  expect(container.querySelector<HTMLSelectElement>("select")?.disabled).toBe(true);
  expect(container.textContent).toContain("Private note");
});

test("hold conflict list renders no names", async () => {
  vi.stubGlobal("fetch", vi.fn(async () => jsonResponse({ error: { code: "hold_conflict", message: "That unit is not available.", details: { conflicts: [{ kind: "reservation", start: "10:00", end: "11:00" }] } } }, 409)));
  await renderConsole();
  await settleNetwork();
  await act(async () => container.querySelector<HTMLButtonElement>("button") && Array.from(container.querySelectorAll<HTMLButtonElement>("button")).find((button) => button.textContent?.includes("Add hold"))?.click());
  const create = Array.from(container.querySelectorAll<HTMLButtonElement>("button")).find((button) => button.textContent?.includes("Create manual hold"));
  expect(create).not.toBeUndefined();
  await act(async () => create!.click());
  await settleNetwork();
  const conflictList = container.querySelector("[aria-label='Generic hold conflicts']");
  expect(conflictList?.textContent).toContain("reservation");
  expect(conflictList?.textContent).not.toContain("Grace Lee");
  expect(conflictList?.textContent).not.toContain("private");
});

test("map polling is single-flight", async () => {
  vi.useFakeTimers();
  let release: (() => void) | null = null;
  const fetchMock = vi.fn(() => new Promise<Response>((resolve) => { release = () => resolve(jsonResponse(mapWith())); }));
  vi.stubGlobal("fetch", fetchMock);
  await renderConsole();
  await act(async () => { await vi.advanceTimersByTimeAsync(10_000); });
  await act(async () => { await vi.advanceTimersByTimeAsync(10_000); });
  expect(fetchMock).toHaveBeenCalledTimes(1);
  const releaseRequest = release as (() => void) | null;
  releaseRequest?.();
  await settle();
});

test("queue failures keep the console stale after a successful map poll", async () => {
  vi.stubGlobal("fetch", vi.fn(async (path: string) => {
    if (path.includes("/summary")) return jsonResponse(summary());
    if (path.includes("/queues")) return jsonResponse({ error: { code: "queue_unavailable", message: "Queue read failed." } }, 503);
    return jsonResponse(mapWith());
  }));
  await renderConsole({ initialQueues: null });
  await settleNetwork();
  expect(container.textContent).toContain("Stale · verify before acting");
  const refresh = Array.from(container.querySelectorAll<HTMLButtonElement>("button")).find((button) => button.textContent?.includes("Refresh"));
  expect(refresh).not.toBeUndefined();
  await act(async () => refresh!.click());
  await settleNetwork();
  expect(container.textContent).toContain("Stale · verify before acting");
  expect(Array.from(container.querySelectorAll<HTMLButtonElement>("button")).find((button) => button.textContent?.includes("Add hold"))?.disabled).toBe(true);
});

test("a stale response for a previously selected date is ignored", async () => {
  const calls: string[] = [];
  const releases: Array<() => void> = [];
  vi.stubGlobal("fetch", vi.fn((path: string) => {
    calls.push(path);
    return new Promise<Response>((resolve) => releases.push(() => resolve(jsonResponse(path.includes("2026-08-04") ? mapWith({ date: "2026-08-04", reservations: [] }) : mapWith()))));
  }));
  await renderConsole();
  const refresh = Array.from(container.querySelectorAll<HTMLButtonElement>("button")).find((button) => button.textContent?.includes("Refresh"));
  expect(refresh).not.toBeUndefined();
  await act(async () => refresh!.click());
  await settleNetwork();
  expect(calls).toHaveLength(1);
  const dates = container.querySelectorAll<HTMLButtonElement>("[aria-label='Eligible Study Rooms dates'] > button");
  expect(dates).toHaveLength(2);
  await act(async () => dates[1]?.click());
  await settleNetwork();
  expect(calls).toHaveLength(1);
  await act(async () => {
    releases.shift()?.();
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  await settleNetwork();
  const mapCalls = calls.filter((path) => path.includes("/api/rooms/console?"));
  expect(mapCalls).toHaveLength(2);
  expect(mapCalls[1]).toContain("2026-08-04");
  expect(container.querySelector<HTMLElement>("[data-map-date]")?.dataset.mapDate).toBe("2026-08-01");
  // The stale (previous-date) response must have been dropped: with the
  // generation/date guard in place the console is still waiting on the
  // 2026-08-04 read, so it reads "Reconnecting", never "Stale".
  expect(container.textContent).toContain("Reconnecting");
  expect(container.textContent).not.toContain("Stale · verify before acting");
  expect(container.querySelector<HTMLButtonElement>("[aria-label='Eligible Study Rooms dates'] > button:nth-child(2)")?.getAttribute("aria-pressed")).toBe("true");
  releases.shift()?.();
  await settleNetwork();
  expect(container.querySelector<HTMLElement>("[data-map-date]")?.dataset.mapDate).toBe("2026-08-04");
  expect(container.textContent).not.toContain("Grace Lee");
});

test("hidden document pauses polling", async () => {
  vi.useFakeTimers();
  const fetchMock = vi.fn(async () => jsonResponse(mapWith()));
  vi.stubGlobal("fetch", fetchMock);
  Object.defineProperty(document, "visibilityState", { configurable: true, value: "hidden" });
  await renderConsole();
  await act(async () => { await vi.advanceTimersByTimeAsync(30_000); });
  expect(fetchMock).not.toHaveBeenCalled();
});

test("not live disables mutation controls with the verification message", async () => {
  await renderConsole({ initialVerified: false });
  expect(container.textContent).toContain("Verify the schedule before acting");
  const addHold = Array.from(container.querySelectorAll<HTMLButtonElement>("button")).find((button) => button.textContent?.includes("Add hold"));
  expect(addHold?.disabled).toBe(true);
});

test("initial offline state is not live and reconnects before mutations are enabled", async () => {
  Object.defineProperty(navigator, "onLine", { configurable: true, value: false });
  await renderConsole();
  await settleNetwork();
  expect(container.textContent).toContain("Offline");
  const addHold = Array.from(container.querySelectorAll<HTMLButtonElement>("button")).find((button) => button.textContent?.includes("Add hold"));
  expect(addHold?.disabled).toBe(true);

  vi.stubGlobal("fetch", vi.fn(async (path: string) => path.includes("/queues") ? jsonResponse(queues()) : jsonResponse(mapWith())));
  Object.defineProperty(navigator, "onLine", { configurable: true, value: true });
  await act(async () => window.dispatchEvent(new Event("online")));
  await settleNetwork();
  expect(container.textContent).toContain("Verified schedule");
  const reconnectedAddHold = Array.from(container.querySelectorAll<HTMLButtonElement>("button")).find((button) => button.textContent?.includes("Add hold"));
  expect(reconnectedAddHold?.disabled).toBe(false);
});

test("summary is fetched once on mount and the operations summary stays counts-only", async () => {
  vi.useFakeTimers();
  const calls: string[] = [];
  vi.stubGlobal("fetch", vi.fn(async (path: string) => {
    calls.push(path);
    if (path.includes("/summary")) return jsonResponse(summary());
    if (path.includes("/queues")) return jsonResponse(queues());
    return jsonResponse(mapWith());
  }));
  await renderConsole({ initialSummary: null });
  await settle();
  expect(calls.filter((path) => path.includes("/summary"))).toHaveLength(1);
  await act(async () => { await vi.advanceTimersByTimeAsync(40_001); });
  expect(calls.filter((path) => path.includes("/summary"))).toHaveLength(1);
  const disclosure = container.querySelector("details");
  expect(disclosure).not.toBeNull();
  await act(async () => (disclosure?.querySelector("summary") as HTMLElement).click());
  expect(container.textContent).toContain("Coordinator edits");
  expect(disclosure?.textContent).not.toContain("Grace Lee");
});
