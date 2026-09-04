import { PGlite, type Transaction } from "@electric-sql/pglite";
import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { setPartnerDbForTests, type PartnerSql, type SqlRunResult } from "./db";
import {
  acceptInvitation,
  activateClaimedInvitation,
  actorFromSessionToken,
  changeAssignmentLocation,
  cancelAssignment,
  confirmAssignment,
  confirmWeeklyAvailability,
  createInvitation,
  createSelfAssignment,
  createOrganizationBulk,
  createPlanningWeek,
  createSession,
  deleteMember,
  appointGlobalRole,
  endGlobalRole,
  generateSuggestions,
  getCalendar,
  getMembers,
  getOrganization,
  listGlobalRoles,
  listInvitations,
  publishPlanningWeek,
  previewInvitation,
  previewMemberDelete,
  previewOrganizationArchive,
  previewOrganizationDelete,
  purgeExpiredInvitationContacts,
  deleteOrganization,
  resendInvitation,
  revokeInvitation,
  reviewSelfAssignment,
  reviewSuggestion,
  setMembershipActive,
  setOrganizationArchived,
  setUsername,
} from "./service";
import {
  calendarExportForActor,
  calendarFeedForToken,
  createCalendarFeed,
  revokeCalendarFeed,
} from "./calendar-feed";
import {
  beginIdempotentMutation,
  completeIdempotentMutation,
  failIdempotentMutation,
} from "./idempotency";
import {
  createSupportRequest,
  listSupportRequests,
  setSupportNotificationEmail,
  updateSupportRequest,
} from "./support";
import { deleteTextingPhone, recordTwilioWebhook } from "./texting";
import { PartnerError } from "./types";
import { requireRecoveryAuthority } from "./recovery-authority";
import { acceptRecoveryLink } from "./recovery";
import { withPassedTransactionContext } from "./account-authority";
import { completeEnrollmentWithPassword } from "./enrollment";
import { openSignup, setAccountPassword, signInWithPassword } from "./account-password";
import { hashSecret } from "./crypto";
import {
  completeAssignmentReport,
  createMinistryContact,
  getAssignmentReport,
  openAssignmentReport,
} from "./ministry-service";

process.env.PREACHING_COMPANION_ENABLED = "true";
process.env.PREACHING_COMPANION_PILOT_AGE_GROUP_ID =
  "age_11111111111111111111111111111111";

type QueryClient = Pick<PGlite, "query"> | Transaction;
type Row = Record<string, unknown>;

function numbered(query: string): string {
  let index = 0;
  return query.replace(/\?/g, () => `$${++index}`);
}

class PGlitePartnerSql implements PartnerSql {
  readonly dialect = "postgres" as const;
  lastRun: { query: string; params: unknown[] } | null = null;

  constructor(
    private readonly client: QueryClient,
    private readonly root: PGlite,
  ) {}

  async all<T extends Record<string, unknown>>(query: string, params: unknown[] = []): Promise<T[]> {
    const result = await this.client.query<T>(numbered(query), params);
    return result.rows;
  }

  async get<T extends Record<string, unknown>>(query: string, params: unknown[] = []): Promise<T | undefined> {
    return (await this.all<T>(query, params))[0];
  }

  async run(query: string, params: unknown[] = []): Promise<SqlRunResult> {
    this.lastRun = { query, params };
    const result = await this.client.query(numbered(query), params);
    return { changes: Number(result.affectedRows ?? 0) };
  }

  async transaction<T>(work: (tx: PartnerSql) => Promise<T>): Promise<T> {
    if (this.client !== this.root) throw new Error("Nested test transactions are unsupported.");
    return this.root.transaction((tx) => work(new PGlitePartnerSql(tx, this.root)));
  }
}

const ids = {
  leader: "usr_11111111111111111111111111111111",
  ageGroup: "age_11111111111111111111111111111111",
  otherAgeGroup: "age_22222222222222222222222222222222",
  group: "grp_11111111111111111111111111111111",
  unit: "unt_11111111111111111111111111111111",
  otherGroup: "grp_22222222222222222222222222222222",
  placement: "plc_11111111111111111111111111111111",
  scopedRole: "sra_11111111111111111111111111111111",
};

function weeklySlots() {
  const slots: Array<{ weekday: number; slot: string; status: "available" }> = [];
  for (let weekday = 1; weekday <= 7; weekday += 1) {
    for (let minutes = 6 * 60; minutes < 22 * 60; minutes += 30) {
      slots.push({
        weekday,
        slot: `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`,
        status: "available",
      });
    }
  }
  return slots;
}

