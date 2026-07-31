import { afterAll, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { NextRequest } from "next/server";

const testDirectory = mkdtempSync(join(tmpdir(), "preaching-partner-sqlite-auth-"));
process.env.SQLITE_PATH = join(testDirectory, "partner.sqlite");
process.env.ADMIN_PASSCODE = "sqlite-auth-test-only";

const { getPartnerDb } = await import("./db");
const { setPersonalPin, verifyPersonalPin } = await import("./pin-auth");
const { enforceAuthRateLimit } = await import("./rate-limit");
const { bootstrapAdmin } = await import("./service");

describe("SQLite username enrollment", () => {
  afterAll(() => {
    rmSync(testDirectory, { recursive: true, force: true });
  });

  it("completes administrator bootstrap and requires passkey sign-in", async () => {
    const bootstrap = await bootstrapAdmin("Pilot Administrator");
    const setup = await setPersonalPin(
      { username: "pilot.admin", pin: "640275", confirmPin: "640275" },
      null,
      bootstrap.enrollment.token,
    );
    expect(setup.hasPin).toBe(true);

    await expect(
      verifyPersonalPin({
        username: "PILOT.ADMIN",
        pin: "640275",
      }),
    ).rejects.toMatchObject({
      code: "passkey_required",
      status: 403,
    });

    const profile = await getPartnerDb().get<Record<string, unknown>>(
      "SELECT username, username_normalized FROM partner_profiles WHERE display_name = ?",
      ["Pilot Administrator"],
    );
    expect(profile).toMatchObject({
      username: "pilot.admin",
      username_normalized: "pilot.admin",
    });
  });

  it("blocks reusable join floods by both IP address and link token", async () => {
    const requestFrom = (address: string) => new NextRequest(
      "http://localhost/api/partner/group-join-links/example",
      { method: "POST", headers: { "x-forwarded-for": address } },
    );

    for (let attempt = 0; attempt < 5; attempt += 1) {
      await enforceAuthRateLimit(
        requestFrom("192.0.2.10"),
        "join_application",
        { subject: "link-ip-boundary" },
      );
    }
    await expect(
      enforceAuthRateLimit(
        requestFrom("192.0.2.10"),
        "join_application",
        { subject: "link-ip-boundary" },
      ),
    ).rejects.toMatchObject({ code: "rate_limited", status: 429 });

    for (let attempt = 0; attempt < 20; attempt += 1) {
      await enforceAuthRateLimit(
        requestFrom(`198.51.100.${attempt + 1}`),
        "join_application",
        { subject: "link-token-boundary" },
      );
    }
    await expect(
      enforceAuthRateLimit(
        requestFrom("198.51.100.250"),
        "join_application",
        { subject: "link-token-boundary" },
      ),
    ).rejects.toMatchObject({ code: "rate_limited", status: 429 });
  });
});
