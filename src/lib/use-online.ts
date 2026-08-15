"use client";

import { useSyncExternalStore } from "react";

function subscribe(onChange: () => void): () => void {
  window.addEventListener("online", onChange);
  window.addEventListener("offline", onChange);
  return () => {
    window.removeEventListener("online", onChange);
    window.removeEventListener("offline", onChange);
  };
}

/**
 * Whether the browser currently has a connection.
 *
 * The server has no answer to that question, so it must be told to say "yes"
 * rather than left to guess — and `useSyncExternalStore` is the one hook that
 * lets a component state a server answer separately from the browser's.
 *
 * The Rooms screens used to read `navigator.onLine` into `useState`, guarded by
 * `typeof navigator === "undefined"` for the server. That guard silently
 * stopped working: Node now defines a `navigator` global, and it carries no
 * `onLine`, so the guard fell through and the expression came out undefined —
 * falsy. Every server render therefore claimed the reader was offline, the
 * browser rendered the schedule instead, and React discarded the entire
 * server-rendered page and rebuilt it on the phone. Reading through this hook
 * keeps the first render identical on both sides and updates the moment the
 * connection actually changes.
 */
export function useOnline(): boolean {
  return useSyncExternalStore(subscribe, () => navigator.onLine, () => true);
}
