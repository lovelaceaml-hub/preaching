import type { NextRequest, NextResponse } from "next/server";
import { afterEach, describe, expect, it } from "vitest";

import {
  isTemporaryPublicWorshipAccessEnabled,
  isWorshipDisabled,
} from "./flags";
import { withWorshipEnabled } from "./http";

const originalValue = process.env.WORSHIP_ENABLED;
const originalTemporaryValue = process.env.WORSHIP_TEMPORARY_PUBLIC_ACCESS;

afterEach(() => {
  if (originalValue === undefined) delete process.env.WORSHIP_ENABLED;
  else process.env.WORSHIP_ENABLED = originalValue;
  if (originalTemporaryValue === undefined) delete process.env.WORSHIP_TEMPORARY_PUBLIC_ACCESS;
  else process.env.WORSHIP_TEMPORARY_PUBLIC_ACCESS = originalTemporaryValue;
});

const request = {} as NextRequest;

function countingRoute() {
  const calls: number[] = [];
  const route = async (): Promise<NextResponse> => {
    calls.push(1);
    return { status: 200 } as NextResponse;
  };
  return { calls, guarded: withWorshipEnabled(route) };
}

describe("Worship kill switch", () => {
  it("is fail-open: only the exact string false disables Worship", () => {
    delete process.env.WORSHIP_ENABLED;
    expect(isWorshipDisabled()).toBe(false);
    process.env.WORSHIP_ENABLED = "";
    expect(isWorshipDisabled()).toBe(false);
    process.env.WORSHIP_ENABLED = "true";
    expect(isWorshipDisabled()).toBe(false);
    process.env.WORSHIP_ENABLED = "FALSE";
    expect(isWorshipDisabled()).toBe(false);
    process.env.WORSHIP_ENABLED = "false";
    expect(isWorshipDisabled()).toBe(true);
  });

  it("keeps temporary public access off unless the exact string true is set", () => {
    delete process.env.WORSHIP_TEMPORARY_PUBLIC_ACCESS;
    expect(isTemporaryPublicWorshipAccessEnabled()).toBe(false);
    process.env.WORSHIP_TEMPORARY_PUBLIC_ACCESS = "false";
    expect(isTemporaryPublicWorshipAccessEnabled()).toBe(false);
    process.env.WORSHIP_TEMPORARY_PUBLIC_ACCESS = "true";
    expect(isTemporaryPublicWorshipAccessEnabled()).toBe(true);
  });

  it("404s a guarded route without running it when Worship is off", async () => {
    process.env.WORSHIP_ENABLED = "false";
    const { calls, guarded } = countingRoute();
    const response = await guarded(request);
    expect(response.status).toBe(404);
    // The invitation accept route creates a profile and a department
    // membership, so the handler must not run at all.
    expect(calls).toHaveLength(0);
  });

  it("runs a guarded route normally when Worship is on", async () => {
    delete process.env.WORSHIP_ENABLED;
    const { calls, guarded } = countingRoute();
    const response = await guarded(request);
    expect(response.status).toBe(200);
    expect(calls).toHaveLength(1);
  });
});
