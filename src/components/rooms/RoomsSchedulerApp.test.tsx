// @vitest-environment jsdom
import { webcrypto } from "node:crypto";

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import type { RoomReservationView, RoomsSnapshotView } from "./RoomsApp";
import type { RoomWaitlistEntryView } from "@/lib/rooms/types";
import { RoomsSchedulerApp, type RoomsDayOfView } from "./RoomsSchedulerApp";
import { RoomsTv } from "./RoomsTv";

// jsdom ships `crypto.getRandomValues` but no `crypto.subtle`, and the partner
// client hashes every mutation signature with it to derive the stable
// idempotency key that these tests are about. Defined outright rather than
// through `vi.stubGlobal`, because the per-test mock cleanup would take a stub
// back off again and leave later tests without `subtle`.
if (!globalThis.crypto?.subtle) {
  Object.defineProperty(globalThis, "crypto", { configurable: true, value: webcrypto });
}

// Without this React flushes each click before the next line runs, which would
// hide the double-tap the reservation guard exists to stop.
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const units = Array.from({ length: 4 }, (_, index) => ({
  id: `room-${index + 1}`,
  resourceType: "room" as const,
  unitNumber: index + 1,
  label: `Study Room ${index + 1}`,
}));

function reservation(input: {
  id: string;
  date: string;
  start: string;
  end: string;
  unitId: string;
  status?: RoomReservationView["status"];
}): RoomReservationView {
  return {
    id: input.id,
    date: input.date,
    start: input.start,
    end: input.end,
    originalEnd: input.end,
    displayName: "Grace L.",
    purpose: "contact",
    status: input.status ?? "confirmed",
    isMine: true,
    ownerUserId: "usr_test",
    allocations: [{
      resourceType: "room",
      unitId: input.unitId,
      label: units.find((unit) => unit.id === input.unitId)?.label ?? input.unitId,
    }],
    endedEarlyAt: null,
    cancelledAt: null,
    createdAt: "2026-08-01T18:00:00.000Z",
    version: 1,
  };
}

function snapshot(myReservations: RoomReservationView[], date = "2026-08-15"): RoomsSnapshotView {
  return {
    date,
    eligibleDates: [date],
    capabilities: {
      userId: "usr_test",
      accountRole: "member",
      canManage: false,
      canAppointCoordinators: false,
    },
    units,
    schedule: [],
    myReservations,
    services: [],
    closures: [],
  };
}

let container: HTMLDivElement;
let root: Root | null = null;

function render(node: Parameters<Root["render"]>[0]): Promise<void> {
  return act(async () => {
    root = createRoot(container);
    root.render(node);
  });
}

/**
 * The partner client hashes the mutation signature with `crypto.subtle` before
 * it calls `fetch`, so the request leaves at least one macrotask after the
 * click that started it — and more than one when the machine is busy running
 * other test files. Draining several ticks makes that wait deterministic; it
 * cannot manufacture a second request, because every control that issues one
 * is guarded against re-entry while its first is in flight.
 */
