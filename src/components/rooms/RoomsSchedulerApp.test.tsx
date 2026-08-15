// @vitest-environment jsdom
import { webcrypto } from "node:crypto";

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import type { RoomReservationView, RoomsSnapshotView } from "./RoomsApp";
import { RoomsSchedulerApp } from "./RoomsSchedulerApp";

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
 * The partner client hashes the mutation signature before it calls `fetch`, so
 * the request leaves one macrotask after the click that started it.
 */
function settle(): Promise<void> {
  return act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

beforeEach(() => {
  container = document.createElement("div");
  document.body.appendChild(container);
  window.localStorage.clear();
});

afterEach(async () => {
  if (root) {
    const current = root;
    await act(async () => current.unmount());
    root = null;
  }
  container.remove();
  vi.restoreAllMocks();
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
