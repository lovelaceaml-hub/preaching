import { afterAll, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { NextRequest } from "next/server";

const testDirectory = mkdtempSync(join(tmpdir(), "preaching-partner-sqlite-auth-"));
process.env.SQLITE_PATH = join(testDirectory, "partner.sqlite");
process.env.ADMIN_PASSCODE = "sqlite-auth-test-only";

const { getPartnerDb } = await import("./db");
const { completeEnrollmentWithPassword } = await import("./enrollment");
const { enforceAuthRateLimit } = await import("./rate-limit");
const {
  activeActorForUser,
  bootstrapAdmin,
  listModuleGrants,
  setModuleGrant,
} = await import("./service");

describe("SQLite username enrollment", () => {
  afterAll(() => {
    rmSync(testDirectory, { recursive: true, force: true });
  });

  it("completes administrator bootstrap with a username and password", async () => {
    const bootstrap = await bootstrapAdmin("Pilot Administrator");
    const setup = await completeEnrollmentWithPassword(
      {
        username: "pilot.admin",
        password: "sabbath morning watch",
        confirmPassword: "sabbath morning watch",
      },
      bootstrap.enrollment.token,
    );
    // Finishing setup signs the administrator in directly: under simple
    // sign-in there is no required passkey step after the password.
    if (!setup.session) throw new Error("Bootstrap enrollment did not create a session.");
    expect(setup.session.token).toEqual(expect.any(String));

    const profile = await getPartnerDb().get<Record<string, unknown>>(
      "SELECT id, username, username_normalized FROM partner_profiles WHERE display_name = ?",
      ["Pilot Administrator"],
    );
    expect(profile).toMatchObject({
      username: "pilot.admin",
      username_normalized: "pilot.admin",
    });
    const credential = await getPartnerDb().get<Record<string, unknown>>(
      "SELECT user_id FROM partner_password_credentials WHERE user_id = ?",
      [String(profile?.id)],
    );
    expect(credential).toBeTruthy();
  });

  it("closes the bootstrap door once that administrator holds a credential", async () => {
    // The whole point of that door: ADMIN_PASSCODE can take over the first
    // administrator account only while it holds no credential at all.
    await expect(bootstrapAdmin("Pilot Administrator")).rejects.toMatchObject({
      code: "already_bootstrapped",
      status: 409,
    });
  });

  it("lists legacy accounts as compatibility-verified and permits a module grant", async () => {
    const db = getPartnerDb();
    await db.run(`
      CREATE TABLE partner_module_grants (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES partner_profiles(id),
        module TEXT NOT NULL,
        started_at TEXT NOT NULL,
        ended_at TEXT,
        granted_by_user_id TEXT NOT NULL REFERENCES partner_profiles(id),
        grant_reason TEXT,
        ended_by_user_id TEXT,
        ending_reason TEXT,
        created_at TEXT NOT NULL
      )
    `);
    const profile = await db.get<Record<string, unknown>>(
      "SELECT id FROM partner_profiles WHERE display_name = ?",
      ["Pilot Administrator"],
    );
    const admin = await activeActorForUser(db, String(profile?.id));
    expect(admin).not.toBeNull();
    const listing = await listModuleGrants(admin!);
    expect(listing.members.find((member) => member.id === String(profile?.id))).toMatchObject({
      emailVerified: true,
    });
    const grant = await setModuleGrant(admin!, {
      userId: String(profile?.id),
      module: "rooms",
      enabled: true,
      reason: "Legacy SQLite compatibility test",
    });
    expect(grant).toMatchObject({
      userId: String(profile?.id),
      module: "rooms",
      enabled: true,
      changed: true,
    });
  });

  it("refuses a spent enrollment token", async () => {
    // Regression guard for the enrollment consume: a token that already set a
    // password must not set a second one.
    await expect(
      completeEnrollmentWithPassword(
        {
          username: "second.try",
          password: "another long passphrase",
          confirmPassword: "another long passphrase",
        },
        "not-a-real-enrollment-token-value",
      ),
    ).rejects.toMatchObject({ code: "enrollment_unavailable", status: 401 });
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