function settle(): Promise<void> {
  return act(async () => {
    for (let tick = 0; tick < 5; tick += 1) {
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
  });
}

beforeEach(() => {
  container = document.createElement("div");
  document.body.appendChild(container);
  window.localStorage.clear();
  Object.defineProperty(navigator, "onLine", { configurable: true, value: true });
});

afterEach(async () => {
  if (root) {
    const current = root;
    await act(async () => current.unmount());
    root = null;
  }
  container.remove();
  vi.restoreAllMocks();
  vi.useRealTimers();
  window.localStorage.clear();
});

function cancelButtons(): HTMLButtonElement[] {
  return Array.from(container.querySelectorAll<HTMLButtonElement>("button"))
    .filter((button) => (button.getAttribute("aria-label") ?? "").startsWith("Cancel "));
}

function confirmButton(): HTMLButtonElement {
  const button = Array.from(container.querySelectorAll<HTMLButtonElement>("button"))
    .find((candidate) => candidate.textContent?.includes("Confirm reservation"));
  if (!button) throw new Error("The Confirm reservation button is missing.");
  return button;
}

/** A fetch mock whose response the test releases by hand. */
function deferredFetch() {
  const calls: Array<{ path: string; init: RequestInit }> = [];
  let release: (() => void) | null = null;
  const mock = vi.fn(async (path: string, init: RequestInit = {}) => {
    calls.push({ path, init });
    await new Promise<void>((resolve) => { release = resolve; });
    return new Response(JSON.stringify({ assignment: { unitId: "room-1" } }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  });
  vi.stubGlobal("fetch", mock);
  return { calls, mock, release: () => release?.() };
}

function headerValue(init: RequestInit, name: string): string | null {
  return new Headers(init.headers).get(name);
}

test("every reservation the member owns gets its own card and its own cancel control", async () => {
  const { calls } = deferredFetch();
  const mine = [
    reservation({ id: "rrsv_1", date: "2026-08-15", start: "10:00", end: "11:00", unitId: "room-1" }),
    reservation({ id: "rrsv_2", date: "2026-08-15", start: "13:00", end: "14:00", unitId: "room-2" }),
    reservation({ id: "rrsv_3", date: "2026-08-18", start: "10:00", end: "12:00", unitId: "room-3" }),
  ];

  await render(
    <RoomsSchedulerApp initialSnapshot={snapshot(mine)} mode="member" bookingEnabled initialScreen="mine" />,
  );

  const cards = Array.from(container.querySelectorAll("[data-reservation-id]"));
  expect(cards.map((card) => card.getAttribute("data-reservation-id"))).toEqual([
    "rrsv_1",
    "rrsv_2",
    "rrsv_3",
  ]);

  const buttons = cancelButtons();
  expect(buttons).toHaveLength(3);
  // Three buttons reading "Cancel" need three different spoken names.
  expect(new Set(buttons.map((button) => button.getAttribute("aria-label"))).size).toBe(3);
  // Every card can also release unused time.
  expect(container.querySelectorAll("select[aria-label^='New ending for ']")).toHaveLength(3);

  // The second card's control must act on the second reservation, not the first.
  await act(async () => buttons[1].click());
  await settle();
  expect(calls).toHaveLength(1);
  expect(calls[0].path).toBe("/api/rooms/reservations/rrsv_2/cancel");

  // One card saving must not disable the others.
  expect(buttons[1].disabled).toBe(true);
  expect(buttons[0].disabled).toBe(false);
  expect(buttons[2].disabled).toBe(false);
});

test("cancelled rows keep their place in the list but offer no controls", async () => {
  deferredFetch();
  const mine = [
    reservation({ id: "rrsv_gone", date: "2026-08-15", start: "10:00", end: "11:00", unitId: "room-1", status: "cancelled" }),
    reservation({ id: "rrsv_live", date: "2026-08-18", start: "10:00", end: "11:00", unitId: "room-2" }),
  ];

  await render(
    <RoomsSchedulerApp initialSnapshot={snapshot(mine)} mode="member" bookingEnabled initialScreen="mine" />,
  );

  expect(Array.from(container.querySelectorAll("[data-reservation-id]"))
    .map((card) => card.getAttribute("data-reservation-id")))
    .toEqual(["rrsv_live", "rrsv_gone"]);
  expect(cancelButtons()).toHaveLength(1);
  expect(cancelButtons()[0].getAttribute("aria-label")).toContain("Study Room 2");
});

test("a double-tapped Confirm issues exactly one reservation request", async () => {
  const { calls } = deferredFetch();

  await render(
    <RoomsSchedulerApp initialSnapshot={snapshot([])} mode="member" bookingEnabled initialScreen="confirmation" />,
  );

  const button = confirmButton();
  await act(async () => {
    button.click();
    button.click();
  });
  await settle();

  expect(calls.filter((call) => call.path === "/api/rooms/reservations")).toHaveLength(1);
  expect(button.disabled).toBe(true);
});

test("the reservation POST carries partnerFetch's stable key, not a caller-set one", async () => {
  const { calls } = deferredFetch();
  // A date of its own keeps this mutation signature clear of the other tests,
  // whose keys live on in the client's in-memory pending map.
  const view = <RoomsSchedulerApp initialSnapshot={snapshot([], "2026-08-22")} mode="member" bookingEnabled initialScreen="confirmation" />;

  await render(view);
  await act(async () => confirmButton().click());
  await settle();

  const posted = calls.find((call) => call.path === "/api/rooms/reservations");
  expect(posted).toBeDefined();
  const sent = headerValue(posted!.init, "Idempotency-Key");
  expect(sent).toBeTruthy();

  // partnerFetch derives its key from the mutation signature and persists it
  // under the hash of that signature. A caller-supplied random override would
  // not match the stored value — that override was the duplicate-booking bug.
  const signature = `POST:/api/rooms/reservations:${String(posted!.init.body)}`;
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(signature));
  const storageKey = `preaching-partner-mutation:${Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("")}`;
  const stored = window.localStorage.getItem(storageKey);
  expect(stored).toBeTruthy();
  expect((JSON.parse(stored!) as { key: string }).key).toBe(sent);

  // Rebuilding the screen and confirming the same span again must reuse that
  // key, so the server can recognise the retry as the same booking.
  const first = root!;
  await act(async () => first.unmount());
  root = null;
  await render(view);
  await act(async () => confirmButton().click());
  await settle();

  const reposted = calls.filter((call) => call.path === "/api/rooms/reservations");
  expect(reposted).toHaveLength(2);
  expect(headerValue(reposted[1].init, "Idempotency-Key")).toBe(sent);
});

function dayOfView(reservationId: string, overrides: Partial<RoomsDayOfView["reservations"][number]> = {}): RoomsDayOfView {
  return {
    enabled: true,
    defaultReminderLeadMinutes: 30,
    reminderLeadOptions: [10, 15, 30, 60, 120],
    reservations: [{
      reservationId,
      date: "2026-08-15",
      start: "10:00",
      end: "11:00",
      resourceType: "room",
      unitId: "room-1",
      unitLabel: "Study Room 1",
      version: 4,
      checkedInAt: null,
      checkInAvailable: true,
      reminder: null,
      extension: { available: true, nextEnd: "11:30", reason: null },
      transferOffer: null,
      ...overrides,
    }],
    transferOffers: { mine: [], open: [] },
    issueReports: [],
  };
}

function byLabel(prefix: string): HTMLElement[] {
  return Array.from(container.querySelectorAll<HTMLElement>("[aria-label]"))
    .filter((node) => (node.getAttribute("aria-label") ?? "").startsWith(prefix));
}

function bodyOf(init: RequestInit): Record<string, unknown> {
  return JSON.parse(String(init.body)) as Record<string, unknown>;
}

test("the day-of tools stay off the page until the server sends the projection", async () => {
  deferredFetch();
  const mine = [reservation({ id: "rrsv_1", date: "2026-08-15", start: "10:00", end: "11:00", unitId: "room-1" })];

  await render(
    <RoomsSchedulerApp initialSnapshot={snapshot(mine)} mode="member" bookingEnabled initialScreen="mine" />,
  );

  // The flag is off, so the page carries no check-in, extension, reminder,
  // calendar, transfer, or report control at all.
  expect(container.querySelectorAll("[data-day-of-for]")).toHaveLength(0);
  expect(byLabel("I'm here for ")).toHaveLength(0);
  expect(byLabel("Extend ")).toHaveLength(0);
  expect(byLabel("Report a problem with ")).toHaveLength(0);
});

/** A fetch mock that answers each Rooms route, so guarded controls settle. */
function routedFetch(snapshotValue: RoomsSnapshotView, dayValue: RoomsDayOfView) {
  const calls: Array<{ path: string; init: RequestInit }> = [];
  const mock = vi.fn(async (path: string, init: RequestInit = {}) => {
    calls.push({ path, init });
    const body = path.startsWith("/api/rooms/snapshot")
      ? snapshotValue
      : path.startsWith("/api/rooms/day-of")
        ? dayValue
        : { ok: true };
    return new Response(JSON.stringify(body), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  });
  vi.stubGlobal("fetch", mock);
  return { calls };
}

test("priority waitlist and Rooms push controls stay absent when the child flag is off", async () => {
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ entries: [] }), { status: 200 })));
  await render(<RoomsSchedulerApp initialSnapshot={snapshot([])} mode="member" bookingEnabled initialScreen="availability" />);
  expect(container.textContent).not.toContain("Join priority waitlist");
  expect(container.textContent).not.toContain("My waitlist");
  expect(container.textContent).not.toContain("Turn on Rooms alerts");
});

