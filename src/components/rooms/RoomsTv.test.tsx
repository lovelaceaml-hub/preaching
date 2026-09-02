// @vitest-environment jsdom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { RoomsTv } from "./RoomsTv";

let container: HTMLDivElement;
let root: Root | null = null;

beforeEach(() => {
  container = document.createElement("div");
  document.body.appendChild(container);
  window.localStorage.clear();
});

afterEach(async () => {
  if (root) {
    const current = root;
    await act(async () => {
      current.unmount();
    });
    root = null;
  }
  container.remove();
  vi.restoreAllMocks();
  vi.useRealTimers();
  window.localStorage.clear();
});

test("shows Unknown instead of stale room state when the cached snapshot is older than the staleness bound", async () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-08-15T18:00:00.000Z"));
  const staleAfterMs = 5 * 15_000;
  const date = "2026-08-15";
  const snapshot = {
    date,
    reservations: [{
      unitId: "room-1",
      start: "10:00",
      end: "11:00",
      name: "Open Room",
      purpose: "Group",
    }],
  };
  const staleTime = Date.now() - staleAfterMs - 1;

  window.localStorage.setItem(
    `lv-zion-public-rooms-tv:v1:${date}`,
    JSON.stringify({ etag: "w", savedAt: staleTime, snapshot }),
  );

  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({}), {
    status: 500,
    headers: { "Content-Type": "application/json" },
  })));

  await act(async () => {
    root = createRoot(container);
    root.render(<RoomsTv eligibleDates={[date]} />);
  });

  const statusCards = Array.from(container.querySelectorAll("article"))
    .filter((article) => article.querySelector("header strong")?.textContent?.startsWith("Study Room"));
  expect(statusCards).toHaveLength(4);
  expect(statusCards.every((card) => card.textContent?.includes("Unknown"))).toBe(true);
  expect(container.textContent).not.toContain("Open Room");
  expect(container.textContent).not.toContain("10:00 AM to 11:00 AM");
  expect(container.textContent).toContain("Reconnecting");
});

test("renders Closed for every room on a date_closed response", async () => {
  const date = "2026-08-15";
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({
    error: { code: "date_closed", message: "Study Rooms are not open on that date." },
  }), {
    status: 400,
    headers: { "Content-Type": "application/json" },
  })));

  await act(async () => {
    root = createRoot(container);
    root.render(<RoomsTv eligibleDates={[date]} />);
  });

  const statusCards = Array.from(container.querySelectorAll("article"))
    .filter((article) => article.querySelector("header strong")?.textContent?.startsWith("Study Room"));
  expect(statusCards).toHaveLength(4);
  expect(statusCards.every((card) => card.textContent?.includes("Closed"))).toBe(true);
  // An empty timeline: no reservation blocks render for any lane.
  expect(container.querySelectorAll("[title]").length).toBe(0);
  expect(container.textContent).toContain("Study Rooms are closed on this date.");
});
