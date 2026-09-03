import { afterEach, describe, expect, it, vi } from "vitest";
import { holdPublicEmailResponseFloor } from "./email-auth";

describe("public email timing floor", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("holds exactly 300ms when jitter is zero", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(0);
    const pending = holdPublicEmailResponseFloor(0, 0);
    await vi.advanceTimersByTimeAsync(299);
    let settled = false;
    void pending.then(() => { settled = true; });
    await Promise.resolve();
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    await pending;
    expect(settled).toBe(true);
  });

  it("holds exactly 350ms at the maximum cryptographic jitter boundary", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(0);
    const pending = holdPublicEmailResponseFloor(0, 50);
    await vi.advanceTimersByTimeAsync(349);
    let settled = false;
    void pending.then(() => { settled = true; });
    await Promise.resolve();
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    await pending;
    expect(settled).toBe(true);
  });
});