test("Rooms push consent renders for the day-of-only capability", async () => {
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ entries: [] }), { status: 200 })));
  await render(<RoomsSchedulerApp
    initialSnapshot={snapshot([])}
    mode="member"
    bookingEnabled
    priorityWorkflowsEnabled={false}
    roomsPushEnabled
    initialScreen="availability"
  />);
  expect(container.textContent).toContain("Turn on Rooms alerts");
  expect(container.textContent).not.toContain("Join priority waitlist");
});

test("the member waitlist inbox lists an offer and exposes claim, pass, and withdraw actions", async () => {
  const entry: RoomWaitlistEntryView = {
    id: "rwl_member",
    date: "2026-08-15",
    start: "10:00",
    end: "11:00",
    resourceType: "room",
    preferredUnitId: null,
    purpose: "meeting",
    purposeLabel: "Meeting",
    priorityLevel: 3,
    status: "offered",
    requestedAt: "2026-08-14T18:00:00.000Z",
    offer: {
      id: "rwlo_member",
      entryId: "rwl_member",
      date: "2026-08-15",
      start: "10:00",
      end: "11:00",
      resourceType: "room",
      unitLabel: "Study Room 1",
      expiresAt: "2026-08-15T09:15:00.000Z",
      state: "pending",
    },
  };
  const calls: string[] = [];
  vi.stubGlobal("fetch", vi.fn(async (path: string) => {
    calls.push(path);
    const body = path.startsWith("/api/rooms/snapshot")
      ? snapshot([], "2026-08-15")
      : path === "/api/rooms/waitlist" ? { entries: [entry] } : { ok: true };
    return new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });
  }));
  await render(<RoomsSchedulerApp initialSnapshot={snapshot([])} mode="member" bookingEnabled priorityWorkflowsEnabled initialScreen="waitlist-inbox" />);
  await settle();
  expect(container.textContent).toContain("Offer ready");
  expect(container.textContent).toContain("Claim by");
  expect(container.textContent).toContain("Pass");
  expect(container.textContent).toContain("Withdraw");
  const claim = Array.from(container.querySelectorAll<HTMLButtonElement>("button")).find((button) => button.textContent?.includes("Claim offer"));
  expect(claim).toBeDefined();
  await act(async () => claim!.click());
  await settle();
  expect(calls).toContain("/api/rooms/waitlist/offers/rwlo_member/claim");
});

