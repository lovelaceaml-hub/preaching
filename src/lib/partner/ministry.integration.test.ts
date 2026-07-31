import Database from "better-sqlite3";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { PartnerActor } from "./types";

const testDirectory = mkdtempSync(join(tmpdir(), "preaching-companion-ministry-"));
const databasePath = join(testDirectory, "companion.sqlite");
process.env.SQLITE_PATH = databasePath;
process.env.ADMIN_PASSCODE = "companion-test-only";
process.env.PREACHING_COMPANION_ENABLED = "true";
process.env.PREACHING_COMPANION_PILOT_AGE_GROUP_ID =
  "age_11111111111111111111111111111111";

const legacy = new Database(databasePath);
legacy.exec(`
  PRAGMA foreign_keys = ON;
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
    active INTEGER NOT NULL DEFAULT 1,
    traffic INTEGER NOT NULL DEFAULT 2
  );
  INSERT INTO clusters(id, region, name) VALUES (1, 'West', 'Companion test');
  INSERT INTO locations(id, cluster_id, name, address)
  VALUES (1, 1, 'Boca Park', 'Fictional test address');
`);
legacy.close();

const { getPartnerDb } = await import("./db");
const {
  actorFromSessionToken,
  createSession,
  getAvailabilityTemplate,
  getCalendar,
} = await import("./service");
const {
  beginIdempotentMutation,
  completeIdempotentMutation,
} = await import("./idempotency");
const {
  addMinistryCollaborator,
  addMinistryEvent,
  adjustAssignmentReportPreachingCount,
  completeAssignmentReport,
  createMinistryContact,
  getAssignmentReport,
  getMinistryContact,
  getMinistryDashboard,
  listMinistryContacts,
  openAssignmentReport,
  removeMinistryCollaborator,
  updateMinistryContact,
} = await import("./ministry-service");
const {
  applyThroughReusableJoinLink,
  createReusableJoinLink,
  listReusableJoinApplications,
  reviewReusableJoinApplication,
  reusableJoinApplicationStatus,
} = await import("./join-link-service");
const {
  getMemberPreachingProfile,
  saveMemberPreachingProfile,
} = await import("./member-preaching-service");

const ids = {
  age: "age_11111111111111111111111111111111",
  otherAge: "age_22222222222222222222222222222222",
  group: "grp_11111111111111111111111111111111",
  otherGroup: "grp_22222222222222222222222222222222",
  crossAgeGroup: "grp_33333333333333333333333333333333",
  owner: "usr_11111111111111111111111111111111",
  partner: "usr_22222222222222222222222222222222",
  groupMember: "usr_33333333333333333333333333333333",
  unrelated: "usr_44444444444444444444444444444444",
  leader: "usr_55555555555555555555555555555555",
  admin: "usr_66666666666666666666666666666666",
  crossAge: "usr_77777777777777777777777777777777",
  week: "wek_11111111111111111111111111111111",
  assignment: "asn_11111111111111111111111111111111",
};

async function signedActor(userId: string): Promise<PartnerActor> {
  const session = await createSession(getPartnerDb(), userId);
  const actor = await actorFromSessionToken(session.token);
  if (!actor) throw new Error(`Test actor ${userId} was not created.`);
  return actor;
}

