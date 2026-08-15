// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import type { RoomCoordinatorLiveProjection } from "@/lib/rooms/types";
import { RoomsCoordinatorBoard } from "./RoomsCoordinatorBoard";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const initial: RoomCoordinatorLiveProjection = {
  date: "2026-08-15",
  lastUpdatedAt: "2026-08-15T12:00:00.000Z",
  reservations: [],
};

let container: HTMLDivElement;
let root: Root | null = null;

beforeEach(() => {
  vi.useFakeTimers();
  container = document.createElement("div");
  document.body.appendChild(container);
  Object.defineProperty(navigator, "onLine", { configurable: true, value: true });
});

afterEach(() => {
  root?.unmount();
  root = null;
  vi.useRealTimers();
  vi.restoreAllMocks();
  container.remove();
});

test("coordinator board serializes slow refreshes and marks failures stale", async () => {
  let resolveFirst: ((response: Response) => void) | null = null;
  const fetchMock = vi.fn(() => new Promise<Response>((resolve) => { resolveFirst = resolve; }));
  vi.stubGlobal("fetch", fetchMock);
  await act(async () => {
    root = createRoot(container);
    root.render(<RoomsCoordinatorBoard initialSnapshot={initial} />);
  });

  await act(async () => { await vi.advanceTimersByTimeAsync(16_000); });
  expect(fetchMock).toHaveBeenCalledTimes(1);
  expect((fetchMock.mock.calls as unknown as Array<[string]>)[0]?.[0]).toBe("/api/rooms/coordinator-live?date=2026-08-15");
  await act(async () => {
    resolveFirst?.(new Response(JSON.stringify(initial), { status: 200, headers: { "Content-Type": "application/json" } }));
    await Promise.resolve();
  });
  expect(container.textContent).toContain("Verified schedule");

  fetchMock.mockRejectedValueOnce(new Error("offline"));
  await act(async () => { await vi.advanceTimersByTimeAsync(8_000); });
  expect(container.textContent).toContain("Stale · verify before acting");
  expect(container.textContent).not.toContain("schedule, verified");
});

test("coordinator headlines never call stale, offline, or reconnecting data live", async () => {
  vi.stubGlobal("fetch", vi.fn(() => new Promise<Response>(() => {})));

  await act(async () => {
    root = createRoot(container);
    root.render(<RoomsCoordinatorBoard initialSnapshot={initial} initialVerified={false} />);
  });
  expect(container.textContent).toContain("schedule needs verification");
  expect(container.textContent).not.toContain("schedule, verified");
  expect(container.textContent).not.toContain("Verified schedule");

  await act(async () => {
    Object.defineProperty(navigator, "onLine", { configurable: true, value: false });
    window.dispatchEvent(new Event("offline"));
  });
  expect(container.textContent).toContain("schedule is offline");
  expect(container.textContent).not.toContain("schedule, verified");

  await act(async () => {
    Object.defineProperty(navigator, "onLine", { configurable: true, value: true });
    window.dispatchEvent(new Event("online"));
  });
  expect(container.textContent).toContain("Reconnecting to today’s schedule");
  expect(container.textContent).not.toContain("schedule, verified");
});