test("waitlist polling follows the schedule read and marks private data stale on failure", async () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-08-15T12:00:00.000Z"));
  Object.defineProperty(navigator, "onLine", { configurable: true, value: true });
  const date = "2026-08-15";
  let healthy = true;
  const order: string[] = [];
  vi.stubGlobal("fetch", vi.fn(async (path: string) => {
    order.push(path);
    if (path.startsWith("/api/rooms/snapshot")) {
      return new Response(JSON.stringify(snapshot([], date)), { status: 200, headers: { "Content-Type": "application/json" } });
    }
    if (!healthy) {
      return new Response(JSON.stringify({ error: { message: "The private waitlist is unavailable." } }), { status: 503, headers: { "Content-Type": "application/json" } });
    }
    return new Response(JSON.stringify({ entries: [] }), { status: 200, headers: { "Content-Type": "application/json" } });
  }));

  await render(<RoomsSchedulerApp initialSnapshot={snapshot([], date)} mode="member" bookingEnabled priorityWorkflowsEnabled initialScreen="waitlist-inbox" />);
  await act(async () => { for (let tick = 0; tick < 5; tick += 1) await Promise.resolve(); });
  order.length = 0;
  healthy = false;
  await act(async () => { await vi.advanceTimersByTimeAsync(8_000); });
  await act(async () => { for (let tick = 0; tick < 5; tick += 1) await Promise.resolve(); });

  expect(order.map((path) => path.startsWith("/api/rooms/snapshot") ? "snapshot" : "waitlist")).toEqual(["snapshot", "waitlist"]);
  expect(container.textContent).toContain("Stale · verify before acting");
  expect(container.textContent).toContain("private waitlist is unavailable");
});

test("the deferred initial member cycle serializes schedule and waitlist across the first timer", async () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-08-15T12:00:00.000Z"));
  Object.defineProperty(navigator, "onLine", { configurable: true, value: true });
  const date = "2026-08-15";
  const calls: string[] = [];
  let resolveSchedule: ((response: Response) => void) | null = null;
  let resolveWaitlist: ((response: Response) => void) | null = null;
  vi.stubGlobal("fetch", vi.fn((path: string) => {
    calls.push(path);
    return new Promise<Response>((resolve) => {
      if (path.startsWith("/api/rooms/snapshot")) resolveSchedule = resolve;
      else resolveWaitlist = resolve;
    });
  }));

  await render(<RoomsSchedulerApp initialSnapshot={snapshot([], date)} mode="member" bookingEnabled priorityWorkflowsEnabled initialScreen="availability" />);
  await act(async () => { await Promise.resolve(); });
  expect(calls).toEqual([`/api/rooms/snapshot?date=${date}`]);
  expect(container.textContent).not.toContain("Live schedule");

  await act(async () => { await vi.advanceTimersByTimeAsync(8_000); });
  expect(calls).toEqual([`/api/rooms/snapshot?date=${date}`]);

  await act(async () => {
    resolveSchedule?.(new Response(JSON.stringify(snapshot([], date)), { status: 200, headers: { "Content-Type": "application/json" } }));
    await Promise.resolve();
  });
  expect(calls).toEqual([
    `/api/rooms/snapshot?date=${date}`,
    "/api/rooms/waitlist",
  ]);
  expect(container.textContent).not.toContain("Live schedule");

  await act(async () => {
    resolveWaitlist?.(new Response(JSON.stringify({ entries: [] }), { status: 200, headers: { "Content-Type": "application/json" } }));
    await Promise.resolve();
  });
  expect(container.textContent).toContain("Live schedule");
});

