import { afterEach, describe, expect, it, vi } from "vitest";
import { passcodeMatches } from "./legacy-auth";

describe("legacy coordinator passcode", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("rejects missing and short configured passcodes", () => {
    vi.stubEnv("ADMIN_PASSCODE", "");
    expect(passcodeMatches("anything")).toBe(false);
    vi.stubEnv("ADMIN_PASSCODE", "too-short");
    expect(passcodeMatches("too-short")).toBe(false);
  });

  it("accepts only an exact configured passcode of at least 12 characters", () => {
    vi.stubEnv("ADMIN_PASSCODE", "local-only-passcode");
    expect(passcodeMatches("local-only-passcode")).toBe(true);
    expect(passcodeMatches("local-only-passcodE")).toBe(false);
  });
});
