import { newId } from "./crypto";
import type { PartnerSql } from "./db";

const PILOT_USER_ID = "usr_f0000000000000000000000000000001";
const PILOT_GROUP_ID = "grp_f0000000000000000000000000000001";
const PILOT_UNIT_ID = "unt_f0000000000000000000000000000001";

function fixtureId(
  prefix: "usr" | "mem" | "grp" | "unt" | "ldr",
  section: number,
  index: number,
): string {
  return `${prefix}_${section.toString(16).padStart(2, "0")}${index
    .toString(16)
    .padStart(30, "0")}`;
}

const GROUPS = [
  {
    id: PILOT_GROUP_ID,
    name: "Silver Harbor",
    units: [
      { id: PILOT_UNIT_ID, name: "Cedar North" },
      { id: fixtureId("unt", 0xb1, 2), name: "Lantern South" },
    ],
  },
  {
    id: fixtureId("grp", 0xb2, 1),
    name: "Copper Meadow",
    units: [
      { id: fixtureId("unt", 0xb2, 1), name: "Amber East" },
      { id: fixtureId("unt", 0xb2, 2), name: "Maple West" },
    ],
  },
  {
    id: fixtureId("grp", 0xb3, 1),
    name: "Quiet Summit",
    units: [
      { id: fixtureId("unt", 0xb3, 1), name: "River North" },
      { id: fixtureId("unt", 0xb3, 2), name: "Willow South" },
    ],
  },
] as const;

const MOCK_MEMBERS: ReadonlyArray<{
  group: number;
  leader?: boolean;
  name: string;
  unit: number;
  username: string;
}> = [
  { name: "Cedar Lantern", username: "pilot.cedar-lantern", group: 0, unit: 0, leader: true },
  { name: "Harbor Maple", username: "pilot.harbor-maple", group: 0, unit: 1 },
  { name: "Quiet Copper", username: "pilot.quiet-copper", group: 0, unit: 0 },
  { name: "Amber Trail", username: "pilot.amber-trail", group: 0, unit: 1 },
  { name: "Meadow Compass", username: "pilot.meadow-compass", group: 1, unit: 0, leader: true },
  { name: "Summit Willow", username: "pilot.summit-willow", group: 1, unit: 1 },
  { name: "Silver Orchard", username: "pilot.silver-orchard", group: 1, unit: 0 },
  { name: "River Canvas", username: "pilot.river-canvas", group: 1, unit: 1 },
  { name: "Juniper Stone", username: "pilot.juniper-stone", group: 2, unit: 0, leader: true },
  { name: "Golden Harbor", username: "pilot.golden-harbor", group: 2, unit: 1 },
  { name: "Slate Meadow", username: "pilot.slate-meadow", group: 2, unit: 0 },
  { name: "Echo Pine", username: "pilot.echo-pine", group: 2, unit: 1 },
];

type MockMember = {
  groupId: string;
  id: string;
  membershipId: string;
  name: string;
  unitId: string;
};

const pad = (value: number) => String(value).padStart(2, "0");

function addDays(value: string, count: number): string {
  const date = new Date(`${value}T12:00:00Z`);
  date.setUTCDate(date.getUTCDate() + count);
  return date.toISOString().slice(0, 10);
}

function losAngelesDate(instant = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Los_Angeles",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(instant);
}

function mondayFor(value: string): string {
  const date = new Date(`${value}T12:00:00Z`);
  const weekday = date.getUTCDay() || 7;
  date.setUTCDate(date.getUTCDate() - (weekday - 1));
  return date.toISOString().slice(0, 10);
}

export function privatePilotFixtureWeekStart(
  today = losAngelesDate(),
): string {
  return mondayFor(today);
}

async function availableUsername(
  tx: PartnerSql,
  preferred: string,
  userId: string,
): Promise<string> {
  for (const candidate of [preferred, `${preferred}.2`, `${preferred}.3`]) {
    const owner = await tx.get<{ id: string }>(
      "SELECT id FROM partner_profiles WHERE username_normalized = ?",
      [candidate],
    );
    if (!owner || owner.id === userId) return candidate;
  }
  throw new Error(`The fictional pilot username ${preferred} could not be reserved.`);
}