test("member and public schedules converge on the next eight-second poll and stay honest when it fails", async () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-08-15T12:00:00.000Z"));
  Object.defineProperty(navigator, "onLine", { configurable: true, value: true });
  const date = "2026-08-15";
  const initial = snapshot([], date);
  const updated = {
    ...snapshot([], date),
    schedule: [reservation({ id: "rrsv_live", date, start: "10:00", end: "11:00", unitId: "room-1" })],
  };
  let healthy = true;
  const calls: string[] = [];
  vi.stubGlobal("fetch", vi.fn(async (path: string) => {
    calls.push(path);
    if (!healthy) return new Response(JSON.stringify({ error: { message: "unavailable" } }), { status: 503 });
    return new Response(JSON.stringify(updated), { status: 200, headers: { "Content-Type": "application/json" } });
  }));

  await render(<RoomsSchedulerApp initialSnapshot={initial} mode="member" bookingEnabled initialScreen="availability" />);
  expect(container.textContent).toContain("Live schedule");
  await act(async () => { await vi.advanceTimersByTimeAsync(8_000); });
  await act(async () => { for (let tick = 0; tick < 5; tick += 1) await Promise.resolve(); });
  expect(calls.filter((path) => path.startsWith("/api/rooms/snapshot"))).toHaveLength(1);
  expect(container.textContent).toContain("Grace L.");

  healthy = false;
  await act(async () => { await vi.advanceTimersByTimeAsync(8_000); });
  expect(container.textContent).toContain("Stale · verify before acting");
  Object.defineProperty(navigator, "onLine", { configurable: true, value: false });
  await act(async () => { window.dispatchEvent(new Event("offline")); });
  expect(container.textContent).toContain("Offline · last verified");
});

test("the public schedule polls the redacted projection within eight seconds", async () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-08-15T12:00:00.000Z"));
  Object.defineProperty(navigator, "onLine", { configurable: true, value: true });
  const date = "2026-08-15";
  const initial = snapshot([], date);
  const projection = {
    date,
    lastUpdatedAt: "2026-08-15T12:00:00.000Z",
    eligibleDates: [date],
    units,
    services: [],
    closures: [],
    reservations: [{
      id: "rrsv_public_live",
      date,
      start: "10:00",
      end: "11:00",
      displayName: "Private Member Name",
      purpose: "private purpose",
      allocation: { resourceType: "room" as const, unitId: "room-1", label: "Study Room 1" },
    }],
  };
  const calls: string[] = [];
  vi.stubGlobal("fetch", vi.fn(async (path: string) => {
    calls.push(path);
    return new Response(JSON.stringify(projection), { status: 200, headers: { "Content-Type": "application/json" } });
  }));

  await render(<RoomsSchedulerApp initialSnapshot={initial} mode="public" bookingEnabled={false} initialScreen="availability" />);
  await act(async () => { await vi.advanceTimersByTimeAsync(8_000); });
  await act(async () => { for (let tick = 0; tick < 5; tick += 1) await Promise.resolve(); });
  expect(calls.filter((path) => path.startsWith("/api/rooms/public-snapshot"))).toHaveLength(1);
  expect(container.textContent).toContain("Reserved");
  expect(container.textContent).not.toContain("Private Member Name");
  expect(container.textContent).not.toContain("private purpose");
});

test("a held unit is not offered and renders Reserved", async () => {
  const view = {
    ...snapshot([]),
    holds: [{ resourceType: "room" as const, unitId: "room-1", start: "10:00", end: "11:00" }],
  };

  await render(
    <RoomsSchedulerApp initialSnapshot={view} mode="member" bookingEnabled initialScreen="availability" />,
  );

  expect(container.textContent).toContain("Reserved");
  expect(container.querySelector("[aria-label='Choose 10:00 AM start for Study Room 1']")).toBeNull();
});

