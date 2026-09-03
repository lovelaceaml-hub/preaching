// @vitest-environment jsdom
import { webcrypto } from "node:crypto";

import { act, cloneElement, isValidElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import type { RoomReservationView, RoomsSnapshotView } from "./RoomsApp";
import { RoomsSchedulerApp, type RoomsDayOfView } from "./RoomsSchedulerApp";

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

const noopSupportSession = () => Promise.resolve(null);

function render(node: Parameters<Root["render"]>[0]): Promise<void> {
  return act(async () => {
    root = createRoot(container);
    let element = node;
    if (isValidElement(element) && element.type === RoomsSchedulerApp) {
      const props = element.props as Record<string, unknown>;
      if (props.supportMode === undefined && props.checkSupportSession === undefined) {
        element = cloneElement(element, { checkSupportSession: noopSupportSession } as never);
      }
    }
    root.render(element);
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

function namedReservation(input: {
  id: string;
  date: string;
  start: string;
  end: string;
  unitId: string;
  displayName: string;
}): RoomReservationView {
  return {
    ...reservation(input),
    displayName: input.displayName,
  };
}

function scheduleSnapshot(input: { date: string; eligibleDates?: string[]; reservations: RoomReservationView[]; }): RoomsSnapshotView {
  const base = snapshot([], input.date);
  return {
    ...base,
    date: input.date,
    eligibleDates: input.eligibleDates ?? [input.date],
    schedule: input.reservations,
  };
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

test("the reminder confirmation says the preference is saved, not that a push is coming", async () => {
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
  // Honest about a preference stored today and delivery that starts later.
  expect(container.textContent).toContain("Saved: remind me 30 minutes before");
  expect(container.textContent).toContain("when Study Rooms notifications launch");
});

test("an already-enabled reminder keeps its caveat visible on a later visit", async () => {
  const mine = [reservation({ id: "rrsv_1", date: "2026-08-15", start: "10:00", end: "11:00", unitId: "room-1" })];
  const view = snapshot(mine);
  // The member turned this on days ago; the save notice is long gone.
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
  const caveat = container.querySelector("[data-reminder-caveat='rrsv_1']");
  expect(caveat?.textContent).toContain("Reminders start arriving when Study Rooms notifications launch");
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

test("error screen retry re-fetches before showing availability", async () => {
  const base = snapshot([]);
  const nextDate = base.date;
  let attempt = 0;
  vi.stubGlobal("fetch", vi.fn(async (path: string) => {
    if (path.startsWith("/api/rooms/snapshot")) {
      attempt += 1;
      if (attempt === 1) {
        return new Response(JSON.stringify({ error: { message: "Temporary network issue." } }), {
          status: 500,
          headers: { "Content-Type": "application/json" },
        });
      }
      return new Response(JSON.stringify(scheduleSnapshot({
        date: nextDate,
        reservations: [namedReservation({
          id: "rrsv_retry",
          date: nextDate,
          start: "10:00",
          end: "11:00",
          unitId: "room-1",
          displayName: "Retry Reservation",
        })],
      })), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }
    return new Response(JSON.stringify({}), { status: 200, headers: { "Content-Type": "application/json" } });
  }));

  await render(
    <RoomsSchedulerApp initialSnapshot={base} mode="member" bookingEnabled initialScreen="error" />,
  );

  const retry = Array.from(container.querySelectorAll<HTMLButtonElement>("button"))
    .find((button) => button.textContent?.trim() === "Try again");
  expect(retry).toBeTruthy();

  await act(async () => retry!.click());
  await settle();
  expect(container.textContent).toContain("Try again");
  expect(container.textContent).toContain("The latest schedule could not be verified.");
  expect(container.textContent).not.toContain("Choose an open span through your day.");

  await act(async () => retry!.click());
  await settle();
  expect(container.textContent).toContain("Choose an open span through your day.");
  expect(container.textContent).not.toContain("The latest schedule could not be verified.");
});

test("out-of-order snapshot responses never overwrite a newer date", async () => {
  const firstDate = "2026-08-15";
  const secondDate = "2026-08-20";
  const initialDate = "2026-08-18";
  const calls: Array<{ path: string; resolve: (value: Response) => void }> = [];
  const firstSnapshot = scheduleSnapshot({
    date: firstDate,
    eligibleDates: [firstDate, initialDate, secondDate],
    reservations: [namedReservation({
      id: "rrsv_first",
      date: firstDate,
      start: "10:00",
      end: "11:00",
      unitId: "room-1",
      displayName: "Earlier Day",
    })],
  });
  const secondSnapshot = scheduleSnapshot({
    date: secondDate,
    eligibleDates: [firstDate, initialDate, secondDate],
    reservations: [namedReservation({
      id: "rrsv_second",
      date: secondDate,
      start: "10:00",
      end: "11:00",
      unitId: "room-1",
      displayName: "Later Day",
    })],
  });
  vi.stubGlobal("fetch", vi.fn(async (path: string) => {
    if (!path.startsWith("/api/rooms/snapshot")) {
      return new Response(JSON.stringify({}), { status: 200, headers: { "Content-Type": "application/json" } });
    }
    return new Promise<Response>((resolve) => {
      calls.push({ path, resolve });
    });
  }));

  await render(
    <RoomsSchedulerApp
      initialSnapshot={scheduleSnapshot({
        date: initialDate,
        eligibleDates: [firstDate, initialDate, secondDate],
        reservations: [],
      })}
      mode="member"
      bookingEnabled
      initialScreen="availability"
    />,
  );

  const dayPicker = container.querySelector("[aria-label='Eligible Study Rooms dates']");
  const dayButtons = Array.from(dayPicker?.querySelectorAll<HTMLButtonElement>("button") ?? []);
  expect(dayButtons).toHaveLength(3);
  const firstButton = dayButtons.find((button) => button.textContent?.includes("15") && button.getAttribute("aria-pressed") === "false");
  const secondButton = dayButtons.find((button) => button.textContent?.includes("20") && button.getAttribute("aria-pressed") === "false");
  expect(firstButton).toBeTruthy();
  expect(secondButton).toBeTruthy();
  expect(firstButton?.getAttribute("aria-pressed")).toBe("false");
  expect(secondButton?.getAttribute("aria-pressed")).toBe("false");
  expect(firstButton).toBeDefined();
  expect(secondButton).toBeDefined();

  await act(async () => {
    secondButton!.click();
    firstButton!.click();
  });
  await settle();
  expect(calls).toHaveLength(2);

  const secondCall = calls[1];
  const firstCall = calls[0];
  secondCall.resolve(new Response(JSON.stringify(secondSnapshot), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  }));
  await settle();
  expect(container.textContent).toContain("Later Day");

  firstCall.resolve(new Response(JSON.stringify(firstSnapshot), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  }));
  await settle();
  expect(container.textContent).toContain("Later Day");
  expect(container.textContent).not.toContain("Earlier Day");
});

test("renders the closed state instead of an empty open grid for date_closed", async () => {
  const openDate = "2026-08-15";
  const closedDate = "2026-08-18";
  const view = scheduleSnapshot({ date: openDate, eligibleDates: [openDate, closedDate], reservations: [] });
  vi.stubGlobal("fetch", vi.fn(async (path: string) => {
    if (path.startsWith("/api/rooms/snapshot")) {
      return new Response(JSON.stringify({
        error: { code: "date_closed", message: "Study Rooms are not open on that date." },
      }), { status: 400, headers: { "Content-Type": "application/json" } });
    }
    return new Response(JSON.stringify({}), { status: 200, headers: { "Content-Type": "application/json" } });
  }));

  await render(
    <RoomsSchedulerApp initialSnapshot={view} mode="member" bookingEnabled initialScreen="availability" />,
  );

  const dayPicker = container.querySelector("[aria-label='Eligible Study Rooms dates']");
  const closedButton = Array.from(dayPicker?.querySelectorAll<HTMLButtonElement>("button") ?? [])
    .find((button) => button.textContent?.includes("18"));
  expect(closedButton).toBeTruthy();

  await act(async () => closedButton!.click());
  await settle();

  expect(container.textContent).toContain("Study Rooms are closed on this date.");
  // No room cards, no availability grid, and no booking control render underneath the notice.
  expect(container.querySelector("[aria-label='Resource type']")).toBeNull();
  expect(container.textContent).not.toContain("Choose start");
  // The existing date picker stays, so the member can pick a different date.
  expect(container.querySelectorAll("[aria-label='Eligible Study Rooms dates'] button")).toHaveLength(2);
});

test("renders the closed state instead of an empty open grid for date_closed (public mode)", async () => {
  const openDate = "2026-08-15";
  const closedDate = "2026-08-18";
  const view = scheduleSnapshot({ date: openDate, eligibleDates: [openDate, closedDate], reservations: [] });
  vi.stubGlobal("fetch", vi.fn(async (path: string) => {
    if (path.startsWith("/api/rooms/public-snapshot")) {
      return new Response(JSON.stringify({
        error: { code: "date_closed", message: "Study Rooms are not open on that date." },
      }), { status: 400, headers: { "Content-Type": "application/json" } });
    }
    return new Response(JSON.stringify({}), { status: 200, headers: { "Content-Type": "application/json" } });
  }));

  await render(
    <RoomsSchedulerApp initialSnapshot={view} mode="public" bookingEnabled={false} initialScreen="availability" />,
  );

  const dayPicker = container.querySelector("[aria-label='Eligible Study Rooms dates']");
  const closedButton = Array.from(dayPicker?.querySelectorAll<HTMLButtonElement>("button") ?? [])
    .find((button) => button.textContent?.includes("18"));
  expect(closedButton).toBeTruthy();

  await act(async () => closedButton!.click());
  await settle();

  expect(container.textContent).toContain("Study Rooms are closed on this date.");
  // No room cards, no availability grid, and no public booking control render underneath the notice.
  // (The header's own "Sign in to book" link is unrelated chrome and stays.)
  expect(container.querySelector("[aria-label='Resource type']")).toBeNull();
  expect(container.querySelector("[role='region']")).toBeNull();
  expect(container.textContent).not.toContain("Choose start");
  // The existing date picker stays, so a visitor can pick a different date.
  expect(container.querySelectorAll("[aria-label='Eligible Study Rooms dates'] button")).toHaveLength(2);
});

test("a late date_closed response for a superseded date does not replace the newer availability", async () => {
  const initialDate = "2026-08-15";
  const closedDate = "2026-08-18";
  const openDate = "2026-08-20";
  const calls: Array<{ path: string; resolve: (value: Response) => void }> = [];
  const openSnapshot = scheduleSnapshot({
    date: openDate,
    eligibleDates: [initialDate, closedDate, openDate],
    reservations: [namedReservation({
      id: "rrsv_open",
      date: openDate,
      start: "10:00",
      end: "11:00",
      unitId: "room-1",
      displayName: "Open Day",
    })],
  });
  vi.stubGlobal("fetch", vi.fn(async (path: string) => {
    if (!path.startsWith("/api/rooms/snapshot")) {
      return new Response(JSON.stringify({}), { status: 200, headers: { "Content-Type": "application/json" } });
    }
    return new Promise<Response>((resolve) => {
      calls.push({ path, resolve });
    });
  }));

  await render(
    <RoomsSchedulerApp
      initialSnapshot={scheduleSnapshot({
        date: initialDate,
        eligibleDates: [initialDate, closedDate, openDate],
        reservations: [],
      })}
      mode="member"
      bookingEnabled
      initialScreen="availability"
    />,
  );

  const dayPicker = container.querySelector("[aria-label='Eligible Study Rooms dates']");
  const dayButtons = Array.from(dayPicker?.querySelectorAll<HTMLButtonElement>("button") ?? []);
  const closedButton = dayButtons.find((button) => button.textContent?.includes("18"));
  const openButton = dayButtons.find((button) => button.textContent?.includes("20"));
  expect(closedButton).toBeTruthy();
  expect(openButton).toBeTruthy();

  // The member taps the closed date, then quickly the open one, before either
  // request settles.
  await act(async () => {
    closedButton!.click();
    openButton!.click();
  });
  await settle();
  expect(calls).toHaveLength(2);
  const closedCall = calls[0];
  const openCall = calls[1];

  // The newer (open-date) request settles first.
  openCall.resolve(new Response(JSON.stringify(openSnapshot), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  }));
  await settle();
  expect(container.textContent).toContain("Open Day");
  expect(container.querySelector("[aria-label='Resource type']")).not.toBeNull();

  // The superseded closed-date response arrives late and must not clobber it.
  closedCall.resolve(new Response(JSON.stringify({
    error: { code: "date_closed", message: "Study Rooms are not open on that date." },
  }), { status: 400, headers: { "Content-Type": "application/json" } }));
  await settle();
  expect(container.textContent).toContain("Open Day");
  expect(container.textContent).not.toContain("Study Rooms are closed on this date.");
  expect(container.querySelector("[aria-label='Resource type']")).not.toBeNull();
});

test("activates support mode session when checkSupportSession returns active session", async () => {
  const activeSession = {
    session: {
      id: "sup_test",
      actorUserId: "usr_admin",
      subjectUserId: "usr_test",
      reason: "Testing support mode",
      reasonCategory: "account_access" as const,
      scopeKey: "default",
      scope: ["rooms"],
      startedAt: "2026-09-02T10:00:00.000Z",
      expiresAt: "2026-09-02T10:15:00.000Z",
    },
    subject: {
      userId: "usr_test",
      displayName: "Grace L.",
      memberTitle: "Sister",
      accountStatusLabel: "Active",
    },
  };

  await render(
    <RoomsSchedulerApp
      initialSnapshot={snapshot([])}
      mode="member"
      bookingEnabled
      initialScreen="availability"
      checkSupportSession={() => Promise.resolve(activeSession)}
    />,
  );
  await settle();
  expect(container.textContent).toContain("Read-only in support mode");
});