describe.sequential("Preaching Companion ministry privacy", () => {
  const actors = {} as Record<
    "owner" | "partner" | "groupMember" | "unrelated" | "leader" | "admin" | "crossAge",
    PartnerActor
  >;

  beforeAll(async () => {
    const db = getPartnerDb();
    const createdAt = "2026-07-20T12:00:00.000Z";
    for (const [userId, name] of [
      [ids.owner, "Owner Member"],
      [ids.partner, "Assigned Partner"],
      [ids.groupMember, "Same Group Member"],
      [ids.unrelated, "Other Group Member"],
      [ids.leader, "Other Group Leader"],
      [ids.admin, "Application Administrator"],
      [ids.crossAge, "Other Age Member"],
    ]) {
      await db.run(
        `INSERT INTO partner_profiles(id, display_name, active, created_at, updated_at)
         VALUES (?, ?, 1, ?, ?)`,
        [userId, name, createdAt, createdAt],
      );
    }
    await db.run(
      `INSERT INTO partner_age_groups(id, name, sort_order, created_at, updated_at)
       VALUES (?, 'Male Young Adults', 1, ?, ?), (?, 'Adult Brothers', 2, ?, ?)`,
      [ids.age, createdAt, createdAt, ids.otherAge, createdAt, createdAt],
    );
    await db.run(
      `INSERT INTO partner_groups(id, age_group_id, name, sort_order, created_at, updated_at)
       VALUES (?, ?, 'Group One', 1, ?, ?),
              (?, ?, 'Group Two', 2, ?, ?),
              (?, ?, 'Adult Group', 1, ?, ?)`,
      [
        ids.group,
        ids.age,
        createdAt,
        createdAt,
        ids.otherGroup,
        ids.age,
        createdAt,
        createdAt,
        ids.crossAgeGroup,
        ids.otherAge,
        createdAt,
        createdAt,
      ],
    );
    const memberships = [
      [ids.owner, "member", ids.age, ids.group],
      [ids.partner, "member", ids.age, ids.group],
      [ids.groupMember, "member", ids.age, ids.group],
      [ids.unrelated, "member", ids.age, ids.otherGroup],
      [ids.leader, "group_leader", ids.age, ids.otherGroup],
      [ids.admin, "app_admin", null, null],
      [ids.crossAge, "member", ids.otherAge, ids.crossAgeGroup],
    ] as const;
    for (const [index, [userId, role, ageGroupId, groupId]] of memberships.entries()) {
      await db.run(
        `INSERT INTO partner_memberships
          (id, user_id, role, age_group_id, group_id, active, started_at, created_by)
         VALUES (?, ?, ?, ?, ?, 1, ?, ?)`,
        [
          `mem_${String(index + 1).repeat(32).slice(0, 32)}`,
          userId,
          role,
          ageGroupId,
          groupId,
          createdAt,
          ids.owner,
        ],
      );
    }
    await db.run(
      `INSERT INTO partner_planning_weeks
        (id, age_group_id, week_start, state, revision, published_revision,
         published_at, published_by_user_id, created_at, updated_at)
       VALUES (?, ?, '2026-07-27', 'published', 1, 1, ?, ?, ?, ?)`,
      [ids.week, ids.age, createdAt, ids.owner, createdAt, createdAt],
    );
    await db.run(
      `INSERT INTO partner_assignments
        (id, planning_week_id, age_group_id, date, start_time, end_time,
         location_id, status, version, created_by_user_id, published_at,
         created_at, updated_at)
       VALUES (?, ?, ?, '2026-07-27', '17:30', '18:30', 1, 'published', 1, ?, ?, ?, ?)`,
      [ids.assignment, ids.week, ids.age, ids.owner, createdAt, createdAt, createdAt],
    );
    for (const [index, userId] of [ids.owner, ids.partner].entries()) {
      await db.run(
        `INSERT INTO partner_assignment_members
          (id, assignment_id, user_id, seat_number, group_id_snapshot,
           active, confirmation_status,
           confirmation_version, created_at)
         VALUES (?, ?, ?, ?, ?, 1, 'confirmed', 1, ?)`,
        [
          `asm_${String(index + 8).repeat(32).slice(0, 32)}`,
          ids.assignment,
          userId,
          index + 1,
          ids.group,
          createdAt,
        ],
      );
    }
    actors.owner = await signedActor(ids.owner);
    actors.partner = await signedActor(ids.partner);
    actors.groupMember = await signedActor(ids.groupMember);
    actors.unrelated = await signedActor(ids.unrelated);
    actors.leader = await signedActor(ids.leader);
    actors.admin = await signedActor(ids.admin);
    actors.crossAge = await signedActor(ids.crossAge);
  });

  afterAll(() => {
    rmSync(testDirectory, { recursive: true, force: true });
  });

  it("encrypts identity fields and denies automatic leader, admin, and cross-age access", async () => {
    const created = await createMinistryContact(actors.owner, {
      name: "Fictional Jordan",
      phone: "702-555-0123",
      notes: "Fictional private note",
      visibility: "collaborators",
    });
    const raw = await getPartnerDb().get<Record<string, unknown>>(
      `SELECT encrypted_payload FROM partner_ministry_contacts WHERE id = ?`,
      [created.contact.id],
    );
    const stored = Buffer.from(raw?.encrypted_payload as Uint8Array).toString("utf8");
    expect(stored).not.toContain("Fictional Jordan");
    expect(stored).not.toContain("702");
    expect(stored).not.toContain("private note");

    const reservation = await beginIdempotentMutation(
      ids.owner,
      "POST:/api/partner/contacts",
      "ministry-sensitive-retry-1",
    );
    expect(reservation.kind).toBe("execute");
    if (reservation.kind === "execute") {
      await completeIdempotentMutation(
        reservation.id,
        { contact: { name: "Fictional Jordan", phone: "7025550123" } },
        { encryptResponse: true },
      );
      const replayRow = await getPartnerDb().get<Record<string, unknown>>(
        "SELECT response_json FROM partner_mutation_requests WHERE id = ?",
        [reservation.id],
      );
      expect(String(replayRow?.response_json)).not.toContain("Fictional Jordan");
      expect(String(replayRow?.response_json)).not.toContain("7025550123");
      const replay = await beginIdempotentMutation(
        ids.owner,
        "POST:/api/partner/contacts",
        "ministry-sensitive-retry-1",
      );
      expect(replay).toMatchObject({
        kind: "completed",
        response: { contact: { name: "Fictional Jordan", phone: "7025550123" } },
      });
    }

    await expect(getMinistryContact(actors.partner, created.contact.id)).rejects.toMatchObject({
      code: "not_found",
    });
    await expect(getMinistryContact(actors.leader, created.contact.id)).rejects.toMatchObject({
      code: "not_found",
    });
    await expect(getMinistryContact(actors.admin, created.contact.id)).rejects.toMatchObject({
      code: "not_found",
    });
    await expect(getMinistryContact(actors.crossAge, created.contact.id)).rejects.toMatchObject({
      code: "pilot_unavailable",
    });
  });

  it("lets the owner share with a partner or the current group without opening other groups", async () => {
    const created = await createMinistryContact(actors.owner, {
      name: "Fictional Casey",
      visibility: "collaborators",
    });
    await addMinistryCollaborator(actors.owner, created.contact.id, {
      userId: ids.partner,
    });
    expect((await getMinistryContact(actors.partner, created.contact.id)).contact.accessReason)
      .toBe("collaborator");
    await expect(getMinistryContact(actors.groupMember, created.contact.id)).rejects.toMatchObject({
      code: "not_found",
    });

    const current = (await getMinistryContact(actors.owner, created.contact.id)).contact;
    await updateMinistryContact(actors.owner, current.id, {
      version: current.version,
      visibility: "group",
    });
    expect((await getMinistryContact(actors.groupMember, current.id)).contact.accessReason)
      .toBe("group");
    await expect(addMinistryEvent(actors.groupMember, current.id, {
      type: "call",
      notes: "Group sharing is read-only",
    })).rejects.toMatchObject({ code: "collaborator_required" });
    await expect(updateMinistryContact(actors.partner, current.id, {
      version: current.version,
      name: "Partner cannot rename",
    })).rejects.toMatchObject({ code: "owner_required" });
    await expect(getMinistryContact(actors.unrelated, current.id)).rejects.toMatchObject({
      code: "not_found",
    });
    await expect(getMinistryContact(actors.leader, current.id)).rejects.toMatchObject({
      code: "not_found",
    });

    const partnerLog = await addMinistryEvent(actors.partner, current.id, {
      type: "call",
      notes: "Named partner activity",
    });
    expect(partnerLog.eventId).toMatch(/^evt_/);
    await removeMinistryCollaborator(actors.partner, current.id, ids.partner);
    expect((await getMinistryContact(actors.partner, current.id)).contact.accessReason)
      .toBe("group");
    await expect(addMinistryEvent(actors.partner, current.id, {
      type: "call",
    })).rejects.toMatchObject({ code: "collaborator_required" });
  });

  it("defaults the activity feed to the owner's current group", async () => {
    const created = await createMinistryContact(actors.owner, {
      name: "Fictional Group Default",
    });
    expect(created.contact.visibility).toBe("group");
    expect((await getMinistryContact(actors.groupMember, created.contact.id)).contact.accessReason)
      .toBe("group");
    await expect(getMinistryContact(actors.unrelated, created.contact.id)).rejects.toMatchObject({
      code: "not_found",
    });
  });

  it("keeps a reusable group link reusable while requiring leader approval per person", async () => {
    const link = await createReusableJoinLink(actors.leader, {
      groupId: ids.otherGroup,
      unitId: null,
    });
    const token = link.path.split("/").at(-1);
    expect(token).toHaveLength(43);
    if (!token) throw new Error("Reusable join token was not returned.");

    const first = await applyThroughReusableJoinLink(token, {
      name: "Fictional New Member",
      title: "brother",
    });
    const second = await applyThroughReusableJoinLink(token, {
      name: "Fictional Second Member",
      title: "brother",
    });
    const firstReceipt = first.receiptPath.split("/").at(-1);
    const secondReceipt = second.receiptPath.split("/").at(-1);
    if (!firstReceipt || !secondReceipt) throw new Error("Join receipt was not returned.");

    expect((await listReusableJoinApplications(actors.leader)).applications).toHaveLength(2);
    expect((await listReusableJoinApplications(actors.owner)).applications).toHaveLength(0);

    const applications = (await listReusableJoinApplications(actors.leader)).applications;
    await reviewReusableJoinApplication(actors.leader, applications[0].id, {
      decision: "approved",
      reason: "Membership confirmed",
    });
    const approved = await reusableJoinApplicationStatus(firstReceipt);
    const stillPending = await reusableJoinApplicationStatus(secondReceipt);
    const statuses = [approved, stillPending];
    expect(statuses).toEqual(expect.arrayContaining([
      expect.objectContaining({ status: "approved" }),
      expect.objectContaining({ status: "pending" }),
    ]));
    expect(statuses.some((status) => status.status === "approved" && status.acceptPath?.startsWith("/partner/join/")))
      .toBe(true);
    expect(statuses.some((status) => status.status === "pending")).toBe(true);
    await expect(
      reviewReusableJoinApplication(actors.leader, applications[0].id, {
        decision: "declined",
        reason: "Already reviewed",
      }),
    ).rejects.toMatchObject({ code: "stale_review" });
  });

  it("encrypts each member's home and work preaching details with stale-write protection", async () => {
    const saved = await saveMemberPreachingProfile(actors.owner, {
      version: 0,
      preferredLocationId: 1,
      homeLocation: "Fictional home cross streets",
      workLocation: "Fictional work cross streets",
      workHours: "8:00 AM–4:00 PM",
      workSchedule: "Monday through Friday",
    });
    expect(saved.profile.version).toBe(1);
    const raw = await getPartnerDb().get<Record<string, unknown>>(
      "SELECT encrypted_payload FROM partner_member_preaching_profiles WHERE user_id = ?",
      [ids.owner],
    );
    const stored = Buffer.from(raw?.encrypted_payload as Uint8Array).toString("utf8");
    expect(stored).not.toContain("Fictional home");
    expect(stored).not.toContain("Monday through Friday");
    expect((await getMemberPreachingProfile(actors.owner)).profile).toMatchObject({
      preferredLocationId: 1,
      homeLocation: "Fictional home cross streets",
      workLocation: "Fictional work cross streets",
      version: 1,
    });
    expect((await getMemberPreachingProfile(actors.partner)).profile.version).toBe(0);
    await expect(saveMemberPreachingProfile(actors.owner, {
      ...saved.profile,
      version: 0,
    })).rejects.toMatchObject({ code: "stale_version" });
  });

  it("keeps non-pilot members on the existing Monday–Thursday schedule without Companion profiles", async () => {
    const template = await getAvailabilityTemplate(actors.crossAge, "2026-07-27");
    expect(template.requiresWeeklyConfirmation).toBe(false);
    expect(template.slots).toHaveLength(32);
    expect([...new Set(template.slots.map((slot) => slot.weekday))]).toEqual([1, 2, 3, 4]);
    expect(template.slots[0]?.slot).toBe("16:00");
    expect(template.slots.at(-1)?.slot).toBe("19:30");
    const updatedAt = "2026-07-20T12:00:00.000Z";
    for (const [index, date, slot] of [
      [1, "2026-07-27", "06:00"],
      [2, "2026-07-28", "16:00"],
      [3, "2026-07-31", "16:00"],
    ] as const) {
      await getPartnerDb().run(
        `INSERT INTO partner_availability
          (id, user_id, age_group_id, date, slot, status,
           recorded_by_user_id, updated_at)
         VALUES (?, ?, ?, ?, ?, 'available', ?, ?)`,
        [
          `avl_${String(index).repeat(32)}`,
          ids.crossAge,
          ids.otherAge,
          date,
          slot,
          ids.crossAge,
          updatedAt,
        ],
      );
    }
    const calendar = await getCalendar(actors.crossAge, {
      ageGroupId: ids.otherAge,
      from: "2026-07-27",
      to: "2026-08-02",
    });
    expect(calendar.availability).toEqual([
      expect.objectContaining({ date: "2026-07-28", slot: "16:00" }),
    ]);
    await expect(getMemberPreachingProfile(actors.crossAge)).rejects.toMatchObject({
      code: "not_found",
    });
  });

  it("makes assigned partners collaborators and shares one idempotent assignment report", async () => {
    const first = await openAssignmentReport(actors.owner, ids.assignment);
    const second = await openAssignmentReport(actors.partner, ids.assignment);
    expect(second.report.id).toBe(first.report.id);
    expect(first.report.memberIds).toEqual(expect.arrayContaining([ids.owner, ids.partner]));

    const created = await createMinistryContact(actors.owner, {
      reportId: first.report.id,
      name: "Fictional Morgan",
      meetingDetails: "Fictional meeting detail",
    });
    expect((await getMinistryContact(actors.partner, created.contact.id)).contact.accessReason)
      .toBe("collaborator");

    const refreshed = await getAssignmentReport(actors.partner, ids.assignment);
    expect(refreshed.report?.contactCount).toBe(1);
    const countedOnce = await adjustAssignmentReportPreachingCount(
      actors.owner,
      ids.assignment,
      { category: "male_adult", segment: "20s", delta: 1 },
    );
    expect(countedOnce.report.preachingCountTotal).toBe(1);
    const countedTwice = await adjustAssignmentReportPreachingCount(
      actors.partner,
      ids.assignment,
      { category: "male_adult", segment: "20s", delta: 1 },
    );
    expect(countedTwice.report.preachingCounts).toContainEqual({
      category: "male_adult",
      segment: "20s",
      count: 2,
    });
    const corrected = await adjustAssignmentReportPreachingCount(
      actors.partner,
      ids.assignment,
      { category: "male_adult", segment: "20s", delta: -1 },
    );
    expect(corrected.report.preachingCountTotal).toBe(1);
    await expect(adjustAssignmentReportPreachingCount(
      actors.owner,
      ids.assignment,
      { category: "student", segment: "20s", delta: 1 },
    )).rejects.toMatchObject({ code: "invalid_request" });
    await expect(adjustAssignmentReportPreachingCount(
      actors.owner,
      ids.assignment,
      { category: "female_adult", segment: "70s", delta: -1 },
    )).rejects.toMatchObject({ code: "count_already_zero" });
    const refreshedAfterCount = await getAssignmentReport(actors.partner, ids.assignment);
    const completed = await completeAssignmentReport(actors.partner, ids.assignment, {
      version: refreshedAfterCount.report?.version,
      outcome: "contact_activity",
    });
    expect(completed.report.status).toBe("completed");
    expect(completed.report.preachingCountTotal).toBe(1);
    expect(completed.report.contacts).toContainEqual({
      id: created.contact.id,
      name: "Fictional Morgan",
    });
    await expect(createMinistryContact(actors.owner, {
      reportId: first.report.id,
      name: "Too late",
    })).rejects.toMatchObject({ code: "report_completed" });
    await expect(addMinistryEvent(actors.partner, created.contact.id, {
      reportId: first.report.id,
      type: "call",
    })).rejects.toMatchObject({ code: "report_completed" });
    await expect(adjustAssignmentReportPreachingCount(
      actors.owner,
      ids.assignment,
      { category: "male_adult", segment: "20s", delta: 1 },
    )).rejects.toMatchObject({ code: "report_completed" });
    const countRows = await getPartnerDb().all<Record<string, unknown>>(
      "SELECT id FROM partner_preaching_count_events WHERE report_id = ?",
      [first.report.id],
    );
    expect(countRows).toHaveLength(3);
    await expect(getPartnerDb().run(
      "UPDATE partner_preaching_count_events SET delta = 1 WHERE id = ?",
      [countRows[2].id],
    )).rejects.toThrow(/append-only/);
    await expect(getPartnerDb().run(
      "DELETE FROM partner_preaching_count_events WHERE id = ?",
      [countRows[2].id],
    )).rejects.toThrow(/append-only/);
  });

  it("keeps append-only study progress, seven-day follow-up, DNC, and stale-write checks", async () => {
    const created = await createMinistryContact(actors.owner, {
      name: "Fictional Avery",
      responseRating: 3,
    });
    const study = await addMinistryEvent(actors.owner, created.contact.id, {
      type: "study",
      occurredAt: "2026-07-29T01:00:00.000Z",
      notes: "Fictional study note",
      responseRating: 4,
      completedSubjects: [
        { curriculum: "ea", subjectNumber: 1 },
        { curriculum: "som", subjectNumber: 2 },
      ],
    });
    expect(study.contact.status).toBe("studying");
    expect(study.contact.followUpDueAt).toBe("2026-08-05T01:00:00.000Z");
    expect(study.contact.completedSubjects).toEqual(expect.arrayContaining([
      { curriculum: "ea", subjectNumber: 1 },
      { curriculum: "som", subjectNumber: 2 },
    ]));

    await expect(updateMinistryContact(actors.owner, created.contact.id, {
      version: created.contact.version,
      notes: "This stale write must fail",
    })).rejects.toMatchObject({ code: "stale_version" });

    const dnc = await addMinistryEvent(actors.owner, created.contact.id, {
      type: "status_changed",
      status: "dnc",
      notes: "Requested no further contact",
    });
    expect(dnc.contact.status).toBe("dnc");
    expect(dnc.contact.followUpDueAt).toBeNull();

    const scheduled = await createMinistryContact(actors.owner, {
      name: "Fictional Scheduled DNC",
    });
    await addMinistryEvent(actors.owner, scheduled.contact.id, {
      type: "study_scheduled",
      scheduledFor: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
    });
    await addMinistryEvent(actors.owner, scheduled.contact.id, {
      type: "status_changed",
      status: "dnc",
    });
    const dashboard = await getMinistryDashboard(actors.owner);
    expect(
      dashboard.upcomingStudies.some((studyEvent) => studyEvent.contactId === scheduled.contact.id),
    ).toBe(false);

    const contacts = await listMinistryContacts(actors.owner, { view: "follow_up" });
    expect(contacts.contacts.some((contact) => contact.id === created.contact.id)).toBe(false);
    const eventRows = await getPartnerDb().all<Record<string, unknown>>(
      "SELECT id FROM partner_ministry_events WHERE contact_id = ?",
      [created.contact.id],
    );
    expect(eventRows).toHaveLength(3);
    await expect(getPartnerDb().run(
      "UPDATE partner_ministry_events SET occurred_at = ? WHERE id = ?",
      ["2026-08-01T00:00:00.000Z", study.eventId],
    )).rejects.toThrow(/append-only/);
    await expect(getPartnerDb().run(
      "DELETE FROM partner_ministry_event_subjects WHERE event_id = ?",
      [study.eventId],
    )).rejects.toThrow(/append-only/);
    await expect(getPartnerDb().run(
      "DELETE FROM partner_ministry_events WHERE id = ?",
      [study.eventId],
    )).rejects.toThrow(/append-only/);
  });

  it("opens the Companion to every age group when no pilot age group is configured", async () => {
    const pilotAgeGroupId = process.env.PREACHING_COMPANION_PILOT_AGE_GROUP_ID;
    delete process.env.PREACHING_COMPANION_PILOT_AGE_GROUP_ID;
    try {
      const template = await getAvailabilityTemplate(actors.crossAge, "2026-07-27");
      expect([...new Set(template.slots.map((slot) => slot.weekday))]).toEqual([
        1, 2, 3, 4, 5, 6, 7,
      ]);
      expect(template.slots[0]?.slot).toBe("06:00");
      expect(template.slots.at(-1)?.slot).toBe("21:30");
      await expect(getMemberPreachingProfile(actors.crossAge)).resolves.toMatchObject({
        profile: { version: 0 },
      });

      const created = await createMinistryContact(actors.crossAge, {
        name: "Fictional Other Age",
      });
      expect((await getMinistryContact(actors.crossAge, created.contact.id)).contact.accessReason)
        .toBe("owner");
      await expect(getMinistryContact(actors.owner, created.contact.id)).rejects.toMatchObject({
        code: "not_found",
      });
    } finally {
      if (pilotAgeGroupId === undefined) {
        delete process.env.PREACHING_COMPANION_PILOT_AGE_GROUP_ID;
      } else {
        process.env.PREACHING_COMPANION_PILOT_AGE_GROUP_ID = pilotAgeGroupId;
      }
    }
  });

  it("confines the Companion again once the pilot age group is restored", async () => {
    await expect(getMemberPreachingProfile(actors.crossAge)).rejects.toMatchObject({
      code: "not_found",
    });
    await expect(createMinistryContact(actors.crossAge, {
      name: "Fictional Blocked",
    })).rejects.toMatchObject({ code: "pilot_unavailable" });
  });

  it("keeps contacts confined when the pilot age group is malformed", async () => {
    const pilotAgeGroupId = process.env.PREACHING_COMPANION_PILOT_AGE_GROUP_ID;
    process.env.PREACHING_COMPANION_PILOT_AGE_GROUP_ID = "age_not-a-real-id";
    try {
      // A typo in the environment must never open the module. Both the pilot
      // member and an outside member are refused, matching companion-access.
      await expect(createMinistryContact(actors.crossAge, {
        name: "Fictional Typo Outside",
      })).rejects.toMatchObject({ code: "pilot_unavailable" });
      await expect(createMinistryContact(actors.owner, {
        name: "Fictional Typo Inside",
      })).rejects.toMatchObject({ code: "pilot_unavailable" });
    } finally {
      if (pilotAgeGroupId === undefined) {
        delete process.env.PREACHING_COMPANION_PILOT_AGE_GROUP_ID;
      } else {
        process.env.PREACHING_COMPANION_PILOT_AGE_GROUP_ID = pilotAgeGroupId;
      }
    }
  });
});