test("the lobby board refreshes within eight seconds and distinguishes stale from offline", async () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-08-15T12:00:00.000Z"));
  Object.defineProperty(navigator, "onLine", { configurable: true, value: true });
  const date = "2026-08-15";
  let healthy = true;
  const calls: string[] = [];
  vi.stubGlobal("fetch", vi.fn(async (path: string) => {
    calls.push(path);
    if (!healthy) return new Response(JSON.stringify({ error: { message: "unavailable" } }), { status: 503 });
    return new Response(JSON.stringify({
      date,
      reservations: [{ unitId: "room-1", start: "10:00", end: "11:00", name: "Reserved", purpose: "Shared schedule" }],
    }), { status: 200, headers: { ETag: '"rooms-live"', "Content-Type": "application/json" } });
  }));

  await render(<RoomsTv eligibleDates={[date]} />);
  await act(async () => { for (let tick = 0; tick < 5; tick += 1) await Promise.resolve(); });
  expect(container.textContent).toContain("Live lobby schedule");
  healthy = false;
  await act(async () => { await vi.advanceTimersByTimeAsync(8_000); });
  await act(async () => { for (let tick = 0; tick < 5; tick += 1) await Promise.resolve(); });
  expect(calls.filter((path) => path.startsWith("/api/rooms/tv"))).toHaveLength(2);
  expect(container.textContent).toContain("Stale · last verified");
  Object.defineProperty(navigator, "onLine", { configurable: true, value: false });
  await act(async () => { window.dispatchEvent(new Event("offline")); });
  expect(container.textContent).toContain("Offline · last verified");
});

/** React tracks the DOM value itself, so a raw assignment is invisible to it. */
function typeInto(field: HTMLTextAreaElement, value: string): void {
  const setter = Object.getOwnPropertyDescriptor(
    window.HTMLTextAreaElement.prototype,
    "value",
  )?.set;
  setter?.call(field, value);
  field.dispatchEvent(new Event("input", { bubbles: true }));
}

test("check-in, extension, reminder, and transfer controls call their own routes", async () => {
  const mine = [reservation({ id: "rrsv_1", date: "2026-08-15", start: "10:00", end: "11:00", unitId: "room-1" })];
  const view = snapshot(mine);
  const day = dayOfView("rrsv_1");
  const { calls } = routedFetch(view, day);

  await render(
    <RoomsSchedulerApp
      initialSnapshot={view}
      mode="member"
      bookingEnabled
      initialScreen="mine"
      initialDayOf={day}
    />,
  );

  expect(container.querySelectorAll("[data-day-of-for='rrsv_1']")).toHaveLength(1);

  await act(async () => (byLabel("I'm here for ")[0] as HTMLButtonElement).click());
  await settle();
  expect(calls.some((call) => call.path === "/api/rooms/reservations/rrsv_1/check-in")).toBe(true);

  await act(async () => (byLabel("Extend ")[0] as HTMLButtonElement).click());
  await settle();
  const extend = calls.find((call) => call.path === "/api/rooms/reservations/rrsv_1/extend");
  expect(extend).toBeDefined();
  // Thirty minutes, against the version the server handed the client.
  expect(bodyOf(extend!.init)).toEqual({ additionalMinutes: 30, version: 4 });

  await act(async () => (byLabel("Remind me before ")[0] as HTMLInputElement).click());
  await settle();
  const reminderCall = calls.find((call) => call.path === "/api/rooms/reservations/rrsv_1/reminder");
  expect(reminderCall).toBeDefined();
  // Opt-in, defaulting to 30 minutes before.
  expect(bodyOf(reminderCall!.init)).toEqual({ enabled: true, leadMinutes: 30 });

  await act(async () => (byLabel("Offer ")[0] as HTMLButtonElement).click());
  await settle();
  expect(calls.some((call) => call.path === "/api/rooms/reservations/rrsv_1/transfer")).toBe(true);
});

