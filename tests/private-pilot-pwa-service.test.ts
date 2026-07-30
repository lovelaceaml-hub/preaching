import { readFileSync } from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { describe, expect, it, vi } from "vitest";

type FetchListener = (event: {
  request: Request;
  respondWith: (response: Promise<Response>) => void;
}) => void;

function loadServiceWorker() {
  const listeners = new Map<string, (event: never) => void>();
  const match = vi.fn(async () => undefined);
  const put = vi.fn(async () => undefined);
  const addAll = vi.fn(async () => undefined);
  const fetchMock = vi.fn(async () => new Response("static", { status: 200 }));
  const cache = { addAll, match, put };

  const context = vm.createContext({
    URL,
    Set,
    Promise,
    fetch: fetchMock,
    caches: {
      open: vi.fn(async () => cache),
      keys: vi.fn(async () => []),
      delete: vi.fn(async () => true),
    },
    self: {
      location: { origin: "https://companion.example.ts.net:10000" },
      clients: { claim: vi.fn(async () => undefined) },
      skipWaiting: vi.fn(async () => undefined),
      addEventListener: (
        type: string,
        listener: (event: never) => void,
      ) => {
        listeners.set(type, listener);
      },
    },
  });

  vm.runInContext(
    readFileSync(path.join(process.cwd(), "public/sw.js"), "utf8"),
    context,
  );

  return {
    fetchListener: listeners.get("fetch") as FetchListener,
    fetchMock,
    match,
    put,
  };
}

describe("private Companion PWA", () => {
  it("never intercepts or caches HTML, Partner routes, APIs, or private data", () => {
    const { fetchListener, fetchMock, match, put } = loadServiceWorker();

    for (const pathname of [
      "/",
      "/partner",
      "/partner/contacts",
      "/api/partner/me",
      "/manifest.webmanifest",
      "/not-a-public-icon.png",
    ]) {
      const respondWith = vi.fn();
      fetchListener({
        request: new Request(
          `https://companion.example.ts.net:10000${pathname}`,
        ),
        respondWith,
      });
      expect(respondWith).not.toHaveBeenCalled();
    }

    expect(fetchMock).not.toHaveBeenCalled();
    expect(match).not.toHaveBeenCalled();
    expect(put).not.toHaveBeenCalled();
  });

  it("caches only same-origin public icons and Next static assets", async () => {
    const { fetchListener, fetchMock, put } = loadServiceWorker();

    for (const pathname of [
      "/icon-192.png",
      "/apple-touch-icon.png",
      "/_next/static/chunks/app.js",
      "/_next/static/css/app.css",
    ]) {
      let responsePromise: Promise<Response> | undefined;
      fetchListener({
        request: new Request(
          `https://companion.example.ts.net:10000${pathname}`,
        ),
        respondWith: (response) => {
          responsePromise = response;
        },
      });
      expect(responsePromise).toBeDefined();
      await responsePromise;
    }

    const crossOriginRespondWith = vi.fn();
    fetchListener({
      request: new Request("https://example.com/_next/static/chunks/app.js"),
      respondWith: crossOriginRespondWith,
    });

    expect(crossOriginRespondWith).not.toHaveBeenCalled();
    expect(fetchMock).toHaveBeenCalledTimes(4);
    expect(put).toHaveBeenCalledTimes(4);
  });

  it("registers the worker and includes iPhone install metadata", () => {
    const registration = readFileSync(
      path.join(process.cwd(), "src/components/PwaRegistration.tsx"),
      "utf8",
    );
    const layout = readFileSync(
      path.join(process.cwd(), "src/app/layout.tsx"),
      "utf8",
    );

    expect(registration).toContain('register("/sw.js"');
    expect(registration).toContain('updateViaCache: "none"');
    expect(layout).toContain("capable: true");
    expect(layout).toContain('url: "/apple-touch-icon.png"');
    expect(layout).toContain("<PwaRegistration />");
  });

  it("keeps service state gitignored and installation tailnet-only", () => {
    const gitignore = readFileSync(
      path.join(process.cwd(), ".gitignore"),
      "utf8",
    );
    const installer = readFileSync(
      path.join(process.cwd(), "scripts/install-private-pilot.sh"),
      "utf8",
    );
    const uninstaller = readFileSync(
      path.join(process.cwd(), "scripts/uninstall-private-pilot.sh"),
      "utf8",
    );
    const plist = readFileSync(
      path.join(
        process.cwd(),
        "setup/com.anthony.preaching-companion.plist.template",
      ),
      "utf8",
    );

    expect(gitignore).toMatch(/^\/data\/$/m);
    expect(installer).toContain('serve --bg --https="$TAILSCALE_PORT"');
    expect(installer).toContain(
      'assert_private_serve_port_available "$SERVE_BEFORE" "$TAILSCALE_HOST"',
    );
    expect(installer).toContain(
      "port 10000 already belongs to another service",
    );
    expect(installer).toContain(
      "Tailscale Serve status could not be verified",
    );
    expect(installer).not.toContain("|| printf '{}'");
    expect(installer).not.toContain("tailscale funnel");
    expect(uninstaller).toContain('serve --https="$TAILSCALE_PORT" off');
    expect(uninstaller).toContain(
      'private_serve_mapping_owned "$SERVE_BEFORE" "$TAILSCALE_HOST"',
    );
    expect(uninstaller).toContain(
      "port 10000 belongs to another service",
    );
    expect(uninstaller).not.toContain("|| printf '{}'");
    expect(uninstaller).not.toContain("serve reset");
    expect(installer).toContain('LOCAL_ORIGIN="http://127.0.0.1:3012"');
    expect(installer).toContain("existing_parent_command");
    expect(installer).toContain("$PROJECT/scripts/start-private-pilot.mjs");
    expect(plist).toContain("<string>__NODE__</string>");
    expect(plist).toContain("<string>--env-file=__ENV__</string>");
    expect(plist).not.toContain("<string>/bin/bash</string>");
    expect(plist).toContain("<key>KeepAlive</key>");
    expect(plist).toContain("<key>Umask</key>");
    expect(installer).toContain("-name 'private-pilot.sqlite*'");
  });
});
