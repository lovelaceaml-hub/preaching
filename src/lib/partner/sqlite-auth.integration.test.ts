import { afterAll, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const testDirectory = mkdtempSync(join(tmpdir(), "preaching-partner-sqlite-auth-"));
process.env.SQLITE_PATH = join(testDirectory, "partner.sqlite");
process.env.ADMIN_PASSCODE = "sqlite-auth-test-only";

const { getPartnerDb } = await import("./db");
const { setPersonalPin, verifyPersonalPin } = await import("./pin-auth");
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
});