test("the calendar export sends the purpose only when the member ticks the box", async () => {
  const mine = [reservation({ id: "rrsv_1", date: "2026-08-15", start: "10:00", end: "11:00", unitId: "room-1" })];
  const view = snapshot(mine);
  const day = dayOfView("rrsv_1");
  const { calls } = routedFetch(view, day);

  await render(
    <RoomsSchedulerApp
      initialSnapshot={view}
      mode="member"
      bookingEnabled
      initialScreen="mine"
      initialDayOf={day}
    />,
  );

  await act(async () => (byLabel("Add ")[0] as HTMLButtonElement).click());
  await settle();
  const plain = calls.find((call) => call.path === "/api/rooms/reservations/rrsv_1/calendar");
  expect(bodyOf(plain!.init)).toEqual({ includePurpose: false });

  await act(async () => (byLabel("Include the purpose in the calendar file for ")[0] as HTMLInputElement).click());
  await act(async () => (byLabel("Add ")[0] as HTMLButtonElement).click());
  await settle();
  const chosen = calls.filter((call) => call.path === "/api/rooms/reservations/rrsv_1/calendar");
  expect(chosen).toHaveLength(2);
  expect(bodyOf(chosen[1].init)).toEqual({ includePurpose: true });
});

test("a transfer offered by somebody else shows an abbreviated name and one Accept", async () => {
  const { calls } = deferredFetch();
  const mine = [reservation({ id: "rrsv_1", date: "2026-08-15", start: "10:00", end: "11:00", unitId: "room-1" })];
  const view = dayOfView("rrsv_1");
  view.transferOffers.open = [{
    id: "rtrf_1",
    reservationId: "rrsv_other",
    state: "pending",
    date: "2026-08-15",
    start: "13:00",
    end: "14:00",
    resourceType: "room",
    unitLabel: "Study Room 3",
    purposeLabel: "Group study",
    offeredByPublicName: "Grace L.",
    directed: false,
    mine: false,
  }];

  await render(
    <RoomsSchedulerApp
      initialSnapshot={snapshot(mine)}
      mode="member"
      bookingEnabled
      initialScreen="mine"
      initialDayOf={view}
    />,
  );

  const inbox = container.querySelector("[data-transfer-inbox]");
  expect(inbox).not.toBeNull();
  // Abbreviated only — a full name never reaches this surface.
  expect(inbox?.textContent).toContain("Grace L.");
  expect(inbox?.textContent).toContain("Group study");

  await act(async () => (byLabel("Accept ")[0] as HTMLButtonElement).click());
  await settle();
  expect(calls.some((call) => call.path === "/api/rooms/transfer-offers/rtrf_1/accept")).toBe(true);
});

test("a resource problem is sent as text and says plainly that availability is unchanged", async () => {
  const mine = [reservation({ id: "rrsv_1", date: "2026-08-15", start: "10:00", end: "11:00", unitId: "room-1" })];
  const view = snapshot(mine);
  const day = dayOfView("rrsv_1");
  const { calls } = routedFetch(view, day);

  await render(
    <RoomsSchedulerApp
      initialSnapshot={view}
      mode="member"
      bookingEnabled
      initialScreen="mine"
      initialDayOf={day}
    />,
  );

  await act(async () => (byLabel("Report a problem with ")[0] as HTMLButtonElement).click());
  const field = byLabel("Problem with ")[0] as HTMLTextAreaElement;
  expect(field).toBeDefined();
  expect(container.textContent).toContain("never changes availability");

  await act(async () => typeInto(field, "The projector cable is missing from this room."));
  const send = Array.from(container.querySelectorAll<HTMLButtonElement>("button"))
    .find((button) => button.textContent?.includes("Send report"));
  await act(async () => send!.click());
  await settle();

  const posted = calls.find((call) => call.path === "/api/rooms/issue-reports");
  expect(posted).toBeDefined();
  expect(bodyOf(posted!.init)).toEqual({
    resourceUnitId: "room-1",
    reservationId: "rrsv_1",
    reportText: "The projector cable is missing from this room.",
  });
});