async function ensureGroups(
  tx: PartnerSql,
  ageGroupId: string,
  createdAt: string,
): Promise<void> {
  for (const [groupIndex, group] of GROUPS.entries()) {
    const existingGroup = await tx.get<{ id: string }>(
      "SELECT id FROM partner_groups WHERE id = ?",
      [group.id],
    );
    if (existingGroup) {
      await tx.run(
        `UPDATE partner_groups
            SET name = ?, sort_order = ?, archived_at = NULL, updated_at = ?
          WHERE id = ?`,
        [group.name, groupIndex + 1, createdAt, group.id],
      );
    } else {
      await tx.run(
        `INSERT INTO partner_groups
          (id, age_group_id, name, sort_order, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
        [group.id, ageGroupId, group.name, groupIndex + 1, createdAt, createdAt],
      );
    }
    for (const [unitIndex, unit] of group.units.entries()) {
      const existingUnit = await tx.get<{ id: string }>(
        "SELECT id FROM partner_units WHERE id = ?",
        [unit.id],
      );
      if (existingUnit) {
        await tx.run(
          `UPDATE partner_units
              SET name = ?, sort_order = ?, archived_at = NULL, updated_at = ?
            WHERE id = ?`,
          [unit.name, unitIndex + 1, createdAt, unit.id],
        );
      } else {
        await tx.run(
          `INSERT INTO partner_units
            (id, age_group_id, group_id, name, sort_order, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
          [
            unit.id,
            ageGroupId,
            group.id,
            unit.name,
            unitIndex + 1,
            createdAt,
            createdAt,
          ],
        );
      }
    }
  }
}

async function ensureMembers(
  tx: PartnerSql,
  ageGroupId: string,
  createdAt: string,
): Promise<MockMember[]> {
  const members: MockMember[] = [];
  for (const [index, fixture] of MOCK_MEMBERS.entries()) {
    const userId = fixtureId("usr", 0xc1, index + 1);
    const membershipId = fixtureId("mem", 0xc1, index + 1);
    const group = GROUPS[fixture.group];
    const unit = group.units[fixture.unit];
    const existing = await tx.get<{ display_name: string }>(
      "SELECT display_name FROM partner_profiles WHERE id = ?",
      [userId],
    );
    if (existing && existing.display_name !== fixture.name) {
      throw new Error("A private-pilot fixture identifier is already in use.");
    }
    if (!existing) {
      const username = await availableUsername(tx, fixture.username, userId);
      await tx.run(
        `INSERT INTO partner_profiles
          (id, display_name, member_title, login_name_normalized, username,
           username_normalized, username_set_at, language, active, created_at, updated_at)
         VALUES (?, ?, 'brother', ?, ?, ?, ?, 'en', 1, ?, ?)`,
        [
          userId,
          fixture.name,
          fixture.name.toLowerCase(),
          username,
          username,
          createdAt,
          createdAt,
          createdAt,
        ],
      );
    }
    const role = fixture.leader ? "group_leader" : "member";
    const membership = await tx.get<{ id: string }>(
      "SELECT id FROM partner_memberships WHERE id = ?",
      [membershipId],
    );
    if (!membership) {
      await tx.run(
        `INSERT INTO partner_memberships
          (id, user_id, role, age_group_id, group_id, unit_id, active, started_at, created_by)
         VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?)`,
        [
          membershipId,
          userId,
          role,
          ageGroupId,
          group.id,
          unit.id,
          createdAt,
          PILOT_USER_ID,
        ],
      );
    }
    if (fixture.leader) {
      const appointmentId = fixtureId("ldr", 0xc1, index + 1);
      const appointment = await tx.get<{ id: string }>(
        "SELECT id FROM partner_leader_appointments WHERE id = ?",
        [appointmentId],
      );
      if (!appointment) {
        await tx.run(
          `INSERT INTO partner_leader_appointments
            (id, membership_id, user_id, role, age_group_id, group_id, unit_id, started_at)
           VALUES (?, ?, ?, 'group_leader', ?, ?, NULL, ?)`,
          [
            appointmentId,
            membershipId,
            userId,
            ageGroupId,
            group.id,
            createdAt,
          ],
        );
      }
    }
    members.push({
      groupId: group.id,
      id: userId,
      membershipId,
      name: fixture.name,
      unitId: unit.id,
    });
  }
  return members;
}

