// @vitest-environment jsdom
import { act } from "react";
import { hydrateRoot } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { afterEach, expect, test, vi } from "vitest";

import { useWebShare } from "./use-web-share";

function ShareAffordance() {
  const canShare = useWebShare();
  return <div>{canShare ? <button type="button">Share invitation</button> : null}</div>;
}

afterEach(() => {
  vi.restoreAllMocks();
  Reflect.deleteProperty(navigator, "share");
});

test("the server renders no share button, because it cannot know the device", () => {
  // Node defines a `navigator` global that carries no `share`, which is what
  // made the old `typeof navigator !== "undefined"` guard fall through.
  expect("share" in navigator).toBe(false);
  expect(renderToString(<ShareAffordance />)).not.toContain("Share invitation");
});

test("a phone adopts the share button without discarding the server's markup", async () => {
  const serverHtml = renderToString(<ShareAffordance />);
  const container = document.createElement("div");
  container.innerHTML = serverHtml;
  document.body.appendChild(container);

  // A phone has Web Share; the server said it did not. Hydration must still
  // reuse the server's markup rather than throw it away and rebuild.
  Object.defineProperty(navigator, "share", {
    configurable: true,
    value: async () => {},
  });
  const serverDiv = container.firstElementChild;
  // React 19 reports a mismatch through `onRecoverableError`, not `console.error`.
  const recovered: string[] = [];
  vi.spyOn(console, "error").mockImplementation(() => {});

  await act(async () => {
    hydrateRoot(container, <ShareAffordance />, {
      onRecoverableError: (error) => recovered.push(String(error)),
    });
  });

  expect(recovered.filter((message) => /hydrat/i.test(message))).toEqual([]);
  // The surest proof the markup was reused: the server's own element is still
  // in the document rather than replaced by a client-built one.
  expect(container.firstElementChild).toBe(serverDiv);
  expect(container.textContent).toContain("Share invitation");
});