test("a rejected problem report keeps every word the member typed", async () => {
  const mine = [reservation({ id: "rrsv_1", date: "2026-08-15", start: "10:00", end: "11:00", unitId: "room-1" })];
  const view = snapshot(mine);
  const day = dayOfView("rrsv_1");
  const calls: Array<{ path: string; init: RequestInit }> = [];
  vi.stubGlobal("fetch", vi.fn(async (path: string, init: RequestInit = {}) => {
    calls.push({ path, init });
    if (path === "/api/rooms/issue-reports") {
      // What the sensitive-content screen actually returns.
      return new Response(JSON.stringify({
        error: {
          code: "sensitive_content",
          message: "Problem description cannot include a phone number, an email address, or a person’s name.",
        },
      }), { status: 400, headers: { "Content-Type": "application/json" } });
    }
    const body = path.startsWith("/api/rooms/snapshot")
      ? view
      : path.startsWith("/api/rooms/day-of") ? day : { ok: true };
    return new Response(JSON.stringify(body), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  }));

  await render(
    <RoomsSchedulerApp
      initialSnapshot={view}
      mode="member"
      bookingEnabled
      initialScreen="mine"
      initialDayOf={day}
    />,
  );

  await act(async () => (byLabel("Report a problem with ")[0] as HTMLButtonElement).click());
  const typed = "Please call 702-555-0134 about the broken projector.";
  await act(async () => typeInto(byLabel("Problem with ")[0] as HTMLTextAreaElement, typed));
  const send = Array.from(container.querySelectorAll<HTMLButtonElement>("button"))
    .find((button) => button.textContent?.includes("Send report"));
  await act(async () => send!.click());
  await settle();

  expect(calls.some((call) => call.path === "/api/rooms/issue-reports")).toBe(true);
  // The form is still open and still holds the text, so the member can edit the
  // phone number out instead of writing the whole report again.
  const field = byLabel("Problem with ")[0] as HTMLTextAreaElement | undefined;
  expect(field).toBeDefined();
  expect(field!.value).toBe(typed);
  expect(container.textContent).toContain("cannot include a phone number");
});

test("a disabled Extend explains itself in visible text, not a hover tooltip", async () => {
  const mine = [reservation({ id: "rrsv_1", date: "2026-08-15", start: "10:00", end: "11:00", unitId: "room-1" })];
  const view = snapshot(mine);
  const day = dayOfView("rrsv_1", {
    extension: { available: false, nextEnd: null, reason: "That unit is not available for the next half hour." },
  });
  routedFetch(view, day);

  await render(
    <RoomsSchedulerApp
      initialSnapshot={view}
      mode="member"
      bookingEnabled
      initialScreen="mine"
      initialDayOf={day}
    />,
  );

  const extend = byLabel("Extend ")[0] as HTMLButtonElement;
  expect(extend.disabled).toBe(true);
  const reason = container.querySelector("[data-extend-reason='rrsv_1']");
  expect(reason?.textContent).toBe("That unit is not available for the next half hour.");
  // The explanation is wired to the control for a screen reader as well.
  expect(extend.getAttribute("aria-describedby")).toBe(reason?.id);
});

test("the reminder confirmation reflects the live generic push delivery", async () => {
  const mine = [reservation({ id: "rrsv_1", date: "2026-08-15", start: "10:00", end: "11:00", unitId: "room-1" })];
  const view = snapshot(mine);
  const day = dayOfView("rrsv_1");
  routedFetch(view, day);

  await render(
    <RoomsSchedulerApp
      initialSnapshot={view}
      mode="member"
      bookingEnabled
      initialScreen="mine"
      initialDayOf={day}
    />,
  );

  await act(async () => (byLabel("Remind me before ")[0] as HTMLInputElement).click());
  await settle();
  expect(container.textContent).toContain("Saved: remind me 30 minutes before");
  expect(container.textContent).toContain("generic LV Zion update");
});

test("an already-enabled reminder keeps its live delivery status visible on a later visit", async () => {
  const mine = [reservation({ id: "rrsv_1", date: "2026-08-15", start: "10:00", end: "11:00", unitId: "room-1" })];
  const view = snapshot(mine);
  const day = dayOfView("rrsv_1", {
    reminder: { enabled: true, leadMinutes: 30, remindAt: "2026-08-15T16:30:00.000Z" },
  });
  routedFetch(view, day);

  await render(
    <RoomsSchedulerApp
      initialSnapshot={view}
      mode="member"
      bookingEnabled
      initialScreen="mine"
      initialDayOf={day}
    />,
  );

  expect((byLabel("Remind me before ")[0] as HTMLInputElement).checked).toBe(true);
  const status = container.querySelector("[data-reminder-status='rrsv_1']");
  expect(status?.textContent).toContain("generic LV Zion lock-screen update");
});

test("no reminder caveat is shown when the member has not opted in", async () => {
  const mine = [reservation({ id: "rrsv_1", date: "2026-08-15", start: "10:00", end: "11:00", unitId: "room-1" })];
  const view = snapshot(mine);
  const day = dayOfView("rrsv_1");
  routedFetch(view, day);

  await render(
    <RoomsSchedulerApp
      initialSnapshot={view}
      mode="member"
      bookingEnabled
      initialScreen="mine"
      initialDayOf={day}
    />,
  );

  expect(container.querySelector("[data-reminder-caveat='rrsv_1']")).toBeNull();
});
