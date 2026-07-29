import { afterAll, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { NextRequest } from "next/server";

const testDirectory = mkdtempSync(join(tmpdir(), "preaching-private-pilot-"));
const previousEnvironment = {
  autoAdmin: process.env.PREACHING_PRIVATE_PILOT_AUTO_ADMIN,
  companionEnabled: process.env.PREACHING_COMPANION_ENABLED,
  databaseUrl: process.env.DATABASE_URL,
  pilotAgeGroup: process.env.PREACHING_COMPANION_PILOT_AGE_GROUP_ID,
  sqlitePath: process.env.SQLITE_PATH,
  vercel: process.env.VERCEL,
};

process.env.SQLITE_PATH = join(testDirectory, "private-pilot.sqlite");
process.env.PREACHING_PRIVATE_PILOT_AUTO_ADMIN = "true";
process.env.PREACHING_COMPANION_ENABLED = "true";
process.env.PREACHING_COMPANION_PILOT_AGE_GROUP_ID =
  "age_11111111111111111111111111111111";
delete process.env.DATABASE_URL;
delete process.env.VERCEL;

const {
  privatePilotActorForRequest,
  privatePilotAutoAdminAllowed,
} = await import("./private-pilot");
const { actorDto } = await import("./service");
const { getPartnerDb, setPartnerDbForTests } = await import("./db");
const {
  privatePilotFixtureWeekStart,
  seedPrivatePilotFixtures,
} = await import("./private-pilot-fixtures");

function addDays(value: string, count: number): string {
  const date = new Date(`${value}T12:00:00Z`);
  date.setUTCDate(date.getUTCDate() + count);
  return date.toISOString().slice(0, 10);
}

function restoreEnvironment(
  name: keyof typeof previousEnvironment,
  environmentName: string,
): void {
  const value = previousEnvironment[name];
  if (value === undefined) delete process.env[environmentName];
  else process.env[environmentName] = value;
}

describe("private pilot automatic administrator", () => {
  afterAll(() => {
    setPartnerDbForTests(null);
    restoreEnvironment("autoAdmin", "PREACHING_PRIVATE_PILOT_AUTO_ADMIN");
    restoreEnvironment("companionEnabled", "PREACHING_COMPANION_ENABLED");
    restoreEnvironment("databaseUrl", "DATABASE_URL");
    restoreEnvironment("pilotAgeGroup", "PREACHING_COMPANION_PILOT_AGE_GROUP_ID");
    restoreEnvironment("sqlitePath", "SQLITE_PATH");
    restoreEnvironment("vercel", "VERCEL");
    rmSync(testDirectory, { recursive: true, force: true });
  });

  it("permits only an explicit loopback SQLite pilot", () => {
    expect(privatePilotFixtureWeekStart("2026-08-02")).toBe("2026-07-27");
    expect(privatePilotFixtureWeekStart("2026-08-03")).toBe("2026-08-03");
    expect(privatePilotAutoAdminAllowed({
      autoAdmin: "true",
      hostHeader: "localhost:3012",
      hostname: "localhost",
    })).toBe(true);
    expect(privatePilotAutoAdminAllowed({
      autoAdmin: "true",
      hostHeader: "127.0.0.1:3012",
      hostname: "127.0.0.1",
    })).toBe(true);
    expect(privatePilotAutoAdminAllowed({
      autoAdmin: "true",
      hostHeader: "preview.example.org",
      hostname: "localhost",
    })).toBe(false);
    expect(privatePilotAutoAdminAllowed({
      autoAdmin: "true",
      hostHeader: "preview.example.org",
      hostname: "preview.example.org",
    })).toBe(false);
    expect(privatePilotAutoAdminAllowed({
      autoAdmin: "true",
      databaseUrl: "postgres://shared",
      hostHeader: "localhost:3012",
      hostname: "localhost",
    })).toBe(false);
    expect(privatePilotAutoAdminAllowed({
      autoAdmin: "true",
      hostHeader: "localhost:3012",
      hostname: "localhost",
      vercel: "1",
    })).toBe(false);
  });

  it("provisions Anthony once with member placement and administrator authority", async () => {
    const db = getPartnerDb();
    const existingAt = "2026-07-01T00:00:00.000Z";
    await db.run(
      `INSERT INTO partner_profiles
        (id, display_name, login_name_normalized, username, username_normalized,
         username_set_at, language, active, created_at, updated_at)
       VALUES
        ('usr_e0000000000000000000000000000001', 'Existing Anthony', 'existing anthony',
         'anthony', 'anthony', ?, 'en', 1, ?, ?),
        ('usr_e0000000000000000000000000000002', 'Retired Anthony', 'retired anthony',
         'anthony.pilot', 'anthony.pilot', ?, 'en', 0, ?, ?)`,
      [
        existingAt,
        existingAt,
        existingAt,
        existingAt,
        existingAt,
        existingAt,
      ],
    );
    const request = new NextRequest("http://localhost:3012/api/partner/me", {
      headers: { host: "localhost:3012" },
    });
    const first = await privatePilotActorForRequest(request);
    await db.run(
      `INSERT INTO partner_memberships
        (id, user_id, role, age_group_id, group_id, unit_id, active, started_at,
         ended_at, created_by)
       VALUES
        ('mem_e0000000000000000000000000000001',
         'usr_f0000000000000000000000000000001', 'member',
         'age_11111111111111111111111111111111',
         'grp_f0000000000000000000000000000001',
         'unt_f0000000000000000000000000000001',
         0, '2026-06-01T00:00:00.000Z', '2026-06-30T00:00:00.000Z',
         'usr_f0000000000000000000000000000001')`,
    );
    const second = await privatePilotActorForRequest(request);

    expect(first).toMatchObject({
      user: {
        displayName: "Anthony",
        username: "anthony.pilot.2",
      },
      isAppAdmin: true,
      ageGroupIds: ["age_11111111111111111111111111111111"],
    });
    expect(first?.capabilities.activeRosterPlacement).toMatchObject({
      ageGroupId: "age_11111111111111111111111111111111",
    });
    expect(first?.capabilities.canManageAllOrganization).toBe(true);
    expect((await actorDto(first!)).scopes).toMatchObject({
      companionEnabled: true,
      isAppAdmin: true,
      privatePilotAutoAdmin: true,
    });
    expect(second?.user.id).toBe(first?.user.id);

    const counts = await db.get<{
      profiles: number;
      memberships: number;
      audits: number;
      assignments: number;
      groups: number;
      locations: number;
      mockSeeds: number;
    }>(
      `SELECT
        (SELECT COUNT(*) FROM partner_profiles) AS profiles,
        (SELECT COUNT(*) FROM partner_memberships) AS memberships,
        (SELECT COUNT(*) FROM partner_audit_events
          WHERE action = 'private_pilot.bootstrap') AS audits,
        (SELECT COUNT(*) FROM partner_audit_events
          WHERE action = 'private_pilot.mock_seed') AS mockSeeds,
        (SELECT COUNT(*) FROM partner_groups) AS groups,
        (SELECT COUNT(*) FROM partner_assignments) AS assignments,
        (SELECT COUNT(*) FROM locations) AS locations`,
    );
    expect(counts).toMatchObject({
      assignments: 10,
      audits: 1,
      groups: 3,
      memberships: 14,
      mockSeeds: 1,
      profiles: 15,
    });
    expect(counts?.locations).toBeGreaterThan(0);
    await expect(db.get(
      `SELECT active, ended_at FROM partner_memberships
        WHERE id = 'mem_e0000000000000000000000000000001'`,
    )).resolves.toEqual({
      active: 0,
      ended_at: "2026-06-30T00:00:00.000Z",
    });

    const nextWeekStart = addDays(privatePilotFixtureWeekStart(), 7);
    await db.transaction((tx) =>
      seedPrivatePilotFixtures(
        tx,
        "age_11111111111111111111111111111111",
        "2026-08-03T12:00:00.000Z",
        nextWeekStart,
      )
    );
    const rollover = await db.get<{
      activeAssignments: number;
      cancelledFixtures: number;
      mockSeeds: number;
    }>(
      `SELECT
        (SELECT COUNT(*) FROM partner_assignments
          WHERE date >= ? AND date <= ? AND status <> 'cancelled') AS activeAssignments,
        (SELECT COUNT(*) FROM partner_assignments
          WHERE exception_reason = 'Fictional private-pilot sample'
            AND status = 'cancelled') AS cancelledFixtures,
        (SELECT COUNT(*) FROM partner_audit_events
          WHERE action = 'private_pilot.mock_seed') AS mockSeeds`,
      [nextWeekStart, addDays(nextWeekStart, 13)],
    );
    expect(rollover).toMatchObject({
      activeAssignments: 10,
      mockSeeds: 2,
    });
    expect(rollover?.cancelledFixtures).toBeGreaterThanOrEqual(7);
  });

  it("does not create an actor for a non-loopback request", async () => {
    await expect(
      privatePilotActorForRequest(
        new NextRequest("https://preview.example.org/api/partner/me"),
      ),
    ).resolves.toBeNull();
  });

  it("denies a spoofed non-loopback Host header", async () => {
    await expect(
      privatePilotActorForRequest(
        new NextRequest("http://localhost:3012/api/partner/me", {
          headers: { host: "preview.example.org" },
        }),
      ),
    ).resolves.toBeNull();
  });
});