async function ensurePlanningWeek(
  tx: PartnerSql,
  ageGroupId: string,
  weekStart: string,
  createdAt: string,
): Promise<string> {
  const existing = await tx.get<{ id: string }>(
    `SELECT id FROM partner_planning_weeks
      WHERE age_group_id = ? AND week_start = ?`,
    [ageGroupId, weekStart],
  );
  if (existing) return existing.id;
  const id = newId("pwk");
  await tx.run(
    `INSERT INTO partner_planning_weeks
      (id, age_group_id, week_start, state, revision, published_revision,
       published_at, published_by_user_id, created_at, updated_at)
     VALUES (?, ?, ?, 'published', 1, 1, ?, ?, ?, ?)`,
    [id, ageGroupId, weekStart, createdAt, PILOT_USER_ID, createdAt, createdAt],
  );
  return id;
}

async function seedAvailability(
  tx: PartnerSql,
  ageGroupId: string,
  weekStarts: string[],
  members: MockMember[],
  createdAt: string,
): Promise<void> {
  const everyone = [
    {
      id: PILOT_USER_ID,
      groupId: PILOT_GROUP_ID,
      unitId: PILOT_UNIT_ID,
      membershipId: "mem_f0000000000000000000000000000001",
      name: "Anthony",
    },
    ...members,
  ];
  const startHours = [6, 8, 10, 12, 14, 16, 18, 20];
  for (const weekStart of weekStarts) {
    for (const [memberIndex, member] of everyone.entries()) {
      for (let dayOffset = 0; dayOffset < 7; dayOffset += 1) {
        const date = addDays(weekStart, dayOffset);
        const startHour = startHours[(memberIndex + dayOffset) % startHours.length];
        for (let halfHour = 0; halfHour < 4; halfHour += 1) {
          const totalMinutes = startHour * 60 + halfHour * 30;
          const slot = `${pad(Math.floor(totalMinutes / 60))}:${pad(totalMinutes % 60)}`;
          const existing = await tx.get<{ id: string }>(
            `SELECT id FROM partner_availability
              WHERE user_id = ? AND date = ? AND slot = ?`,
            [member.id, date, slot],
          );
          if (!existing) {
            await tx.run(
              `INSERT INTO partner_availability
                (id, user_id, age_group_id, date, slot, status,
                 recorded_by_user_id, recorded_reason, updated_at)
               VALUES (?, ?, ?, ?, ?, 'available', ?, 'Fictional private-pilot sample', ?)`,
              [
                newId("avl"),
                member.id,
                ageGroupId,
                date,
                slot,
                PILOT_USER_ID,
                createdAt,
              ],
            );
          }
        }
      }
    }
  }
}

