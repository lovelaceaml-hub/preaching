import { describe, expect, it } from "vitest";

import {
  isLoopbackHost,
  isPreviewRequestAllowed,
  isPreviewRouteAllowed,
  isVercelPreviewHost,
  isVercelRuntime,
} from "./preview-routes";

describe("preview route host guard", () => {
  it.each([
    "localhost",
    "localhost:3218",
    "127.0.0.1",
    "127.0.0.1:3218",
    "[::1]",
    "[::1]:3218",
  ])("accepts loopback Host %s", (host) => {
    expect(isLoopbackHost(host)).toBe(true);
  });

  it.each([
    "lvzion.vercel.app",
    "localhost.evil.example",
    "127.0.0.1.evil.example",
    "[::2]",
    "127.0.0.1:65536",
    "",
  ])("rejects non-loopback Host %s", (host) => {
    expect(isLoopbackHost(host)).toBe(false);
  });

  it.each([
    "lv-zion-git-preview-lovelaceaml.vercel.app",
    "lv-zion-8f3c2a1b2-lovelaceaml.vercel.app:443",
  ])("recognizes Vercel preview Host %s", (host) => {
    expect(isVercelPreviewHost(host)).toBe(true);
  });

  it.each(["lvzion.vercel.app", "preview.vercel.app.evil.example", "localhost"]) (
    "rejects non-preview Host %s",
    (host) => {
      expect(isVercelPreviewHost(host)).toBe(false);
    },
  );

  it("does not treat x-forwarded-host as the request host", () => {
    const requestHeaders = new Headers({
      host: "lvzion.vercel.app",
      "x-forwarded-host": "localhost",
    });
    expect(isPreviewRequestAllowed(requestHeaders, {})).toBe(false);
  });
});

describe("preview route deployment guard", () => {
  it("recognizes Vercel and production environments", () => {
    expect(isVercelRuntime({ VERCEL: "1" })).toBe(true);
    expect(isVercelRuntime({ VERCEL_ENV: "production" })).toBe(true);
    expect(isVercelRuntime({ VERCEL_ENV: "preview" })).toBe(false);
  });

  it("denies a loopback request when Vercel marks the runtime", () => {
    expect(isPreviewRouteAllowed("127.0.0.1:3218", { VERCEL: "1" })).toBe(false);
    expect(isPreviewRouteAllowed("[::1]:3218", { VERCEL_ENV: "production" })).toBe(false);
    expect(isPreviewRouteAllowed("127.0.0.1:3218", {})).toBe(true);
  });

  it("allows only flagged Vercel preview requests on a Vercel preview Host", () => {
    const host = "lv-zion-git-preview-lovelaceaml.vercel.app";
    expect(isPreviewRouteAllowed(host, { VERCEL_ENV: "preview", LV_ZION_UI_PREVIEW: "true" })).toBe(true);
    expect(isPreviewRouteAllowed(host, { VERCEL_ENV: "preview" })).toBe(false);
    expect(isPreviewRouteAllowed(host, { VERCEL_ENV: "production", LV_ZION_UI_PREVIEW: "true" })).toBe(false);
    expect(isPreviewRouteAllowed("lvzion.vercel.app", { VERCEL_ENV: "preview", LV_ZION_UI_PREVIEW: "true" })).toBe(false);
  });
});
