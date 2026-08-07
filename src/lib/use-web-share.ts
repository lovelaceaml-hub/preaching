"use client";

import { useSyncExternalStore } from "react";

function noop(): void {}

function subscribe(): () => void {
  // Whether the device can hand a link to a share sheet is fixed for the life
  // of the page, so there is nothing to listen to. `useSyncExternalStore` still
  // wants a subscribe function, and this one has no work to undo.
  return noop;
}

/**
 * Whether this device offers a share sheet the app can hand a link to.
 *
 * The server cannot know, so it must be told to answer "no" rather than left to
 * guess — and `useSyncExternalStore` is the one hook that lets a component
 * state a server answer separately from the browser's, then adopt the browser's
 * once hydration is finished.
 *
 * Reading `typeof navigator.share === "function"` straight through a render
 * looks safe behind a `typeof navigator === "undefined"` guard, but that guard
 * was written for a Node that had no `navigator` global. Node defines one now,
 * and it carries no `share`, so the guard falls through and the server settles
 * on "no". A phone says "yes" — iOS Safari and Android Chrome both implement
 * Web Share — so the phone's first render disagreed with the server's markup
 * and React threw the whole server-rendered management screen away and rebuilt
 * it on the phone. Desktop browsers without Web Share happen to agree with the
 * server, which is why the fault stayed hidden. Reading through this hook keeps
 * the first render identical on both sides, and the share button appears a beat
 * later on the devices that can actually use it.
 */
export function useWebShare(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => typeof navigator.share === "function",
    () => false,
  );
}