async function seedAssignments(
  tx: PartnerSql,
  ageGroupId: string,
  currentWeekStart: string,
  nextWeekStart: string,
  today: string,
  members: MockMember[],
  createdAt: string,
): Promise<void> {
  const currentWeekId = await ensurePlanningWeek(
    tx,
    ageGroupId,
    currentWeekStart,
    createdAt,
  );
  const nextWeekId = await ensurePlanningWeek(
    tx,
    ageGroupId,
    nextWeekStart,
    createdAt,
  );
  const people = [
    { id: PILOT_USER_ID, groupId: PILOT_GROUP_ID, unitId: PILOT_UNIT_ID },
    ...members,
  ];
  const samples = [
    { weekId: currentWeekId, date: today, start: "09:00", end: "11:00", people: [0, 1], location: 0 },
    { weekId: currentWeekId, date: today, start: "13:00", end: "15:00", people: [2, 3], location: 1 },
    { weekId: currentWeekId, date: today, start: "18:00", end: "20:00", people: [5, 6], location: 2 },
    { weekId: nextWeekId, date: addDays(nextWeekStart, 0), start: "07:00", end: "09:00", people: [0, 4], location: 3 },
    { weekId: nextWeekId, date: addDays(nextWeekStart, 1), start: "10:00", end: "12:00", people: [7, 8], location: 4 },
    { weekId: nextWeekId, date: addDays(nextWeekStart, 2), start: "14:00", end: "16:00", people: [9, 10], location: 5 },
    { weekId: nextWeekId, date: addDays(nextWeekStart, 3), start: "17:00", end: "19:00", people: [11, 12], location: 6 },
    { weekId: nextWeekId, date: addDays(nextWeekStart, 4), start: "19:00", end: "21:00", people: [1, 5], location: 7 },
    { weekId: nextWeekId, date: addDays(nextWeekStart, 5), start: "08:30", end: "10:30", people: [3, 9], location: 8 },
    { weekId: nextWeekId, date: addDays(nextWeekStart, 6), start: "16:30", end: "18:30", people: [6, 12], location: null },
  ] as const;
  const locations = await tx.all<{ id: number }>(
    "SELECT id FROM locations WHERE active = 1 ORDER BY traffic DESC, id LIMIT 9",
  );

  await tx.run(
    `UPDATE partner_assignments
        SET status = 'cancelled',
            leader_review_status = 'cancelled',
            cancelled_at = ?,
            updated_at = ?
      WHERE exception_reason = 'Fictional private-pilot sample'
        AND date >= ?
        AND status <> 'cancelled'`,
    [createdAt, createdAt, currentWeekStart],
  );

  for (const [assignmentIndex, sample] of samples.entries()) {
    const assignmentId = newId("asn");
    const isMemberPlan = assignmentIndex === 6 || assignmentIndex === 8;
    const firstPerson = people[sample.people[0]];
    await tx.run(
      `INSERT INTO partner_assignments
        (id, planning_week_id, age_group_id, date, start_time, end_time,
         location_id, status, origin, leader_review_status, version,
         exception_reason, created_by_user_id, published_at, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'published', ?, ?, 1, ?, ?, ?, ?, ?)`,
      [
        assignmentId,
        sample.weekId,
        ageGroupId,
        sample.date,
        sample.start,
        sample.end,
        sample.location === null ? null : locations[sample.location]?.id ?? null,
        isMemberPlan ? "member" : "leader",
        isMemberPlan ? "pending" : "confirmed",
        "Fictional private-pilot sample",
        isMemberPlan ? firstPerson.id : PILOT_USER_ID,
        createdAt,
        createdAt,
        createdAt,
      ],
    );
    for (const [seatIndex, personIndex] of sample.people.entries()) {
      const person = people[personIndex];
      await tx.run(
        `INSERT INTO partner_assignment_members
          (id, assignment_id, user_id, seat_number, group_id_snapshot,
           unit_id_snapshot, active, confirmation_status, confirmation_version,
           responded_at, recorded_by_user_id, recorded_method, created_at)
         VALUES (?, ?, ?, ?, ?, ?, 1, ?, 1, ?, ?, 'self', ?)`,
        [
          newId("asm"),
          assignmentId,
          person.id,
          seatIndex + 1,
          person.groupId,
          person.unitId,
          assignmentIndex === 1 && seatIndex === 1 ? "awaiting" : "confirmed",
          assignmentIndex === 1 && seatIndex === 1 ? null : createdAt,
          assignmentIndex === 1 && seatIndex === 1 ? null : person.id,
          createdAt,
        ],
      );
    }
  }
}

export async function seedPrivatePilotFixtures(
  tx: PartnerSql,
  ageGroupId: string,
  createdAt: string,
  today = losAngelesDate(),
): Promise<void> {
  const currentWeekStart = privatePilotFixtureWeekStart(today);
  const marker = `${ageGroupId}:${currentWeekStart}`;
  const seeded = await tx.get<{ id: string }>(
    `SELECT id FROM partner_audit_events
      WHERE action = 'private_pilot.mock_seed' AND resource_id = ?`,
    [marker],
  );
  if (seeded) return;

  await ensureGroups(tx, ageGroupId, createdAt);
  const members = await ensureMembers(tx, ageGroupId, createdAt);
  const nextWeekStart = addDays(currentWeekStart, 7);
  await seedAvailability(
    tx,
    ageGroupId,
    [currentWeekStart, nextWeekStart],
    members,
    createdAt,
  );
  await seedAssignments(
    tx,
    ageGroupId,
    currentWeekStart,
    nextWeekStart,
    today,
    members,
    createdAt,
  );
  await tx.run(
    `INSERT INTO partner_audit_events
      (id, actor_user_id, age_group_id, action, resource_type, resource_id,
       before_json, after_json, created_at)
     VALUES (?, ?, ?, 'private_pilot.mock_seed', 'pilot_fixture', ?, NULL, ?, ?)`,
    [
      newId("aud"),
      PILOT_USER_ID,
      ageGroupId,
      marker,
      JSON.stringify({
        fictional: true,
        groups: GROUPS.length,
        members: MOCK_MEMBERS.length,
        assignments: 10,
      }),
      createdAt,
    ],
  );
}