describe.sequential("Postgres pilot workflow", () => {
  let database: PGlite;
  let sql: PGlitePartnerSql;

  beforeAll(async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-07-25T19:00:00Z"));
    database = new PGlite();
    await database.exec(`
      CREATE TABLE clusters (
        id INTEGER PRIMARY KEY,
        region TEXT NOT NULL,
        name TEXT NOT NULL,
        cross_streets TEXT NOT NULL DEFAULT '',
        notes TEXT NOT NULL DEFAULT '',
        sort INTEGER NOT NULL DEFAULT 0
      );
      CREATE TABLE locations (
        id INTEGER PRIMARY KEY,
        cluster_id INTEGER NOT NULL REFERENCES clusters(id),
        name TEXT NOT NULL,
        chain TEXT NOT NULL DEFAULT '',
        type TEXT NOT NULL DEFAULT 'grocery',
        address TEXT NOT NULL DEFAULT '',
        active BOOLEAN NOT NULL DEFAULT TRUE,
        traffic INTEGER NOT NULL DEFAULT 2
      );
      INSERT INTO clusters(id, region, name) VALUES (1, 'West', 'Pilot cluster');
      INSERT INTO locations(id, cluster_id, name, address, traffic)
      VALUES
        (1, 1, 'Pilot Place One', '100 Test Street', 2),
        (2, 1, 'Pilot Place Two', '200 Test Street', 2);
    `);
    const directory = path.join(process.cwd(), "migrations", "partner");
    const files = (await readdir(directory))
      .filter((file) => /^\d{3}_[a-z0-9_]+\.sql$/.test(file))
      .sort();
    for (const file of files) {
      await database.exec(await readFile(path.join(directory, file), "utf8"));
    }
    await database.exec(`
      INSERT INTO partner_profiles(id, display_name, created_at, updated_at)
      VALUES
        ('${ids.leader}', 'Pilot Group Leader', CURRENT_TIMESTAMP::TEXT, CURRENT_TIMESTAMP::TEXT),
        ('usr_22222222222222222222222222222222', 'Other Age Member', CURRENT_TIMESTAMP::TEXT, CURRENT_TIMESTAMP::TEXT);
      INSERT INTO partner_age_groups(id, name, sort_order, created_at, updated_at)
      VALUES
        ('${ids.ageGroup}', 'Male Young Adults', 1, CURRENT_TIMESTAMP::TEXT, CURRENT_TIMESTAMP::TEXT),
        ('${ids.otherAgeGroup}', 'Private Other Age Group', 2, CURRENT_TIMESTAMP::TEXT, CURRENT_TIMESTAMP::TEXT);
      INSERT INTO partner_groups(id, age_group_id, name, sort_order, created_at, updated_at)
      VALUES
        ('${ids.group}', '${ids.ageGroup}', 'Pilot Group', 1, CURRENT_TIMESTAMP::TEXT, CURRENT_TIMESTAMP::TEXT),
        ('${ids.otherGroup}', '${ids.otherAgeGroup}', 'Hidden Group', 1, CURRENT_TIMESTAMP::TEXT, CURRENT_TIMESTAMP::TEXT);
      INSERT INTO partner_units(id, age_group_id, group_id, name, sort_order, created_at, updated_at)
      VALUES ('${ids.unit}', '${ids.ageGroup}', '${ids.group}', 'Private Pilot Unit', 1, CURRENT_TIMESTAMP::TEXT, CURRENT_TIMESTAMP::TEXT);
      INSERT INTO partner_memberships
        (id, user_id, role, age_group_id, group_id, active, started_at, created_by)
      VALUES
        ('mem_11111111111111111111111111111111', '${ids.leader}', 'group_leader', '${ids.ageGroup}', '${ids.group}', 1, CURRENT_TIMESTAMP::TEXT, '${ids.leader}'),
        ('mem_22222222222222222222222222222222', 'usr_22222222222222222222222222222222', 'member', '${ids.otherAgeGroup}', '${ids.otherGroup}', 1, CURRENT_TIMESTAMP::TEXT, '${ids.leader}');
      INSERT INTO partner_roster_placements
        (id, user_id, age_group_id, group_id, started_at, created_by_user_id)
      VALUES
        ('${ids.placement}', '${ids.leader}', '${ids.ageGroup}', '${ids.group}', CURRENT_TIMESTAMP, '${ids.leader}'),
        ('plc_22222222222222222222222222222222', 'usr_22222222222222222222222222222222', '${ids.otherAgeGroup}', '${ids.otherGroup}', CURRENT_TIMESTAMP, '${ids.leader}');
      INSERT INTO partner_scoped_role_appointments
        (id, user_id, roster_placement_id, role, age_group_id, group_id, started_at, appointed_by_user_id)
      VALUES
        ('${ids.scopedRole}', '${ids.leader}', '${ids.placement}', 'group_leader', '${ids.ageGroup}', '${ids.group}', CURRENT_TIMESTAMP, '${ids.leader}');
      INSERT INTO partner_leader_appointments
        (id, membership_id, user_id, role, age_group_id, group_id, started_at)
      VALUES
        ('apt_11111111111111111111111111111111', 'mem_11111111111111111111111111111111', '${ids.leader}', 'group_leader', '${ids.ageGroup}', '${ids.group}', CURRENT_TIMESTAMP::TEXT);
      INSERT INTO partner_global_role_appointments
        (id, user_id, role, started_at, appointed_by_user_id, appointment_reason)
      VALUES
        ('gra_11111111111111111111111111111111', '${ids.leader}', 'app_admin', CURRENT_TIMESTAMP, '${ids.leader}', 'Initial pilot administrator');
    `);
    sql = new PGlitePartnerSql(database, database);
    setPartnerDbForTests(sql);
  }, 30_000);

  afterAll(async () => {
    setPartnerDbForTests(null);
    vi.useRealTimers();
    await database.close();
  });

  it("runs invitation through both confirmation stages with scoped privacy and optimistic location changes", async () => {
    const leaderSession = await createSession(sql, ids.leader);
    const leader = await actorFromSessionToken(leaderSession.token);
    expect(leader?.capabilities.publish.ageGroupIds).toContain(ids.ageGroup);
    if (!leader) throw new Error("Leader session was not created.");

    const reservedLeaderInvitation = await createInvitation(leader, {
      recipientLabel: "Prospective Unit Leader",
      recipientTitle: "brother",
      role: "unit_leader",
      ageGroupId: ids.ageGroup,
      groupId: ids.group,
      unitId: ids.unit,
      expiresInHours: 72,
    });
    await expect(createInvitation(leader, {
      recipientLabel: "Competing Unit Leader",
      recipientTitle: "brother",
      role: "unit_leader",
      ageGroupId: ids.ageGroup,
      groupId: ids.group,
      unitId: ids.unit,
      expiresInHours: 72,
    })).rejects.toMatchObject({ code: "leader_invite_exists" });
    await revokeInvitation(leader, reservedLeaderInvitation.invitation.id);

    const interruptedInvitation = await createInvitation(leader, {
      recipientLabel: "Interrupted Member",
      recipientTitle: "brother",
      role: "member",
      ageGroupId: ids.ageGroup,
      groupId: ids.group,
      unitId: ids.unit,
      expiresInHours: 72,
    });
    const interruptedClaim = await acceptInvitation(
      interruptedInvitation.token,
      { displayName: "Interrupted Member" },
    );
    await expect(previewInvitation(
      interruptedInvitation.token,
      interruptedClaim.enrollment.token,
    )).resolves.toMatchObject({
      invitation: { setupInProgress: true, recipientTitle: "brother" },
    });
    expect((await listInvitations(leader, ids.ageGroup)).invitations).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: interruptedInvitation.invitation.id,
          status: "setting_up",
        }),
      ]),
    );
    await revokeInvitation(leader, interruptedInvitation.invitation.id);
    expect((await listInvitations(leader, ids.ageGroup)).invitations).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: interruptedInvitation.invitation.id,
          status: "revoked",
        }),
      ]),
    );

    const invitation = await createInvitation(leader, {
      recipientLabel: "Pilot Member",
      recipientTitle: "brother",
      role: "member",
      ageGroupId: ids.ageGroup,
      groupId: ids.group,
      unitId: ids.unit,
      expiresInHours: 72,
    });
    const accepted = await acceptInvitation(invitation.token, {
      displayName: "Pilot Member",
      intendedRecipient: "unverified-input@example.org",
    });
    const acceptedMembership = await sql.get<{ user_id: string }>(
      "SELECT user_id FROM partner_memberships WHERE id = ?",
      [accepted.membership.id],
    );
    const memberId = String(acceptedMembership?.user_id);
    expect(await sql.get(
      "SELECT member_title FROM partner_profiles WHERE id = ?",
      [memberId],
    )).toMatchObject({ member_title: "brother" });
    expect(await sql.get(
      "SELECT user_id FROM partner_identities WHERE user_id = ?",
      [memberId],
    )).toBeUndefined();
    const pendingAccount = await sql.get<{ profile_active: number; membership_active: number }>(
      `SELECT profile.active AS profile_active, membership.active AS membership_active
         FROM partner_profiles profile
         JOIN partner_memberships membership ON membership.user_id = profile.id
        WHERE profile.id = ?`,
      [memberId],
    );
    expect(pendingAccount).toMatchObject({ profile_active: 0, membership_active: 0 });
    await sql.run(
      `INSERT INTO partner_webauthn_credentials
        (id, user_id, credential_id, public_key, public_key_algorithm)
       VALUES (?, ?, ?, ?, -7)`,
      [
        "wac_11111111111111111111111111111111",
        memberId,
        Buffer.from("pilot-credential"),
        Buffer.from("pilot-public-key"),
      ],
    );
    await sql.run(
      "UPDATE partner_groups SET archived_at = CURRENT_TIMESTAMP::TEXT WHERE id = ?",
      [ids.group],
    );
    await expect(
      withPassedTransactionContext(sql, (tx) => activateClaimedInvitation(tx, memberId, String(invitation.invitation.id))),
    ).rejects.toMatchObject({ code: "not_found" });
    await sql.run(
      "UPDATE partner_groups SET archived_at = NULL WHERE id = ?",
      [ids.group],
    );
    await withPassedTransactionContext(sql, (tx) => activateClaimedInvitation(tx, memberId, String(invitation.invitation.id)));
    await sql.run(
      `INSERT INTO partner_recovery_tokens
        (id, token_hash, target_user_id, issued_by_user_id,
         issued_under_scoped_appointment_id, reason, expires_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [
        "rcv_11111111111111111111111111111111",
        Buffer.alloc(32, 7),
        memberId,
        ids.leader,
        ids.scopedRole,
        "Integration authority revalidation",
        "2026-07-25T20:00:00.000Z",
      ],
    );
    await expect(
      withPassedTransactionContext(sql, (tx) =>
        requireRecoveryAuthority(tx, "rcv_11111111111111111111111111111111")),
    ).resolves.toMatchObject({ target_user_id: memberId });
    const acceptanceToken = "recovery-scoped-acceptance-token-222222";
    await sql.run(
      `INSERT INTO partner_recovery_tokens
        (id, token_hash, target_user_id, issued_by_user_id,
         issued_under_scoped_appointment_id, reason, expires_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [
        "rcv_22222222222222222222222222222222",
        Buffer.from(hashSecret(acceptanceToken), "hex"),
        memberId,
        ids.leader,
        ids.scopedRole,
        "Atomic recovery acceptance",
        "2026-07-25T20:00:00.000Z",
      ],
    );
    const acceptedRecovery = await acceptRecoveryLink(acceptanceToken);
    expect(acceptedRecovery.enrollment).toMatchObject({
      token: expect.any(String),
      expiresAt: expect.any(String),
    });
    expect(await sql.get<Row>(
      "SELECT consumed_at FROM partner_recovery_tokens WHERE id = ?",
      ["rcv_22222222222222222222222222222222"],
    )).toMatchObject({ consumed_at: expect.anything() });
    await sql.run(
      "UPDATE partner_scoped_role_appointments SET ended_at = ? WHERE id = ?",
      ["2026-07-25T19:15:00.000Z", ids.scopedRole],
    );
    await expect(
      withPassedTransactionContext(sql, (tx) =>
        requireRecoveryAuthority(tx, "rcv_11111111111111111111111111111111")),
    ).rejects.toMatchObject({ code: "recovery_unavailable" });
    await sql.run(
      "UPDATE partner_scoped_role_appointments SET ended_at = NULL WHERE id = ?",
      [ids.scopedRole],
    );
    const memberSession = await createSession(sql, memberId, "passkey", "wac_11111111111111111111111111111111");
    const member = await actorFromSessionToken(memberSession.token);
    if (!member) throw new Error("Member session was not created.");
    const confirmFor = async (
      actor: typeof member,
      userId: string,
      stage: "publication" | "day_of",
    ) => {
      const versions = await sql.get<{ assignment_version: number; confirmation_version: number }>(
        `SELECT assignment.version AS assignment_version,
                seat.confirmation_version
           FROM partner_assignments assignment
           JOIN partner_assignment_members seat ON seat.assignment_id = assignment.id
          WHERE assignment.id = ? AND seat.user_id = ? AND seat.active = 1`,
        [applied.appliedAssignmentId, userId],
      );
      return confirmAssignment(actor, applied.appliedAssignmentId, {
        stage,
        status: "confirmed",
        assignmentVersion: Number(versions?.assignment_version),
        confirmationVersion: Number(versions?.confirmation_version),
      });
    };

    const memberDirectory = await getMembers(member, { ageGroupId: ids.ageGroup });
    expect(memberDirectory.members).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: memberId, displayName: "Pilot M.", status: "active" }),
    ]));
    expect(memberDirectory.members.some((entry) => "role" in entry || "unit" in entry)).toBe(false);
    const attemptedUnitProbe = await getMembers(member, {
      ageGroupId: ids.ageGroup,
      unitId: ids.unit,
    });
    expect(attemptedUnitProbe.members).toEqual(memberDirectory.members);
    const memberOrganization = await getOrganization(member, ids.ageGroup);
    const memberAgeGroups = memberOrganization.ageGroups as Array<{
      groups: Array<{ leader?: unknown; units?: unknown }>;
    }>;
    expect(memberAgeGroups[0].groups[0]).not.toHaveProperty("leader");
    expect(memberAgeGroups[0].groups[0]).not.toHaveProperty("units");
    const leaderOrganization = await getOrganization(leader, ids.ageGroup);
    const leaderAgeGroups = leaderOrganization.ageGroups as Array<{
      groups: Array<{ units: unknown[] }>;
    }>;
    expect(leaderAgeGroups[0].groups[0].units).toEqual([
      expect.objectContaining({ id: ids.unit }),
    ]);
    const scopedLeader = { ...leader, isAppAdmin: false };
    await sql.run(
      `INSERT INTO partner_profiles(id, display_name, created_at, updated_at)
       VALUES (?, 'Outside Member', CURRENT_TIMESTAMP::TEXT, CURRENT_TIMESTAMP::TEXT)`,
      ["usr_77777777777777777777777777777777"],
    );
    await sql.run(
      `INSERT INTO partner_groups(id, age_group_id, name, sort_order, created_at, updated_at)
       VALUES (?, ?, 'Outside Group', 9, CURRENT_TIMESTAMP::TEXT, CURRENT_TIMESTAMP::TEXT)`,
      ["grp_77777777777777777777777777777777", ids.ageGroup],
    );
    await sql.run(
      `INSERT INTO partner_memberships
        (id, user_id, role, age_group_id, group_id, active, started_at, created_by)
       VALUES (?, ?, 'member', ?, ?, 1, CURRENT_TIMESTAMP::TEXT, ?)`,
      [
        "mem_77777777777777777777777777777777",
        "usr_77777777777777777777777777777777",
        ids.ageGroup,
        "grp_77777777777777777777777777777777",
        ids.leader,
      ],
    );
    const scopedDirectory = await getMembers(scopedLeader, {
      ageGroupId: ids.ageGroup,
    });
    const outsideMember = scopedDirectory.members.find(
      (entry) => entry.id === "usr_77777777777777777777777777777777",
    );
    expect(outsideMember).toMatchObject({
      id: "usr_77777777777777777777777777777777",
      displayName: "Outside",
    });
    expect(outsideMember).not.toHaveProperty("membershipId");
    expect(outsideMember).not.toHaveProperty("globalRoles");
    expect(outsideMember).not.toHaveProperty("scopedRoles");
    await expect(getMembers(scopedLeader, {
      ageGroupId: ids.ageGroup,
      fullIdentity: true,
    })).rejects.toMatchObject({ code: "not_found", status: 404 });
    const scopedIdentitySelection = await getMembers(scopedLeader, {
      ageGroupId: ids.ageGroup,
      groupId: ids.group,
      fullIdentity: true,
    });
    expect(scopedIdentitySelection.members).toEqual(expect.arrayContaining([
      expect.objectContaining({
        id: ids.leader,
        displayName: "Pilot Group Leader",
      }),
    ]));
    await expect(getMembers(scopedLeader, {
      ageGroupId: ids.otherAgeGroup,
      groupId: ids.otherGroup,
      fullIdentity: true,
    })).rejects.toMatchObject({ code: "not_found", status: 404 });

    for (const actor of [leader, member]) {
      await confirmWeeklyAvailability(actor, {
        weekStart: "2026-07-27",
        slots: weeklySlots(),
        saveAsTemplate: true,
      });
    }
    const week = await createPlanningWeek(leader, {
      ageGroupId: ids.ageGroup,
      weekStart: "2026-07-27",
    });
    const generated = await generateSuggestions(leader, {
      planningWeekId: week.planningWeek.id,
    });
    expect(generated.suggestions).toHaveLength(7);
    expect(generated.suggestions[0].memberIds).toEqual(expect.arrayContaining([ids.leader, memberId]));
    expect(generated.suggestions[0].endTime).not.toBe(generated.suggestions[0].startTime);
    const lots = await generateSuggestions(leader, {
      planningWeekId: week.planningWeek.id,
      mode: "casting_lots",
    });
    expect(lots).toMatchObject({ mode: "casting_lots" });
    expect(lots.suggestions).toHaveLength(7);
    expect(await sql.get<{ algorithm_id: string; objective_key: string }>(
      "SELECT algorithm_id, objective_key FROM partner_suggestion_runs WHERE id = ?",
      [lots.run.id],
    )).toMatchObject({
      algorithm_id: "availability-safe-casting-lots",
      objective_key: "casting-lots-v1",
    });

    const approved = await reviewSuggestion(leader, generated.suggestions[0].id, {
      action: "approve",
      expectedRunVersion: generated.run.version,
      expectedLockVersion: 1,
      expectedPlanningWeekRevision: generated.run.planningWeekRevision,
    });
    const applied = await reviewSuggestion(leader, generated.suggestions[0].id, {
      action: "apply",
      expectedRunVersion: generated.run.version,
      expectedLockVersion: approved.lockVersion,
      expectedPlanningWeekRevision: approved.planningWeekRevision,
    });
    expect(applied.appliedAssignmentId).toBeTruthy();

    await publishPlanningWeek(leader, week.planningWeek.id, {
      revision: applied.planningWeekRevision,
    });
    await confirmFor(leader, leader.user.id, "publication");
    await confirmFor(member, member.user.id, "publication");
    const staleConfirmation = await sql.get<{ assignment_version: number; confirmation_version: number }>(
      `SELECT assignment.version AS assignment_version, seat.confirmation_version
         FROM partner_assignments assignment
         JOIN partner_assignment_members seat ON seat.assignment_id = assignment.id
        WHERE assignment.id = ? AND seat.user_id = ?`,
      [applied.appliedAssignmentId, member.user.id],
    );

    const changed = await changeAssignmentLocation(member, applied.appliedAssignmentId, {
      version: 1,
      locationId: 2,
      reason: "Closer to both partners",
    });
    expect(changed.confirmationsReset).toBe(true);
    await expect(confirmAssignment(member, applied.appliedAssignmentId, {
      stage: "publication",
      status: "confirmed",
      assignmentVersion: Number(staleConfirmation?.assignment_version),
      confirmationVersion: Number(staleConfirmation?.confirmation_version),
    })).rejects.toMatchObject({ code: "stale_version" });
    const resetCalendar = await getCalendar(member, {
      ageGroupId: ids.ageGroup,
      from: "2026-07-27",
      to: "2026-07-30",
    });
    expect(resetCalendar.assignments[0].members.every(
      (seat) =>
        seat.publicationConfirmationStatus === "awaiting" &&
        seat.dayOfConfirmationStatus === "awaiting",
    )).toBe(true);
    await expect(changeAssignmentLocation(member, applied.appliedAssignmentId, {
      version: 1,
      locationId: 1,
      reason: "Stale attempt",
    })).rejects.toMatchObject({ code: "stale_version" });

    await confirmFor(leader, leader.user.id, "publication");
    await confirmFor(member, member.user.id, "publication");
    vi.setSystemTime(new Date("2026-07-27T18:00:00Z"));
    await confirmFor(leader, leader.user.id, "day_of");
    await confirmFor(member, member.user.id, "day_of");

    const calendar = await getCalendar(member, {
      ageGroupId: ids.ageGroup,
      from: "2026-07-27",
      to: "2026-07-30",
    });
    expect(calendar.assignments[0].location).toMatchObject({ id: 2 });
    expect(calendar.assignments[0].members.every((seat) => seat.dayOfConfirmationStatus === "confirmed")).toBe(true);
    expect(calendar.assignments[0].members.some((seat) => "unit" in seat)).toBe(false);
    await expect(getCalendar(member, {
      ageGroupId: ids.otherAgeGroup,
      from: "2026-07-27",
      to: "2026-07-30",
    })).rejects.toBeInstanceOf(PartnerError);

    const selfPlanned = await createSelfAssignment(member, {
      ageGroupId: ids.ageGroup,
      date: "2026-07-28",
      startTime: "20:00",
      endTime: "21:00",
      locationId: 1,
    });
    expect(selfPlanned.assignment).toMatchObject({
      origin: "member",
      status: "published",
      leaderReviewStatus: "pending",
    });
    const selfCalendar = await getCalendar(member, {
      ageGroupId: ids.ageGroup,
      from: "2026-07-28",
      to: "2026-07-28",
    });
    expect(selfCalendar.assignments).toEqual(expect.arrayContaining([
      expect.objectContaining({
        id: selfPlanned.assignment.id,
        leaderReviewStatus: "pending",
      }),
    ]));
    const feed = await createCalendarFeed(member);
    const feedToken = feed.path.split("/").at(-1);
    if (!feedToken) throw new Error("Calendar token was not returned.");
    expect(await calendarFeedForToken(feedToken)).toContain(
      `UID:${selfPlanned.assignment.id}@lv-preaching`,
    );
    const reviewed = await reviewSelfAssignment(
      leader,
      selfPlanned.assignment.id,
      { status: "confirmed", version: 1 },
    );
    expect(reviewed).toMatchObject({ status: "confirmed", version: 2 });
    expect(await calendarFeedForToken(feedToken)).toContain("SEQUENCE:2");
    await cancelAssignment(member, selfPlanned.assignment.id, { version: 2 });
    const cancelledFeed = await calendarFeedForToken(feedToken);
    expect(cancelledFeed).toContain("STATUS:CANCELLED");
    expect(cancelledFeed).toContain("SEQUENCE:3");
    expect(await calendarExportForActor(member)).not.toContain(
      `UID:${selfPlanned.assignment.id}@lv-preaching`,
    );
    await revokeCalendarFeed(member);
    await expect(calendarFeedForToken(feedToken)).rejects.toMatchObject({
      code: "not_found",
    });

    const globalRoleInput = {
      userId: memberId,
      role: "overseer",
      reason: "Pilot-wide schedule reviewer",
    } as const;
    // Appointing global authority used to demand a fresh passkey. Under simple
    // sign-in (2026-08-07) it is a plain role check: an administrator session
    // is the authority, with no second ceremony. Anthony's flagged, accepted
    // trade-off — a stolen admin session now reaches this.
    await expect(appointGlobalRole(member, globalRoleInput)).rejects.toMatchObject({
      code: "not_found",
      status: 404,
    });
    const steppedUpLeaderSession = await createSession(sql, leader.user.id, "password");
    const steppedUpLeader = await actorFromSessionToken(steppedUpLeaderSession.token);
    if (!steppedUpLeader) throw new Error("Administrator session was not created.");
    const overseerRole = await appointGlobalRole(steppedUpLeader, globalRoleInput);
    await expect(setMembershipActive(
      steppedUpLeader,
      accepted.membership.id,
      false,
      "Should be blocked while globally appointed",
    )).rejects.toMatchObject({ code: "protected_role" });
    const globalRoles = await listGlobalRoles(steppedUpLeader);
    expect(globalRoles.appointments).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: overseerRole.id, userId: memberId, role: "overseer" }),
    ]));
    expect(await actorFromSessionToken(memberSession.token)).toBeNull();
    const promotedSession = await createSession(sql, memberId, "passkey", "wac_11111111111111111111111111111111");
    const promotedMember = await actorFromSessionToken(promotedSession.token);
    expect(promotedMember?.capabilities.publish.all).toBe(true);
    await endGlobalRole(steppedUpLeader, overseerRole.id, { reason: "Integration test complete" });
    expect(await actorFromSessionToken(promotedSession.token)).toBeNull();
    const restoredSession = await createSession(sql, memberId, "passkey", "wac_11111111111111111111111111111111");
    const restoredMember = await actorFromSessionToken(restoredSession.token);
    expect(restoredMember?.capabilities.publish.all).toBe(false);
    await expect(endGlobalRole(steppedUpLeader, "gra_11111111111111111111111111111111", {
      reason: "Would leave no administrator",
    })).rejects.toMatchObject({ code: "last_admin" });

    const membershipBeforeToggle = await sql.get<Row>(
      `SELECT active, lifecycle_state, lifecycle_version, account_revision, auth_generation
         FROM partner_profiles WHERE id = ?`,
      [memberId],
    );
    const toggleSession = await createSession(sql, memberId, "passkey", "wac_11111111111111111111111111111111");
    const toggleSessionRow = await sql.get<Row>(
      "SELECT id FROM partner_sessions WHERE token_hash = ?",
      [hashSecret(toggleSession.token)],
    );
    expect(toggleSessionRow?.id).toBeTruthy();
    await setMembershipActive(
      steppedUpLeader,
      accepted.membership.id,
      false,
      "Exact-once membership deactivation",
    );
    const membershipAfterDeactivate = await sql.get<Row>(
      `SELECT active, lifecycle_state, lifecycle_version, account_revision, auth_generation
         FROM partner_profiles WHERE id = ?`,
      [memberId],
    );
    expect(membershipAfterDeactivate).toEqual({
      active: 0,
      lifecycle_state: "suspended",
      lifecycle_version: Number(membershipBeforeToggle?.lifecycle_version) + 1,
      account_revision: Number(membershipBeforeToggle?.account_revision) + 1,
      auth_generation: Number(membershipBeforeToggle?.auth_generation) + 1,
    });
    expect(await sql.get<Row>(
      "SELECT revoked_at FROM partner_sessions WHERE id = ?",
      [toggleSessionRow?.id],
    )).toMatchObject({ revoked_at: expect.anything() });

    await setMembershipActive(
      steppedUpLeader,
      accepted.membership.id,
      true,
      "Exact-once membership restoration",
      { ageGroupId: ids.ageGroup, groupId: ids.group },
    );
    const membershipAfterRestore = await sql.get<Row>(
      `SELECT active, lifecycle_state, lifecycle_version, account_revision, auth_generation
         FROM partner_profiles WHERE id = ?`,
      [memberId],
    );
    expect(membershipAfterRestore).toEqual({
      active: 1,
      lifecycle_state: "operational",
      lifecycle_version: Number(membershipAfterDeactivate?.lifecycle_version) + 1,
      account_revision: Number(membershipAfterDeactivate?.account_revision) + 1,
      auth_generation: Number(membershipAfterDeactivate?.auth_generation) + 1,
    });

    const originalEncryptedPhone = Buffer.alloc(32, 7);
    await sql.run(
      `INSERT INTO partner_phone_identities
        (id, user_id, phone_lookup_hash, encrypted_phone, encryption_iv,
         encryption_auth_tag, encryption_key_version, bound_via, bound_by_user_id)
       VALUES (?, ?, ?, ?, ?, ?, 1, 'self_service', ?)`,
      [
        "phi_11111111111111111111111111111111",
        memberId,
        Buffer.alloc(32, 6),
        originalEncryptedPhone,
        Buffer.alloc(12, 5),
        Buffer.alloc(16, 4),
        memberId,
      ],
    );
    await sql.run(
      `INSERT INTO partner_phone_verification_attempts
        (id, user_id, provider_verification_id, phone_lookup_hash, encrypted_phone,
         encryption_iv, encryption_auth_tag, encryption_key_version, expires_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 1, CURRENT_TIMESTAMP + INTERVAL '10 minutes')`,
      [
        "pva_11111111111111111111111111111111",
        memberId,
        "VE_TEST_PRIVATE_ATTEMPT",
        Buffer.alloc(32, 3),
        originalEncryptedPhone,
        Buffer.alloc(12, 2),
        Buffer.alloc(16, 1),
      ],
    );
    await deleteTextingPhone(restoredMember!);
    const deletedIdentity = await sql.get<Row>(
      "SELECT encrypted_phone, replaced_at FROM partner_phone_identities WHERE user_id = ?",
      [memberId],
    );
    const deletedAttempt = await sql.get<Row>(
      "SELECT status, encrypted_phone FROM partner_phone_verification_attempts WHERE user_id = ?",
      [memberId],
    );
    expect(deletedIdentity?.replaced_at).toBeTruthy();
    expect(Buffer.from(deletedIdentity?.encrypted_phone as Uint8Array).equals(originalEncryptedPhone)).toBe(false);
    expect(deletedAttempt?.status).toBe("cancelled");
    expect(Buffer.from(deletedAttempt?.encrypted_phone as Uint8Array).equals(originalEncryptedPhone)).toBe(false);

    await sql.run(
      `INSERT INTO partner_reminder_jobs
        (id, user_id, job_type, scheduled_for, idempotency_key, status)
       VALUES (?, ?, 'availability', CURRENT_TIMESTAMP, ?, 'sent')`,
      [
        "rem_11111111111111111111111111111111",
        memberId,
        "integration-reminder",
      ],
    );
    await sql.run(
      `INSERT INTO partner_reminder_deliveries
        (id, reminder_job_id, provider, provider_message_id, status, idempotency_key)
       VALUES (?, ?, 'twilio', ?, 'sent', ?)`,
      [
        "del_11111111111111111111111111111111",
        "rem_11111111111111111111111111111111",
        "SM_TEST_DELIVERY",
        "integration-delivery",
      ],
    );
    await recordTwilioWebhook({
      MessageSid: "SM_TEST_DELIVERY",
      MessageStatus: "delivered",
    });
    await recordTwilioWebhook({
      MessageSid: "SM_TEST_DELIVERY",
      MessageStatus: "sent",
    });
    await recordTwilioWebhook({
      MessageSid: "SM_TEST_DELIVERY",
      MessageStatus: "delivered",
    });
    await expect(recordTwilioWebhook({
      MessageSid: "SM_ATOMIC_ROLLBACK",
      MessageStatus: "delivered",
      From: "not-a-phone-number",
      Body: "STOP",
    })).rejects.toThrow();
    const rolledBackWebhook = await sql.get<Row>(
      "SELECT id FROM partner_twilio_webhook_events WHERE provider_message_id = ?",
      ["SM_ATOMIC_ROLLBACK"],
    );
    const delivery = await sql.get<Row>(
      "SELECT status FROM partner_reminder_deliveries WHERE id = ?",
      ["del_11111111111111111111111111111111"],
    );
    const webhookCount = await sql.get<Row>(
      "SELECT COUNT(*) AS count FROM partner_twilio_webhook_events WHERE provider_message_id = ?",
      ["SM_TEST_DELIVERY"],
    );
    expect(delivery?.status).toBe("delivered");
    expect(Number(webhookCount?.count)).toBe(2);
    expect(rolledBackWebhook).toBeUndefined();
  }, 30_000);

  it("hands off group leadership through a name-only private invitation", async () => {
    const leaderSession = await createSession(sql, ids.leader);
    const leader = await actorFromSessionToken(leaderSession.token);
    if (!leader) throw new Error("Leader session was not created.");

    const organization = await getOrganization(leader, ids.ageGroup);
    const currentLeader = (organization.ageGroups as Array<{
      groups: Array<{ leader: { appointmentId: string } | null }>;
    }>)[0].groups[0].leader;
    expect(currentLeader).toMatchObject({
      id: ids.leader,
      appointmentId: "apt_11111111111111111111111111111111",
  });

    await expect(createInvitation(leader, {
      recipientLabel: "Stale Replacement",
      recipientTitle: "brother",
      role: "group_leader",
      ageGroupId: ids.ageGroup,
      groupId: ids.group,
      replacementForAppointmentId: "apt_22222222222222222222222222222222",
      expiresInHours: 72,
    })).rejects.toMatchObject({ code: "leadership_conflict" });

    const invitation = await createInvitation(leader, {
      recipientLabel: "Replacement Group Leader",
      recipientTitle: "brother",
      role: "group_leader",
      ageGroupId: ids.ageGroup,
      groupId: ids.group,
      replacementForAppointmentId: currentLeader?.appointmentId,
      expiresInHours: 72,
    });
    const storedInvitation = await sql.get<Row>(
      "SELECT intended_recipient_hash, replacement_appointment_id FROM partner_invitations WHERE id = ?",
      [invitation.invitation.id],
    );
    expect(storedInvitation?.intended_recipient_hash).toBeNull();
    expect(storedInvitation?.replacement_appointment_id).toBe(currentLeader?.appointmentId);

    const accepted = await acceptInvitation(invitation.token, {
      displayName: "Replacement Group Leader",
    });
    const acceptedMembership = await sql.get<{ user_id: string }>(
      "SELECT user_id FROM partner_memberships WHERE id = ?",
      [accepted.membership.id],
    );
    const replacementUserId = String(acceptedMembership?.user_id);
    await sql.run(
      `INSERT INTO partner_webauthn_credentials
        (id, user_id, credential_id, public_key, public_key_algorithm)
       VALUES (?, ?, ?, ?, -7)`,
      [
        "wac_33333333333333333333333333333333",
        replacementUserId,
        Buffer.from("replacement-leader-credential"),
        Buffer.from("replacement-leader-public-key"),
      ],
    );
    await withPassedTransactionContext(sql, (tx) => activateClaimedInvitation(tx, replacementUserId, String(invitation.invitation.id)));

    const formerLeaderAppointment = await sql.get<Row>(
      "SELECT ended_at, replaced_by_id FROM partner_leader_appointments WHERE id = ?",
      [currentLeader?.appointmentId],
    );
    const activeLeader = await sql.get<Row>(
      `SELECT user_id, role FROM partner_leader_appointments
        WHERE group_id = ? AND role = 'group_leader' AND ended_at IS NULL`,
      [ids.group],
    );
    const formerMembership = await sql.get<Row>(
      "SELECT role, active FROM partner_memberships WHERE user_id = ? AND active = 1",
      [ids.leader],
    );
    const replacementMembership = await sql.get<Row>(
      "SELECT role, active FROM partner_memberships WHERE user_id = ? AND active = 1",
      [replacementUserId],
    );

    expect(formerLeaderAppointment?.ended_at).toBeTruthy();
    expect(formerLeaderAppointment?.replaced_by_id).toBeTruthy();
    expect(activeLeader).toMatchObject({ user_id: replacementUserId, role: "group_leader" });
    expect(formerMembership).toMatchObject({ role: "member", active: 1 });
    expect(replacementMembership).toMatchObject({ role: "group_leader", active: 1 });
  }, 30_000);

  it("locks distinct replacement principals and revokes each former leader exactly once", async () => {
    const replacementAgeGroupId = "age_66666666666666666666666666666666";
    const replacementGroupId = "grp_66666666666666666666666666666666";
    const replacementUnitId = "unt_66666666666666666666666666666666";
    const groupFormerId = "usr_66666666666666666666666666666666";
    const unitFormerId = "usr_55555555555555555555555555555555";
    const groupMembershipId = "mem_66666666666666666666666666666666";
    const unitMembershipId = "mem_55555555555555555555555555555555";
    const groupPlacementId = "plc_66666666666666666666666666666666";
    const unitPlacementId = "plc_55555555555555555555555555555555";
    const groupScopedRoleId = "sra_66666666666666666666666666666666";
    const unitScopedRoleId = "sra_55555555555555555555555555555555";
    const groupAppointmentId = "apt_66666666666666666666666666666666";
    const unitAppointmentId = "apt_55555555555555555555555555555555";
    await sql.run(
      `INSERT INTO partner_profiles(id, display_name, created_at, updated_at)
       VALUES (?, 'Distinct Group Former', CURRENT_TIMESTAMP::TEXT, CURRENT_TIMESTAMP::TEXT),
              (?, 'Distinct Unit Former', CURRENT_TIMESTAMP::TEXT, CURRENT_TIMESTAMP::TEXT)`,
      [groupFormerId, unitFormerId],
    );
    await sql.run(
      `INSERT INTO partner_age_groups(id, name, sort_order, created_at, updated_at)
       VALUES (?, 'Replacement Age Group', 44, CURRENT_TIMESTAMP::TEXT, CURRENT_TIMESTAMP::TEXT)`,
      [replacementAgeGroupId],
    );
    await sql.run(
      `INSERT INTO partner_groups(id, age_group_id, name, sort_order, created_at, updated_at)
       VALUES (?, ?, 'Replacement Group', 44, CURRENT_TIMESTAMP::TEXT, CURRENT_TIMESTAMP::TEXT)`,
      [replacementGroupId, replacementAgeGroupId],
    );
    await sql.run(
      `INSERT INTO partner_units(id, age_group_id, group_id, name, sort_order, created_at, updated_at)
       VALUES (?, ?, ?, 'Replacement Unit', 44, CURRENT_TIMESTAMP::TEXT, CURRENT_TIMESTAMP::TEXT)`,
      [replacementUnitId, replacementAgeGroupId, replacementGroupId],
    );
    await sql.run(
      `INSERT INTO partner_memberships
        (id, user_id, role, age_group_id, group_id, unit_id, active, started_at, created_by)
       VALUES
        (?, ?, 'group_leader', ?, ?, NULL, 1, CURRENT_TIMESTAMP::TEXT, ?),
        (?, ?, 'unit_leader', ?, ?, ?, 1, CURRENT_TIMESTAMP::TEXT, ?)`,
      [
        groupMembershipId, groupFormerId, replacementAgeGroupId, replacementGroupId, ids.leader,
        unitMembershipId, unitFormerId, replacementAgeGroupId, replacementGroupId, replacementUnitId, ids.leader,
      ],
    );
    await sql.run(
      `INSERT INTO partner_roster_placements
        (id, user_id, age_group_id, group_id, unit_id, started_at, created_by_user_id)
       VALUES
        (?, ?, ?, ?, NULL, CURRENT_TIMESTAMP, ?),
        (?, ?, ?, ?, ?, CURRENT_TIMESTAMP, ?)`,
      [
        groupPlacementId, groupFormerId, replacementAgeGroupId, replacementGroupId, ids.leader,
        unitPlacementId, unitFormerId, replacementAgeGroupId, replacementGroupId, replacementUnitId, ids.leader,
      ],
    );
    await sql.run(
      `INSERT INTO partner_scoped_role_appointments
        (id, user_id, roster_placement_id, role, age_group_id, group_id, unit_id,
         started_at, appointed_by_user_id, appointment_reason)
       VALUES
        (?, ?, ?, 'group_leader', ?, ?, NULL, CURRENT_TIMESTAMP, ?, 'Distinct group former'),
        (?, ?, ?, 'unit_leader', ?, ?, ?, CURRENT_TIMESTAMP, ?, 'Distinct unit former')`,
      [
        groupScopedRoleId, groupFormerId, groupPlacementId, replacementAgeGroupId, replacementGroupId, ids.leader,
        unitScopedRoleId, unitFormerId, unitPlacementId, replacementAgeGroupId, replacementGroupId, replacementUnitId, ids.leader,
      ],
    );
    await sql.run(
      `INSERT INTO partner_leader_appointments
        (id, membership_id, user_id, role, age_group_id, group_id, unit_id, started_at)
       VALUES
        (?, ?, ?, 'group_leader', ?, ?, NULL, CURRENT_TIMESTAMP::TEXT),
        (?, ?, ?, 'unit_leader', ?, ?, ?, CURRENT_TIMESTAMP::TEXT)`,
      [
        groupAppointmentId, groupMembershipId, groupFormerId, replacementAgeGroupId, replacementGroupId,
        unitAppointmentId, unitMembershipId, unitFormerId, replacementAgeGroupId, replacementGroupId, replacementUnitId,
      ],
    );
    const groupSession = await createSession(sql, groupFormerId, "password");
    const unitSession = await createSession(sql, unitFormerId, "password");
    const groupSessionRow = await sql.get<Row>(
      "SELECT id FROM partner_sessions WHERE token_hash = ?",
      [hashSecret(groupSession.token)],
    );
    const unitSessionRow = await sql.get<Row>(
      "SELECT id FROM partner_sessions WHERE token_hash = ?",
      [hashSecret(unitSession.token)],
    );
    const adminSession = await createSession(sql, ids.leader, "password");
    const admin = await actorFromSessionToken(adminSession.token);
    if (!admin) throw new Error("Administrator session was not created.");
    const invitation = await createInvitation(admin, {
      recipientLabel: "Distinct Replacement Target",
      recipientTitle: "brother",
      role: "member",
      ageGroupId: replacementAgeGroupId,
      groupId: replacementGroupId,
      unitId: replacementUnitId,
      grantGroupLeader: true,
      grantUnitLeader: true,
      groupReplacementForAppointmentId: groupAppointmentId,
      unitReplacementForAppointmentId: unitAppointmentId,
      expiresInHours: 72,
    });
    const accepted = await acceptInvitation(invitation.token, {
      displayName: "Distinct Replacement Target",
    });
    const target = await sql.get<Row>(
      "SELECT user_id FROM partner_memberships WHERE id = ?",
      [accepted.membership.id],
    );
    const targetUserId = String(target?.user_id);
    const before = await sql.all<Row>(
      `SELECT id, auth_generation, account_revision FROM partner_profiles
        WHERE id IN (?, ?, ?) ORDER BY id`,
      [groupFormerId, unitFormerId, targetUserId],
    );
    await withPassedTransactionContext(sql, (tx) =>
      activateClaimedInvitation(tx, targetUserId, String(invitation.invitation.id)),
    );
    const after = await sql.all<Row>(
      `SELECT id, auth_generation, account_revision, lifecycle_version FROM partner_profiles
        WHERE id IN (?, ?, ?) ORDER BY id`,
      [groupFormerId, unitFormerId, targetUserId],
    );
    const beforeById = new Map(before.map((row) => [String(row.id), row]));
    const afterById = new Map(after.map((row) => [String(row.id), row]));
    expect(Number(afterById.get(groupFormerId)?.auth_generation)).toBe(Number(beforeById.get(groupFormerId)?.auth_generation) + 1);
    expect(Number(afterById.get(unitFormerId)?.auth_generation)).toBe(Number(beforeById.get(unitFormerId)?.auth_generation) + 1);
    expect(Number(afterById.get(groupFormerId)?.account_revision)).toBe(Number(beforeById.get(groupFormerId)?.account_revision));
    expect(Number(afterById.get(unitFormerId)?.account_revision)).toBe(Number(beforeById.get(unitFormerId)?.account_revision));
    expect(Number(afterById.get(targetUserId)?.auth_generation)).toBe(Number(beforeById.get(targetUserId)?.auth_generation) + 1);
    expect(Number(afterById.get(targetUserId)?.account_revision)).toBe(Number(beforeById.get(targetUserId)?.account_revision) + 1);
    expect(Number(afterById.get(targetUserId)?.lifecycle_version)).toBe(2);
    expect(await sql.get<Row>("SELECT revoked_at, revocation_reason_code FROM partner_sessions WHERE id = ?", [groupSessionRow?.id]))
      .toMatchObject({ revocation_reason_code: "admin_revoked" });
    expect(await sql.get<Row>("SELECT revoked_at, revocation_reason_code FROM partner_sessions WHERE id = ?", [unitSessionRow?.id]))
      .toMatchObject({ revocation_reason_code: "admin_revoked" });
  }, 30_000);

  it("previews blockers, cascades empty children, and restores parents first", async () => {
    const session = await createSession(sql, ids.leader);
    const admin = await actorFromSessionToken(session.token);
    if (!admin) throw new Error("Admin session was not created.");
    const ageGroupId = "age_33333333333333333333333333333333";
    const groupId = "grp_33333333333333333333333333333333";
    const unitId = "unt_33333333333333333333333333333333";
    await sql.run(
      `INSERT INTO partner_age_groups(id, name, sort_order, created_at, updated_at)
       VALUES (?, 'Archive Test', 9, CURRENT_TIMESTAMP::TEXT, CURRENT_TIMESTAMP::TEXT)`,
      [ageGroupId],
    );
    await sql.run(
      `INSERT INTO partner_groups(id, age_group_id, name, sort_order, created_at, updated_at)
       VALUES (?, ?, 'Empty Group', 1, CURRENT_TIMESTAMP::TEXT, CURRENT_TIMESTAMP::TEXT)`,
      [groupId, ageGroupId],
    );
    await sql.run(
      `INSERT INTO partner_units(id, age_group_id, group_id, name, sort_order, created_at, updated_at)
       VALUES (?, ?, ?, 'Empty Unit', 1, CURRENT_TIMESTAMP::TEXT, CURRENT_TIMESTAMP::TEXT)`,
      [unitId, ageGroupId, groupId],
    );
    const inactiveUserId = "usr_33333333333333333333333333333333";
    const inactiveMembershipId = "mem_33333333333333333333333333333333";
    await sql.run(
      `INSERT INTO partner_profiles
        (id, display_name, member_title, login_name_normalized, active, created_at, updated_at)
       VALUES (?, 'Archived Placement Member', 'brother', 'archived placement member', 0,
               CURRENT_TIMESTAMP::TEXT, CURRENT_TIMESTAMP::TEXT)`,
      [inactiveUserId],
    );
    await sql.run(
      `INSERT INTO partner_memberships
        (id, user_id, role, age_group_id, group_id, unit_id, active, started_at, ended_at, created_by)
       VALUES (?, ?, 'member', ?, ?, ?, 0, CURRENT_TIMESTAMP::TEXT,
               CURRENT_TIMESTAMP::TEXT, ?)`,
      [inactiveMembershipId, inactiveUserId, ageGroupId, groupId, unitId, ids.leader],
    );

    expect(await previewOrganizationArchive(admin, { type: "group", id: groupId }))
      .toMatchObject({
        canArchive: true,
        emptyDescendants: [expect.objectContaining({ id: unitId, type: "unit" })],
      });
    const invitation = await createInvitation(admin, {
      recipientLabel: "Archive Blocker",
      recipientTitle: "sister",
      role: "member",
      ageGroupId,
      groupId,
      unitId,
    });
    expect(await previewOrganizationArchive(admin, { type: "group", id: groupId }))
      .toMatchObject({
        canArchive: false,
        blockers: [expect.objectContaining({ kind: "invitations", count: 1 })],
      });
    await acceptInvitation(invitation.token, { displayName: "Archive Blocker" });
    await sql.run(
      "UPDATE partner_invitations SET expires_at = '2020-01-01T00:00:00.000Z' WHERE id = ?",
      [invitation.invitation.id],
    );
    expect(await previewOrganizationArchive(admin, { type: "group", id: groupId }))
      .toMatchObject({
        canArchive: false,
        blockers: [expect.objectContaining({ kind: "invitations", count: 1 })],
      });
    await sql.run(
      "UPDATE partner_invitations SET recipient_title = NULL WHERE id = ?",
      [invitation.invitation.id],
    );
    const replacement = await resendInvitation(
      admin,
      invitation.invitation.id,
      { recipientTitle: "sister" },
    );
    expect(replacement.invitation).toMatchObject({ recipientTitle: "sister" });
    await revokeInvitation(admin, replacement.invitation.id);
    await setOrganizationArchived(admin, { type: "group", id: groupId }, true);
    expect(await sql.get<Row>(
      "SELECT archived_at FROM partner_units WHERE id = ?",
      [unitId],
    )).toMatchObject({ archived_at: expect.anything() });
    await expect(
      setOrganizationArchived(admin, { type: "unit", id: unitId }, false),
    ).rejects.toMatchObject({ code: "restore_blocked" });
    await expect(
      setMembershipActive(
        admin,
        inactiveMembershipId,
        true,
        "Restore archived placement test",
        { ageGroupId, groupId, unitId },
      ),
    ).rejects.toMatchObject({ code: "restore_blocked" });
    await setOrganizationArchived(admin, { type: "group", id: groupId }, false);
    await expect(
      setOrganizationArchived(admin, { type: "unit", id: unitId }, false),
    ).resolves.toMatchObject({ archived: false });
    await sql.run(
      "INSERT INTO partner_internal.legacy_inactive_compatibility(user_id) VALUES (?) ON CONFLICT (user_id) DO NOTHING",
      [inactiveUserId],
    );
    await expect(
      setMembershipActive(
        admin,
        inactiveMembershipId,
        true,
        "Restore active placement test",
        { ageGroupId, groupId, unitId },
      ),
    ).resolves.toMatchObject({ active: true });
    await expect(
      setMembershipActive(
        admin,
        inactiveMembershipId,
        true,
        "Duplicate restore test",
        { ageGroupId, groupId, unitId },
      ),
    ).rejects.toMatchObject({ code: "stale_membership" });
  });

  it("keeps two accounts with the same display name apart at sign-in", async () => {
    // Before simple sign-in this matched a PIN against a normalized display
    // name, which is why duplicate names were a real hazard. The identifier is
    // now the username, which is unique by index — but the two accounts must
    // still resolve separately, and a wrong password must still be refused.
    const session = await createSession(sql, ids.leader);
    const firstActor = await actorFromSessionToken(session.token);
    if (!firstActor) throw new Error("First account session was not created.");
    await sql.run(
      "UPDATE partner_profiles SET display_name = 'Same Name', login_name_normalized = 'same name' WHERE id = ?",
      [ids.leader],
    );
    const secondUserId = "usr_44444444444444444444444444444444";
    await sql.run(
      `INSERT INTO partner_profiles
        (id, display_name, login_name_normalized, created_at, updated_at)
       VALUES (?, 'Same Name', 'same name', CURRENT_TIMESTAMP::TEXT, CURRENT_TIMESTAMP::TEXT)`,
      [secondUserId],
    );
    await setUsername(firstActor, "same.name.first");
    const secondSession = await createSession(sql, secondUserId);
    const secondActor = await actorFromSessionToken(secondSession.token);
    if (!secondActor) throw new Error("Second account session was not created.");
    await setUsername(secondActor, "same.name.second");
    // The canonical setAccountPassword revalidates the caller's own current
    // session (session id and user id must match), unlike the retired
    // email-auth.ts copy this test used to call, so the second account needs
    // a real session of its own rather than a first-account actor with a
    // swapped user id.
    await setAccountPassword(
      secondActor,
      { password: "second account phrase", confirmPassword: "second account phrase" },
    );

    const secondLogin = await signInWithPassword({
      identifier: "  SAME.NAME.SECOND ",
      password: "second account phrase",
    });
    expect(await sql.get<Row>(
      "SELECT user_id FROM partner_sessions WHERE token_hash = ?",
      [hashSecret(secondLogin.session.token)],
    )).toMatchObject({ user_id: secondUserId });

    // The first account has no password yet, so the same passphrase must not
    // open it — a missing credential can never be a match.
    await expect(signInWithPassword({
      identifier: "same.name.first",
      password: "second account phrase",
    })).rejects.toMatchObject({ code: "invalid_credentials", status: 401 });
    await expect(signInWithPassword({
      identifier: "same.name.second",
      password: "the wrong passphrase",
    })).rejects.toMatchObject({ code: "invalid_credentials", status: 401 });
  }, 30_000);

  it("creates a bare account that buildActor still resolves", async () => {
    const first = await openSignup({
      email: "newcomer@example.test",
      username: "newcomer",
      password: "sabbath evening walk",
      confirmPassword: "sabbath evening walk",
    });
    expect(first.session.token).toEqual(expect.any(String));
    // The new account holds no membership, no role, and no worship row — and
    // still resolves to an actor, which is what buildActor had to learn. Its
    // available apps are empty until a coordinator grants one.
    const bare = await actorFromSessionToken(first.session.token);
    expect(bare).toMatchObject({
      isAppAdmin: false,
      modules: { worship: false, rooms: false },
      memberships: [],
    });

    // A taken username refuses plainly; a taken ADDRESS never refuses at all,
    // because refusing would answer "is this person a member?" to the internet.
    await expect(openSignup({
      email: "different@example.test",
      username: "NEWCOMER",
      password: "another long phrase",
      confirmPassword: "another long phrase",
    })).rejects.toMatchObject({ code: "username_taken", status: 409 });
    const collided = await openSignup({
      email: "newcomer@example.test",
      username: "different.name",
      password: "another long phrase",
      confirmPassword: "another long phrase",
    });
    expect(collided.session.token).toEqual(expect.any(String));
    expect(collided.verification).toBeNull();

    // The address is only a claim until its link is clicked, so the profile
    // itself carries no verified address yet and the username is what signs in.
    expect(await sql.get<Row>(
      "SELECT email_verified_at, username_normalized FROM partner_profiles WHERE id = ?",
      [first.userId],
    )).toMatchObject({ email_verified_at: null, username_normalized: "newcomer" });
    await expect(signInWithPassword({
      identifier: "newcomer@example.test",
      password: "sabbath evening walk",
    })).rejects.toMatchObject({ code: "invalid_credentials", status: 401 });
    await expect(signInWithPassword({
      identifier: "newcomer",
      password: "sabbath evening walk",
    })).resolves.toMatchObject({ session: { token: expect.any(String) } });
  }, 30_000);

  it("creates organizations atomically, preserves retry results, delivers admin invitations safely, and tracks support", async () => {
    const session = await createSession(sql, ids.leader);
    const admin = await actorFromSessionToken(session.token);
    if (!admin) throw new Error("Admin session was not created.");

    const created = await createOrganizationBulk(admin, {
      type: "group",
      ageGroupId: ids.ageGroup,
      groups: [
        { name: "Group 90", units: ["Unit A", "Unit B"] },
        { name: "Group 91", units: ["Unit A"] },
        { name: "Group 92", units: ["Unit A"] },
      ],
    });
    if (!("groups" in created)) throw new Error("Group creation returned a unit result.");
    expect(created.groups).toHaveLength(3);
    expect(created.groups[0].units).toHaveLength(2);

    const retryKey = "integration-retry-key-0001";
    const first = await beginIdempotentMutation(
      admin.user.id,
      "POST:/api/partner/organization/bulk",
      retryKey,
    );
    expect(first.kind).toBe("execute");
    if (first.kind !== "execute") throw new Error("Mutation reservation was not created.");
    await completeIdempotentMutation(first.id, { groups: created.groups });
    await expect(completeIdempotentMutation(first.id, {
      groups: created.groups,
    })).rejects.toThrow("reservation was unavailable");
    await expect(beginIdempotentMutation(
      admin.user.id,
      "POST:/api/partner/organization/bulk",
      retryKey,
    )).resolves.toMatchObject({
      kind: "completed",
      response: { groups: expect.any(Array) },
    });
    const retryRaceKey = "integration-retry-race-0001";
    const failedReservation = await beginIdempotentMutation(
      admin.user.id,
      "DELETE:/api/partner/organization/delete",
      retryRaceKey,
    );
    if (failedReservation.kind !== "execute") {
      throw new Error("Failed-mutation reservation was not created.");
    }
    await failIdempotentMutation(failedReservation.id, "temporary_failure");
    const retryRace = await Promise.allSettled([
      beginIdempotentMutation(
        admin.user.id,
        "DELETE:/api/partner/organization/delete",
        retryRaceKey,
      ),
      beginIdempotentMutation(
        admin.user.id,
        "DELETE:/api/partner/organization/delete",
        retryRaceKey,
      ),
    ]);
    expect(retryRace.filter((result) =>
      result.status === "fulfilled" && result.value.kind === "execute")).toHaveLength(1);
    expect(retryRace.filter((result) => result.status === "rejected")).toHaveLength(1);
    const expiredUnknownKey = "integration-expired-unknown-0001";
    const expiredUnknown = await beginIdempotentMutation(
      admin.user.id,
      "PATCH:/api/partner/members/example",
      expiredUnknownKey,
    );
    if (expiredUnknown.kind !== "execute") {
      throw new Error("Unknown-outcome reservation was not created.");
    }
    await sql.run(
      "UPDATE partner_mutation_requests SET expires_at = ? WHERE id = ?",
      ["2026-07-24T19:00:00.000Z", expiredUnknown.id],
    );
    await expect(beginIdempotentMutation(
      admin.user.id,
      "PATCH:/api/partner/members/example",
      expiredUnknownKey,
    )).rejects.toMatchObject({
      code: "mutation_status_unknown",
      status: 409,
    });

    const emptyUnit = created.groups[1].units[0];
    await expect(previewOrganizationDelete(admin, {
      type: "unit",
      id: emptyUnit.id,
    })).resolves.toMatchObject({
      canDelete: true,
      requiresTypedName: true,
      name: "Unit A",
    });
    const emptyUnitBeforeRetirement = await sql.get<Row>(
      "SELECT name, archived_at, deleted_at FROM partner_units WHERE id = ?",
      [emptyUnit.id],
    );
    await expect(deleteOrganization(admin, {
      type: "unit",
      id: emptyUnit.id,
      confirmName: "wrong",
    })).rejects.toMatchObject({ code: "permanent_deletion_retired", status: 410 });
    await expect(deleteOrganization(admin, {
      type: "unit",
      id: emptyUnit.id,
      confirmName: "Unit A",
    })).rejects.toMatchObject({ code: "permanent_deletion_retired", status: 410 });
    expect(await sql.get<Row>(
      "SELECT name, archived_at, deleted_at FROM partner_units WHERE id = ?",
      [emptyUnit.id],
    )).toEqual(emptyUnitBeforeRetirement);

    const leadershipGroup = created.groups[0];
    const leadershipUnit = leadershipGroup.units[0];
    const invitation = await createInvitation(admin, {
      recipientLabel: "Backup Administrator",
      recipientTitle: "sister",
      role: "member",
      ageGroupId: ids.ageGroup,
      groupId: leadershipGroup.id,
      unitId: leadershipUnit.id,
      grantAppAdmin: true,
      grantGroupLeader: true,
      grantUnitLeader: true,
      email: "fictional-admin@example.test",
    });
    expect(invitation.invitation).toMatchObject({
      grantAppAdmin: true,
      grantGroupLeader: true,
      grantUnitLeader: true,
      maskedEmail: "f•••@example.test",
      deliveryStatus: "unavailable",
    });
    const claim = await acceptInvitation(invitation.token, {
      displayName: "Backup Administrator",
    });
    const setup = await completeEnrollmentWithPassword(
      {
        username: "backup.admin",
        password: "backup admin passphrase",
        confirmPassword: "backup admin passphrase",
      },
      claim.enrollment.token,
    );
    if (!setup.session) throw new Error("Invitation enrollment did not create a session.");
    const invitedAdmin = await actorFromSessionToken(setup.session.token);
    expect(invitedAdmin).toMatchObject({
      isAppAdmin: true,
      user: { username: "backup.admin" },
    });
    expect(invitedAdmin?.memberships[0]).toMatchObject({
      ageGroupId: ids.ageGroup,
      groupId: leadershipGroup.id,
      unitId: leadershipUnit.id,
    });
    expect(invitedAdmin?.managedGroupIds).toContain(leadershipGroup.id);
    expect(invitedAdmin?.managedUnitIds).toContain(leadershipUnit.id);
    expect(await sql.all<Row>(
      `SELECT role FROM partner_scoped_role_appointments
        WHERE user_id = ? AND ended_at IS NULL ORDER BY role`,
      [invitedAdmin?.user.id],
    )).toEqual([
      expect.objectContaining({ role: "group_leader" }),
      expect.objectContaining({ role: "unit_leader" }),
    ]);

    const overlappingGroup = created.groups[2];
    const overlappingUnit = overlappingGroup.units[0];
    const overlappingInvitation = await createInvitation(admin, {
      recipientLabel: "Overlapping Leader",
      recipientTitle: "elder",
      role: "group_leader",
      ageGroupId: ids.ageGroup,
      groupId: overlappingGroup.id,
      unitId: overlappingUnit.id,
      grantUnitLeader: true,
    });
    const overlappingClaim = await acceptInvitation(overlappingInvitation.token, {
      displayName: "Overlapping Leader",
    });
    const overlappingSetup = await completeEnrollmentWithPassword(
      {
        username: "overlapping.leader",
        password: "overlapping leader phrase",
        confirmPassword: "overlapping leader phrase",
      },
      overlappingClaim.enrollment.token,
    );
    if (!overlappingSetup.session) throw new Error("Invitation enrollment did not create a session.");
    const overlappingActor = await actorFromSessionToken(overlappingSetup.session.token);
    expect(overlappingActor?.managedGroupIds).toContain(overlappingGroup.id);
    expect(overlappingActor?.managedUnitIds).toContain(overlappingUnit.id);
    const overlappingAppointments = await sql.all<Row>(
      `SELECT id, role FROM partner_leader_appointments
        WHERE user_id = ? AND ended_at IS NULL ORDER BY role`,
      [overlappingActor?.user.id],
    );
    expect(overlappingAppointments.map((row) => row.role)).toEqual([
      "group_leader",
      "unit_leader",
    ]);
    const occupiedReplacementInvitation = await createInvitation(admin, {
      recipientLabel: "Future Replacement",
      recipientTitle: "sister",
      role: "member",
      ageGroupId: ids.ageGroup,
      groupId: overlappingGroup.id,
      unitId: overlappingUnit.id,
      grantGroupLeader: true,
      grantUnitLeader: true,
      groupReplacementForAppointmentId: String(
        overlappingAppointments.find((row) => row.role === "group_leader")?.id,
      ),
      unitReplacementForAppointmentId: String(
        overlappingAppointments.find((row) => row.role === "unit_leader")?.id,
      ),
    });
    expect(await sql.get<Row>(
      `SELECT group_replacement_appointment_id, unit_replacement_appointment_id
         FROM partner_invitations WHERE id = ?`,
      [occupiedReplacementInvitation.invitation.id],
    )).toMatchObject({
      group_replacement_appointment_id: overlappingAppointments.find(
        (row) => row.role === "group_leader",
      )?.id,
      unit_replacement_appointment_id: overlappingAppointments.find(
        (row) => row.role === "unit_leader",
      )?.id,
    });
    await revokeInvitation(admin, occupiedReplacementInvitation.invitation.id);

    const managedLeaderRow = await sql.get<Row>(
      `SELECT user_id FROM partner_leader_appointments
        WHERE group_id = ? AND role = 'group_leader' AND ended_at IS NULL`,
      [ids.group],
    );
    const managedLeaderSession = await createSession(sql, String(managedLeaderRow?.user_id));
    const managedLeader = await actorFromSessionToken(managedLeaderSession.token);
    if (!managedLeader) throw new Error("Managed group leader session was not created.");
    const historicalUnitId = "unt_88888888888888888888888888888888";
    await sql.run(
      `INSERT INTO partner_units
        (id, age_group_id, group_id, name, sort_order, created_at, updated_at)
       VALUES (?, ?, ?, 'Historical Unit', 99, CURRENT_TIMESTAMP::TEXT, CURRENT_TIMESTAMP::TEXT)`,
      [historicalUnitId, ids.ageGroup, ids.group],
    );
    await sql.run(
      `INSERT INTO partner_audit_events
        (id, actor_user_id, age_group_id, action, resource_type, resource_id,
         before_json, after_json, created_at)
       VALUES (?, ?, ?, 'organization.update', 'unit', NULL, NULL, ?, CURRENT_TIMESTAMP::TEXT)`,
      [
        "aud_88888888888888888888888888888888",
        ids.leader,
        ids.ageGroup,
        JSON.stringify({ unitId: historicalUnitId, name: "Historical Unit" }),
      ],
    );
    await expect(previewOrganizationDelete(managedLeader, {
      type: "unit",
      id: historicalUnitId,
    })).resolves.toMatchObject({
      canDelete: false,
      impact: { audits: 1 },
    });
    const historicalAuditBeforeRetirement = await sql.get<Row>(
      "SELECT after_json FROM partner_audit_events WHERE id = ?",
      ["aud_88888888888888888888888888888888"],
    );
    await expect(deleteOrganization(admin, {
      type: "unit",
      id: historicalUnitId,
      confirmName: "Historical Unit",
    })).rejects.toMatchObject({ code: "permanent_deletion_retired", status: 410 });
    expect(await sql.get<Row>(
      "SELECT after_json FROM partner_audit_events WHERE id = ?",
      ["aud_88888888888888888888888888888888"],
    )).toEqual(historicalAuditBeforeRetirement);

    const disposableInvitation = await createInvitation(admin, {
      recipientLabel: "Disposable Member",
      recipientTitle: "brother",
      role: "member",
      ageGroupId: ids.ageGroup,
      groupId: ids.group,
      unitId: ids.unit,
      email: "disposable@example.test",
    });
    await expect(previewInvitation(disposableInvitation.token)).resolves.toMatchObject({
      invitation: {
        inviterName: "Same",
        inviterDisplayName: "Same",
      },
    });
    const disposableClaim = await acceptInvitation(disposableInvitation.token, {
      displayName: "Disposable Member",
    });
    await completeEnrollmentWithPassword(
      {
        username: "disposable.member",
        password: "disposable member phrase",
        confirmPassword: "disposable member phrase",
      },
      disposableClaim.enrollment.token,
    );
    const disposableMembership = await sql.get<{ user_id: string }>(
      "SELECT user_id FROM partner_memberships WHERE id = ?",
      [disposableClaim.membership.id],
    );
    const disposableUserId = String(disposableMembership?.user_id);
    await sql.run(
      `INSERT INTO partner_audit_events
        (id, actor_user_id, age_group_id, action, resource_type, resource_id,
         before_json, after_json, created_at)
       VALUES (?, ?, ?, 'member.update', 'membership', ?, ?, ?, CURRENT_TIMESTAMP::TEXT)`,
      [
        "aud_44444444444444444444444444444444",
        ids.leader,
        ids.ageGroup,
        disposableClaim.membership.id,
        JSON.stringify({ displayName: "Disposable Member" }),
        JSON.stringify({
          displayName: "Disposable Member",
          membershipId: disposableClaim.membership.id,
        }),
      ],
    );
    await expect(previewMemberDelete(managedLeader, {
      membershipId: disposableClaim.membership.id,
    })).resolves.toMatchObject({
      canDelete: false,
      impact: { audits: 1 },
    });
    // Keep representative credential and session rows so the retired service
    // can prove that it performs no read or mutation.
    const disposableCredentialId = "wac_99999999999999999999999999999999";
    await sql.run(
      `INSERT INTO partner_webauthn_credentials
        (id, user_id, credential_id, public_key, public_key_algorithm, sign_count,
         transports, discoverable, backup_eligible, backup_state,
         authenticator_attachment, created_at)
       VALUES (?, ?, ?, ?, -7, 0, ?::text[], TRUE, TRUE, FALSE, 'platform', ?)`,
      [
        disposableCredentialId,
        disposableUserId,
        Buffer.from("disposable-passkey-credential"),
        Buffer.from("disposable-passkey-public-key"),
        '{"internal"}',
        new Date().toISOString(),
      ],
    );
    await createSession(sql, disposableUserId, "password", disposableCredentialId);
    await expect(previewMemberDelete(admin, {
      membershipId: disposableClaim.membership.id,
    })).resolves.toMatchObject({
      canDelete: true,
      requiresTypedName: true,
      name: "Disposable Member",
    });
    const disposableAuditBeforeRetirement = await sql.get<Row>(
      "SELECT before_json, after_json FROM partner_audit_events WHERE id = ?",
      ["aud_44444444444444444444444444444444"],
    );
    const disposableInvitationBeforeRetirement = await sql.get<Row>(
      `SELECT recipient_label, recipient_title, intended_recipient_hash,
              contact_ciphertext, masked_email, delivery_status
         FROM partner_invitations WHERE id = ?`,
      [disposableInvitation.invitation.id],
    );
    const disposableCredentialBeforeRetirement = await sql.get<Row>(
      "SELECT id, credential_id, public_key FROM partner_webauthn_credentials WHERE user_id = ?",
      [disposableUserId],
    );
    const disposableSessionsBeforeRetirement = await sql.all<Row>(
      "SELECT id, revoked_at, credential_id FROM partner_sessions WHERE user_id = ?",
      [disposableUserId],
    );
    await expect(deleteMember(admin, {
      membershipId: disposableClaim.membership.id,
      confirmName: "Disposable Member",
    })).rejects.toMatchObject({ code: "permanent_deletion_retired", status: 410 });
    expect(await sql.get<Row>(
      "SELECT before_json, after_json FROM partner_audit_events WHERE id = ?",
      ["aud_44444444444444444444444444444444"],
    )).toEqual(disposableAuditBeforeRetirement);
    expect(await sql.get<Row>(
      `SELECT recipient_label, recipient_title, intended_recipient_hash,
              contact_ciphertext, masked_email, delivery_status
         FROM partner_invitations WHERE id = ?`,
      [disposableInvitation.invitation.id],
    )).toEqual(disposableInvitationBeforeRetirement);
    expect(await sql.get<Row>(
      "SELECT id, credential_id, public_key FROM partner_webauthn_credentials WHERE user_id = ?",
      [disposableUserId],
    )).toEqual(disposableCredentialBeforeRetirement);
    expect(await sql.all<Row>(
      "SELECT id, revoked_at, credential_id FROM partner_sessions WHERE user_id = ?",
      [disposableUserId],
    )).toEqual(disposableSessionsBeforeRetirement);

    expect(await sql.get<Row>(
      "SELECT contacts_purge_after FROM partner_invitations WHERE id = ?",
      [invitation.invitation.id],
    )).toMatchObject({ contacts_purge_after: expect.any(Date) });

    vi.stubEnv(
      "PARTNER_INVITATION_CONTACT_ENCRYPTION_KEY_V1",
      Buffer.alloc(32, 7).toString("base64"),
    );
    const expiringInvitation = await createInvitation(admin, {
      recipientLabel: "Retention Test",
      recipientTitle: "brother",
      role: "member",
      ageGroupId: ids.ageGroup,
      groupId: leadershipGroup.id,
      unitId: leadershipGroup.units[1].id,
      email: "retention@example.test",
    });
    await sql.run(
      "UPDATE partner_invitations SET contacts_purge_after = ? WHERE id = ?",
      ["2026-07-24T19:00:00.000Z", expiringInvitation.invitation.id],
    );
    await expect(purgeExpiredInvitationContacts()).resolves.toMatchObject({ purged: 1 });
    expect(await sql.get<Row>(
      "SELECT contact_ciphertext, masked_email, contacts_purge_after FROM partner_invitations WHERE id = ?",
      [expiringInvitation.invitation.id],
    )).toMatchObject({
      contact_ciphertext: null,
      masked_email: null,
      contacts_purge_after: null,
    });
    vi.stubEnv(
      "PARTNER_SUPPORT_CONTACT_ENCRYPTION_KEY_V1",
      Buffer.alloc(32, 8).toString("base64"),
    );
    await expect(setSupportNotificationEmail(admin, {
      email: "active-admin@example.test",
    })).resolves.toMatchObject({
      notificationEmailMasked: "a•••@example.test",
    });
    const support = await createSupportRequest(admin, {
      category: "suggestion",
      message: "Please add a clearer weekly summary.",
      replyContact: "fictional@example.test",
    }, "integration-request");
    await expect(createSupportRequest(admin, {
      category: "suggestion",
      message: "Please add a clearer weekly summary.",
      replyContact: "fictional@example.test",
    }, "integration-request")).resolves.toMatchObject({ id: support.id });
    expect(await listSupportRequests(admin)).toMatchObject({
      notificationEmailMasked: "a•••@example.test",
      requests: [expect.objectContaining({
        id: support.id,
        status: "new",
        maskedReplyContact: "f•••@example.test",
      })],
    });
    await expect(updateSupportRequest(admin, support.id, {
      status: "resolved",
    })).resolves.toMatchObject({ status: "resolved" });

    const worshipCoordinatorId = "usr_99999999999999999999999999999991";
    const worshipDepartmentId = "wdep_99999999999999999999999999999992";
    await database.exec(`
      INSERT INTO partner_profiles(id, display_name, active, created_at, updated_at)
      VALUES ('${worshipCoordinatorId}', 'Worship Support Coordinator', 1,
              CURRENT_TIMESTAMP::TEXT, CURRENT_TIMESTAMP::TEXT);
      INSERT INTO worship_departments(id, name, slug, created_by_user_id)
      VALUES ('${worshipDepartmentId}', 'Support Worship', 'support-worship', '${ids.leader}');
      INSERT INTO worship_department_memberships
        (id, department_id, user_id, membership_role, started_at, invited_by_user_id)
      VALUES ('wmem_99999999999999999999999999999993', '${worshipDepartmentId}',
              '${worshipCoordinatorId}', 'coordinator', CURRENT_TIMESTAMP, '${ids.leader}');
    `);
    const worshipCoordinator = {
      ...admin,
      user: {
        ...admin.user,
        id: worshipCoordinatorId,
        displayName: "Worship Support Coordinator",
      },
      isAppAdmin: false,
      modules: { ...admin.modules, worship: true },
    };
    const schedulingSupport = await createSupportRequest(worshipCoordinator, {
      category: "error",
      message: "The Worship schedule needs help.",
      moduleContext: "worship",
      worshipReportScope: "scheduling_ui",
    });
    const privateSupport = await createSupportRequest(worshipCoordinator, {
      category: "account_help",
      message: "This is an account privacy question.",
      moduleContext: "worship",
      worshipReportScope: "account_privacy_security",
    });
    const coordinatorInbox = await listSupportRequests(worshipCoordinator);
    expect(coordinatorInbox.requests.map((request) => request.id)).toContain(
      schedulingSupport.id,
    );
    expect(coordinatorInbox.requests.map((request) => request.id)).not.toContain(
      privateSupport.id,
    );
    await expect(
      updateSupportRequest(worshipCoordinator, schedulingSupport.id, {
        status: "in_progress",
      }),
    ).resolves.toMatchObject({ status: "in_progress" });
    await expect(
      updateSupportRequest(worshipCoordinator, privateSupport.id, {
        status: "in_progress",
      }),
    ).rejects.toMatchObject({ code: "not_found" });
    await expect(setSupportNotificationEmail(admin, {
      email: "",
    })).resolves.toMatchObject({ notificationEmailMasked: null });
    vi.unstubAllEnvs();
  }, 30_000);

  it("serializes concurrent report writes and completion on Postgres", async () => {
    const partnerId = "usr_88888888888888888888888888888888";
    const weekId = "wek_88888888888888888888888888888888";
    const assignmentId = "asn_88888888888888888888888888888888";
    await database.exec(`
      INSERT INTO partner_profiles(id, display_name, active, created_at, updated_at)
      VALUES ('${partnerId}', 'Race Partner', 1, CURRENT_TIMESTAMP::TEXT, CURRENT_TIMESTAMP::TEXT);
      INSERT INTO partner_memberships
        (id, user_id, role, age_group_id, group_id, active, started_at, created_by)
      VALUES
        ('mem_88888888888888888888888888888888', '${partnerId}', 'member',
         '${ids.ageGroup}', '${ids.group}', 1, CURRENT_TIMESTAMP::TEXT, '${ids.leader}');
      INSERT INTO partner_roster_placements
        (id, user_id, age_group_id, group_id, started_at, created_by_user_id)
      VALUES
        ('plc_88888888888888888888888888888888', '${partnerId}',
         '${ids.ageGroup}', '${ids.group}', CURRENT_TIMESTAMP, '${ids.leader}');
      INSERT INTO partner_planning_weeks
        (id, age_group_id, week_start, state, revision, published_revision,
         published_at, published_by_user_id, created_at, updated_at)
      VALUES
        ('${weekId}', '${ids.ageGroup}', '2026-08-03', 'published', 1, 1,
         CURRENT_TIMESTAMP::TEXT, '${ids.leader}', CURRENT_TIMESTAMP::TEXT, CURRENT_TIMESTAMP::TEXT);
      INSERT INTO partner_assignments
        (id, planning_week_id, age_group_id, date, start_time, end_time,
         location_id, status, version, created_by_user_id, published_at,
         created_at, updated_at)
      VALUES
        ('${assignmentId}', '${weekId}', '${ids.ageGroup}', '2026-08-03',
         '17:30', '18:30', 1, 'published', 1, '${ids.leader}',
         CURRENT_TIMESTAMP::TEXT, CURRENT_TIMESTAMP::TEXT, CURRENT_TIMESTAMP::TEXT);
      INSERT INTO partner_assignment_members
        (id, assignment_id, user_id, seat_number, group_id_snapshot,
         active, confirmation_status, confirmation_version, created_at)
      VALUES
        ('asm_88888888888888888888888888888881', '${assignmentId}', '${ids.leader}',
         1, '${ids.group}', 1, 'confirmed', 1, CURRENT_TIMESTAMP::TEXT),
        ('asm_88888888888888888888888888888882', '${assignmentId}', '${partnerId}',
         2, '${ids.group}', 1, 'confirmed', 1, CURRENT_TIMESTAMP::TEXT);
    `);
    const leaderSession = await createSession(sql, ids.leader);
    const partnerSession = await createSession(sql, partnerId);
    const leader = await actorFromSessionToken(leaderSession.token);
    const partner = await actorFromSessionToken(partnerSession.token);
    if (!leader || !partner) throw new Error("Concurrency actors were not created.");

    const opened = await openAssignmentReport(leader, assignmentId);
    const concurrentWrites = await Promise.all([
      createMinistryContact(leader, {
        reportId: opened.report.id,
        name: "Race Contact One",
      }),
      createMinistryContact(partner, {
        reportId: opened.report.id,
        name: "Race Contact Two",
      }),
    ]);
    expect(concurrentWrites).toHaveLength(2);
    const beforeRace = await getAssignmentReport(leader, assignmentId);
    expect(beforeRace.report).toMatchObject({
      status: "open",
      contactCount: 2,
      version: 3,
    });

    const race = await Promise.allSettled([
      createMinistryContact(partner, {
        reportId: opened.report.id,
        name: "Race Contact Three",
      }),
      completeAssignmentReport(leader, assignmentId, {
        version: 3,
        outcome: "contact_activity",
      }),
    ]);
    expect(race.some((result) => result.status === "fulfilled")).toBe(true);
    let final = await getAssignmentReport(leader, assignmentId);
    if (final.report?.status === "open") {
      expect(final.report).toMatchObject({ contactCount: 3, version: 4 });
      await completeAssignmentReport(leader, assignmentId, {
        version: 4,
        outcome: "contact_activity",
      });
      final = await getAssignmentReport(leader, assignmentId);
    }
    expect(final.report?.status).toBe("completed");
    expect(final.report?.contactCount).toBeGreaterThanOrEqual(2);
    expect(final.report?.version).toBe((final.report?.contactCount ?? 0) + 2);
    await expect(createMinistryContact(partner, {
      reportId: opened.report.id,
      name: "Post-completion contact",
    })).rejects.toMatchObject({ code: "report_completed" });
  }, 30_000);
});
