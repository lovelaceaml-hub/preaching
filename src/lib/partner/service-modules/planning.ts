import { createHash } from "node:crypto";
import { addDays, isValidDate } from "@/lib/dates";
import { newId, newOpaqueToken } from "../crypto";
import { getPartnerDb } from "../db";
import { PARTNER_SOLVER_VERSION, solvePartnerSchedule } from "../solver";
import { PartnerError, type PartnerActor } from "../types";
import {
  type Row,
  now,
  requiredId,
  audit,
  lockUsersAuthority,
  lockPlanningWeek,
  requireSchedule,
  mondayOf,
} from "./shared";

export async function createPlanningWeek(actor: PartnerActor, input: Row) {
  const ageGroupId = requiredId(input.ageGroupId, "age group");
  const weekStart = typeof input.weekStart === "string" ? input.weekStart : "";
  requireSchedule(actor, ageGroupId);
  if (!isValidDate(weekStart) || mondayOf(weekStart) !== weekStart) {
    throw new PartnerError("invalid_week", "Planning week must start on a Monday.");
  }
  const db = getPartnerDb();
  let row = await db.get<Row>(
    "SELECT * FROM partner_planning_weeks WHERE age_group_id = ? AND week_start = ?",
    [ageGroupId, weekStart]
  );
  if (!row) {
    const id = newId("wek");
    const createdAt = now();
    await db.run(
      `INSERT INTO partner_planning_weeks
        (id, age_group_id, week_start, state, revision, created_at, updated_at)
       VALUES (?, ?, ?, 'open', 1, ?, ?) ON CONFLICT(age_group_id, week_start) DO NOTHING`,
      [id, ageGroupId, weekStart, createdAt, createdAt]
    );
    row = await db.get<Row>(
      "SELECT * FROM partner_planning_weeks WHERE age_group_id = ? AND week_start = ?",
      [ageGroupId, weekStart]
    );
    if (row?.id === id) await audit(db, actor.user.id, ageGroupId, "planning_week.create", "planning_week", id);
  }
  if (!row) throw new PartnerError("create_failed", "Could not create the planning week.", 500);
  return { planningWeek: planningWeekDto(row) };
}

function durationMinutes(startTime: string, endTime: string): number {
  const [startHour, startMinute] = startTime.split(":").map(Number);
  const [endHour, endMinute] = endTime.split(":").map(Number);
  return (endHour * 60 + endMinute) - (startHour * 60 + startMinute);
}

export async function generateSuggestions(actor: PartnerActor, input: Row) {
  const planningWeekId = requiredId(input.planningWeekId, "planning week");
  const db = getPartnerDb();
  const week = await db.get<Row>(
    "SELECT * FROM partner_planning_weeks WHERE id = ?",
    [planningWeekId],
  );
  if (!week) throw new PartnerError("not_found", "Resource not found.", 404);
  const ageGroupId = String(week.age_group_id);
  requireSchedule(actor, ageGroupId);
  if (week.state === "closed") {
    throw new PartnerError("week_closed", "This planning week is closed.", 409);
  }

  const memberRows = db.dialect === "postgres"
    ? await db.all<Row>(
      `SELECT placement.id AS placement_id, placement.user_id, placement.age_group_id,
              placement.group_id, placement.unit_id, profile.display_name,
              (
                SELECT COUNT(*)
                FROM partner_assignment_members recent_member
                JOIN partner_assignments recent_assignment
                  ON recent_assignment.id = recent_member.assignment_id
                WHERE recent_member.user_id = placement.user_id
                  AND recent_member.active = 1
                  AND recent_assignment.status <> 'cancelled'
                  AND recent_assignment.date::DATE >= (?::DATE - INTERVAL '28 days')
                  AND recent_assignment.date::DATE < ?::DATE
              ) AS recent_assignment_count
         FROM partner_roster_placements placement
         JOIN partner_profiles profile ON profile.id = placement.user_id
        WHERE placement.age_group_id = ? AND placement.ended_at IS NULL AND profile.active = 1
        ORDER BY profile.display_name, profile.id`,
      [week.week_start, week.week_start, ageGroupId],
    )
    : await db.all<Row>(
      `SELECT membership.id AS placement_id, membership.user_id, membership.age_group_id,
              membership.group_id, membership.unit_id, profile.display_name
         FROM partner_memberships membership
         JOIN partner_profiles profile ON profile.id = membership.user_id
        WHERE membership.age_group_id = ? AND membership.active = 1 AND profile.active = 1
        ORDER BY profile.display_name, profile.id`,
      [ageGroupId],
    );
  const locations = await db.all<Row>(
    `SELECT location.id, cluster.region
       FROM locations location
       JOIN clusters cluster ON cluster.id = location.cluster_id
      WHERE location.active = TRUE
      ORDER BY location.id`,
  );
  const defaultLocationIds = locations.map((location) => String(location.id));
  if (defaultLocationIds.length === 0) {
    throw new PartnerError("locations_required", "Approve at least one location before generating suggestions.", 409);
  }
  const favorites = db.dialect === "postgres"
    ? await db.all<Row>(
      `SELECT user_id, location_id
         FROM partner_member_location_favorites
        WHERE removed_at IS NULL`,
    )
    : [];
  const favoriteRegions = db.dialect === "postgres"
    ? await db.all<Row>(
      `SELECT user_id, region
         FROM partner_member_region_favorites
        WHERE removed_at IS NULL`,
    )
    : [];
  const locationIdsByRegion = new Map<string, string[]>();
  for (const location of locations) {
    const ids = locationIdsByRegion.get(String(location.region)) ?? [];
    ids.push(String(location.id));
    locationIdsByRegion.set(String(location.region), ids);
  }
  const favoritesByUser = new Map<string, string[]>();
  for (const favorite of favorites) {
    const values = favoritesByUser.get(String(favorite.user_id)) ?? [];
    values.push(String(favorite.location_id));
    favoritesByUser.set(String(favorite.user_id), values);
  }
  for (const favorite of favoriteRegions) {
    const values = favoritesByUser.get(String(favorite.user_id)) ?? [];
    values.push(...(locationIdsByRegion.get(String(favorite.region)) ?? []));
    favoritesByUser.set(String(favorite.user_id), [...new Set(values)]);
  }
  const availabilityRows = await db.all<Row>(
    `SELECT user_id, date, slot, status
       FROM partner_availability
      WHERE age_group_id = ? AND date >= ? AND date <= ?`,
    [ageGroupId, String(week.week_start), addDays(String(week.week_start), 6)],
  );
  const availabilityRevisionRows = db.dialect === "postgres"
    ? await db.all<Row>(
      `SELECT user_id, version
         FROM partner_availability_week_revisions
        WHERE age_group_id = ? AND week_start = ?::DATE`,
      [ageGroupId, week.week_start],
    )
    : [];
  const capturedAvailabilityRevisions = new Map(
    availabilityRevisionRows.map((revision) => [
      String(revision.user_id),
      Number(revision.version),
    ]),
  );
  const lockedRows = await db.all<Row>(
    `SELECT assignment.id, assignment.date, assignment.start_time, assignment.end_time,
            assignment.location_id, member.user_id
       FROM partner_assignments assignment
       JOIN partner_assignment_members member
         ON member.assignment_id = assignment.id AND member.active = 1
      WHERE assignment.planning_week_id = ?
        AND assignment.status IN ('published', 'changed')
      ORDER BY assignment.id, member.seat_number`,
    [planningWeekId],
  );
  const lockedById = new Map<string, Row[]>();
  for (const row of lockedRows) {
    const values = lockedById.get(String(row.id)) ?? [];
    values.push(row);
    lockedById.set(String(row.id), values);
  }
  const castingLots = input.mode === "casting_lots";
  const lotSeed = castingLots ? newOpaqueToken() : "";
  const aliasByUserId = new Map(
    memberRows.map((member) => {
      const userId = String(member.user_id);
      return [
        userId,
        castingLots
          ? `lot_${createHash("sha256").update(`${lotSeed}:${userId}`).digest("hex")}`
          : userId,
      ];
    }),
  );
  const userIdByAlias = new Map(
    [...aliasByUserId.entries()].map(([userId, alias]) => [alias, userId]),
  );
  const alias = (userId: unknown) =>
    aliasByUserId.get(String(userId)) ?? String(userId);
  const restore = (userId: string) =>
    userIdByAlias.get(userId) ?? userId;
  const normalizedInput = {
    members: memberRows.map((member) => ({
      id: alias(member.user_id),
      displayName: String(member.display_name),
      ageGroupId: String(member.age_group_id),
      groupId: String(member.group_id),
      unitId: member.unit_id ? String(member.unit_id) : "",
      preferredLocationIds: favoritesByUser.get(String(member.user_id)) ?? [],
      recentAssignmentCount: Number(member.recent_assignment_count ?? 0),
    })),
    availability: availabilityRows.map((entry) => ({
      memberId: alias(entry.user_id),
      date: String(entry.date).slice(0, 10),
      startTime: String(entry.slot).slice(0, 5),
      status: String(entry.status) as "available" | "unavailable" | "unsure" | "unknown",
      // Favorites influence the solver's recommendation score; they never
      // remove an otherwise approved location from matching eligibility.
      locationIds: defaultLocationIds,
    })),
    lockedAssignments: [...lockedById.entries()].map(([id, rows]) => ({
      id,
      date: String(rows[0].date).slice(0, 10),
      startTime: String(rows[0].start_time).slice(0, 5),
      endTime: String(rows[0].end_time).slice(0, 5),
      locationId: String(rows[0].location_id),
      memberIds: rows.map((row) => alias(row.user_id)),
    })),
    includeCrossGroup: true,
    allowBridgeHandoffs: false,
    minimumContinuousMinutes: 60 as const,
    allowedAgeGroupIds: [ageGroupId] as [string],
    snapshotVersion: `${planningWeekId}:${week.revision}`,
  };
  const rawSolved = solvePartnerSchedule(normalizedInput);
  const solved = {
    ...rawSolved,
    assignments: rawSolved.assignments.map((assignment) => ({
      ...assignment,
      memberIds: assignment.memberIds.map(restore),
    })),
    bridgeBundles: rawSolved.bridgeBundles.map((bundle) => ({
      ...bundle,
      bridgeMemberId: restore(bundle.bridgeMemberId),
    })),
    unsureAlternatives: rawSolved.unsureAlternatives.map((alternative) => ({
      ...alternative,
      memberIds: alternative.memberIds.map(restore),
    })),
    gaps: rawSolved.gaps.map((gap) => ({
      ...gap,
      memberId: restore(gap.memberId),
    })),
  };
  const assignments = solved.assignments.filter(
    (assignment) =>
      assignment.source === "suggested" &&
      assignment.bridgeBundleId === null &&
      durationMinutes(assignment.startTime, assignment.endTime) >= 60,
  );

  if (db.dialect === "sqlite") {
    return {
      run: { id: solved.metadata.runId, version: 1, planningWeekRevision: Number(week.revision) },
      suggestions: assignments,
      gaps: solved.gaps,
      conflicts: solved.conflicts,
      mode: castingLots ? "casting_lots" : "recommended",
    };
  }

  const scopedAuthority = actor.capabilities.activeScopedRoles.find(
    (role) => role.ageGroupId === ageGroupId,
  );
  const globalAuthority = actor.capabilities.activeGlobalRoles.find((role) =>
    role.role === "overseer" || role.role === "assistant_overseer");
  if (!scopedAuthority && !globalAuthority) {
    throw new PartnerError("not_found", "Resource not found.", 404);
  }
  const inputSnapshot = JSON.stringify(normalizedInput);
  const runId = newId("run");
  const generatedAt = now();
  const persistedSuggestions: Array<Row> = [];
  await db.transaction(async (tx) => {
    await tx.run(
      `INSERT INTO partner_suggestion_runs
        (id, actor_user_id, scoped_appointment_id, global_appointment_id,
         planning_week_id, run_kind, age_group_id, include_other_groups,
         objective_key, objective, algorithm_id, algorithm_version, rules_version,
         run_version, expected_planning_week_revision, input_snapshot,
         input_snapshot_hash, status, created_at, started_at, completed_at, expires_at)
       VALUES (?, ?, ?, ?, ?, 'weekly', ?, TRUE, ?, ?::JSONB,
         ?, ?, 1, 1, ?, ?::JSONB, ?, 'completed',
         ?, ?, ?, ?)`,
      [
        runId,
        actor.user.id,
        scopedAuthority?.id ?? null,
        globalAuthority?.id ?? null,
        planningWeekId,
        ageGroupId,
        castingLots ? "casting-lots-v1" : "launch-v1",
        JSON.stringify({
          ...solved.metadata.objective,
          mode: castingLots ? "casting_lots" : "recommended",
        }),
        castingLots
          ? "availability-safe-casting-lots"
          : "deterministic-partner-solver",
        PARTNER_SOLVER_VERSION,
        Number(week.revision),
        inputSnapshot,
        createHash("sha256").update(inputSnapshot, "utf8").digest(),
        generatedAt,
        generatedAt,
        generatedAt,
        new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
      ],
    );
    for (const [index, assignment] of assignments.entries()) {
      const itemId = newId("sug");
      const evidence = {
        assignment,
        explanation: assignment.explanation,
      };
      await tx.run(
        `INSERT INTO partner_suggestion_items
          (id, suggestion_run_id, suggestion_kind, member_ids, rank, objective_score,
           score_components, explanation_codes, expected_run_version,
           expected_planning_week_revision, expected_assignment_versions)
         VALUES (?, ?, ?, ?, ?, ?, ?::JSONB, ?, 1, ?, '{}'::JSONB)`,
        [
          itemId,
          runId,
          assignment.kind === "triple" ? "trio" : "pair",
          assignment.memberIds,
          index + 1,
          assignment.memberIds.length * durationMinutes(assignment.startTime, assignment.endTime),
          JSON.stringify(evidence),
          assignment.explanation.warnings,
          Number(week.revision),
        ],
      );
      persistedSuggestions.push({
        ...assignment,
        id: itemId,
        rank: index + 1,
        status: "proposed",
      });
      const firstGroupId = memberRows.find(
        (member) => String(member.user_id) === assignment.memberIds[0],
      )?.group_id;
      for (const [seatIndex, userId] of assignment.memberIds.entries()) {
        const member = memberRows.find((candidate) => String(candidate.user_id) === userId);
        const revision = await tx.get<Row>(
          `SELECT version FROM partner_availability_week_revisions
            WHERE user_id = ? AND week_start = ?::DATE`,
          [userId, week.week_start],
        );
        const capturedRevision = capturedAvailabilityRevisions.get(userId);
        if (
          !member ||
          !revision ||
          capturedRevision === undefined ||
          Number(revision.version) !== capturedRevision
        ) {
          throw new PartnerError(
            "stale_availability",
            "Availability changed while suggestions were generated. Generate a fresh draft.",
            409,
          );
        }
        await tx.run(
          `INSERT INTO partner_suggestion_item_members
            (id, suggestion_item_id, seat_number, user_id, roster_placement_id,
             group_id_snapshot, unit_id_snapshot, tier, availability_revision_version)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            newId("sgm"),
            itemId,
            seatIndex + 1,
            userId,
            member.placement_id,
            member.group_id,
            member.unit_id,
            member.group_id === firstGroupId ? "same_group" : "other_group",
            capturedRevision,
          ],
        );
      }
    }
  });
  return {
    run: { id: runId, version: 1, planningWeekRevision: Number(week.revision) },
    suggestions: persistedSuggestions,
    gaps: solved.gaps,
    conflicts: solved.conflicts,
    mode: castingLots ? "casting_lots" : "recommended",
  };
}

export async function reviewSuggestion(
  actor: PartnerActor,
  suggestionIdValue: unknown,
  input: Row,
) {
  const suggestionId = requiredId(suggestionIdValue, "suggestion");
  const action = String(input.action ?? "");
  if (!["approve", "reject", "lock", "unlock", "apply"].includes(action)) {
    throw new PartnerError("invalid_action", "Choose approve, reject, lock, unlock, or apply.");
  }
  const expectedRunVersion = Number(input.expectedRunVersion);
  const expectedLockVersion = Number(input.expectedLockVersion);
  const expectedPlanningWeekRevision = Number(input.expectedPlanningWeekRevision);
  if (
    !Number.isInteger(expectedRunVersion) ||
    !Number.isInteger(expectedLockVersion) ||
    !Number.isInteger(expectedPlanningWeekRevision)
  ) {
    throw new PartnerError(
      "invalid_version",
      "Refresh the suggestions before making this change.",
      409,
    );
  }
  const reason = typeof input.reason === "string"
    ? input.reason.trim().slice(0, 500)
    : null;
  if (action === "reject" && (!reason || reason.length < 2)) {
    throw new PartnerError("reason_required", "Record a short reason for this decision.");
  }

  const db = getPartnerDb();
  if (db.dialect !== "postgres") {
    throw new PartnerError(
      "postgres_required",
      "Reviewed suggestions require the pilot Postgres database.",
      503,
    );
  }
  return db.transaction(async (tx) => {
    const preflight = await tx.get<Row>(
      `SELECT run.planning_week_id
         FROM partner_suggestion_items item
         JOIN partner_suggestion_runs run ON run.id = item.suggestion_run_id
        WHERE item.id = ?`,
      [suggestionId],
    );
    if (!preflight) throw new PartnerError("not_found", "Resource not found.", 404);
    await lockPlanningWeek(tx, String(preflight.planning_week_id));
    const item = await tx.get<Row>(
      `SELECT item.*, run.planning_week_id, run.age_group_id, run.run_version,
              week.revision AS planning_week_revision, week.week_start
         FROM partner_suggestion_items item
         JOIN partner_suggestion_runs run ON run.id = item.suggestion_run_id
         JOIN partner_planning_weeks week ON week.id = run.planning_week_id
        WHERE item.id = ? FOR UPDATE`,
      [suggestionId],
    );
    if (!item) throw new PartnerError("not_found", "Resource not found.", 404);
    if (String(item.planning_week_id) !== String(preflight.planning_week_id)) {
      throw new PartnerError("stale_suggestion", "This suggestion changed. Refresh before continuing.", 409);
    }
    const lockedWeek = await tx.get<Row>(
      "SELECT revision FROM partner_planning_weeks WHERE id = ? FOR UPDATE",
      [item.planning_week_id],
    );
    const ageGroupId = String(item.age_group_id);
    requireSchedule(actor, ageGroupId);
    if (
      Number(item.run_version) !== expectedRunVersion ||
      Number(item.lock_version) !== expectedLockVersion ||
      Number(item.planning_week_revision) !== expectedPlanningWeekRevision ||
      Number(lockedWeek?.revision) !== expectedPlanningWeekRevision
    ) {
      throw new PartnerError(
        "stale_suggestion",
        "This suggestion or planning week changed. Refresh before continuing.",
        409,
      );
    }
    const scopedAuthority = actor.capabilities.activeScopedRoles.find(
      (role) => role.ageGroupId === ageGroupId,
    );
    const globalAuthority = actor.capabilities.activeGlobalRoles.find((role) =>
      role.role === "overseer" || role.role === "assistant_overseer");
    if (!scopedAuthority && !globalAuthority) {
      throw new PartnerError("not_found", "Resource not found.", 404);
    }
    const resultingStatus = action === "approve"
      ? "approved"
      : action === "reject"
        ? "rejected"
        : action === "lock"
          ? "locked"
          : action === "unlock"
            ? "approved"
            : "applied";
    let appliedAssignmentId: string | null = null;
    if (action === "apply") {
      const memberRevisions = await tx.all<Row>(
        `SELECT item_member.user_id,
                item_member.availability_revision_version AS expected_version,
                week_revision.version AS current_version
           FROM partner_suggestion_item_members item_member
           LEFT JOIN partner_availability_week_revisions week_revision
             ON week_revision.user_id = item_member.user_id
            AND week_revision.week_start = ?::DATE
          WHERE item_member.suggestion_item_id = ?`,
        [item.week_start, suggestionId],
      );
      if (
        memberRevisions.length < 2 ||
        memberRevisions.some(
          (revision) =>
            revision.current_version === null ||
            Number(revision.current_version) !== Number(revision.expected_version),
        )
      ) {
        throw new PartnerError(
          "stale_availability",
          "A suggested member changed availability. Generate a fresh draft.",
          409,
        );
      }
      const scoreComponents = typeof item.score_components === "string"
        ? JSON.parse(item.score_components)
        : item.score_components as Row;
      const assignment = (scoreComponents as Row)?.assignment as Row | undefined;
      if (!assignment) {
        throw new PartnerError("invalid_suggestion", "Suggestion evidence is incomplete.", 409);
      }
      const memberIds = Array.isArray(assignment.memberIds)
        ? assignment.memberIds.map(String)
        : [];
      if (memberIds.length < 2 || memberIds.length > 3) {
        throw new PartnerError("invalid_suggestion", "Suggestion members are invalid.", 409);
      }
      await lockUsersAuthority(tx, memberIds);
      const startTime = String(assignment.startTime);
      const endTime = String(assignment.endTime);
      if (durationMinutes(startTime, endTime) < 60) {
        throw new PartnerError("invalid_suggestion", "Suggestions must share at least one continuous hour.", 409);
      }
      const locationId = Number(assignment.locationId);
      if (!Number.isInteger(locationId)) {
        throw new PartnerError("invalid_suggestion", "Suggestion location is invalid.", 409);
      }
      const overlapPlaceholders = memberIds.map(() => "?").join(",");
      const overlap = await tx.get<Row>(
        `SELECT assignment.id
           FROM partner_assignments assignment
           JOIN partner_assignment_members member
             ON member.assignment_id = assignment.id AND member.active = 1
          WHERE member.user_id IN (${overlapPlaceholders})
            AND assignment.date = ?
            AND assignment.status <> 'cancelled'
            AND assignment.start_time < ?
            AND assignment.end_time > ?
          LIMIT 1`,
        [...memberIds, assignment.date, endTime, startTime],
      );
      if (overlap) {
        throw new PartnerError(
          "assignment_conflict",
          "A suggested member already has an overlapping assignment.",
          409,
        );
      }
      appliedAssignmentId = newId("asn");
      const createdAt = now();
      await tx.run(
        `INSERT INTO partner_assignments
          (id, planning_week_id, age_group_id, date, start_time, end_time, location_id,
           status, exception_reason, version, created_by_user_id, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'draft', ?, 1, ?, ?, ?)`,
        [
          appliedAssignmentId,
          item.planning_week_id,
          ageGroupId,
          assignment.date,
          startTime,
          endTime,
          locationId,
          memberIds.length === 3
            ? "Three-person team prevents an available member from being unmatched."
            : null,
          actor.user.id,
          createdAt,
          createdAt,
        ],
      );
      for (const [index, userId] of memberIds.entries()) {
        const placement = await tx.get<Row>(
          `SELECT group_id, unit_id
             FROM partner_roster_placements
            WHERE user_id = ? AND ended_at IS NULL AND age_group_id = ?`,
          [userId, ageGroupId],
        );
        if (!placement) {
          throw new PartnerError("stale_suggestion", "A suggested member changed groups.", 409);
        }
        await tx.run(
          `INSERT INTO partner_assignment_members
            (id, assignment_id, user_id, seat_number, group_id_snapshot,
             unit_id_snapshot, active, created_at)
           VALUES (?, ?, ?, ?, ?, ?, 1, ?)`,
          [
            newId("set"),
            appliedAssignmentId,
            userId,
            index + 1,
            placement.group_id,
            placement.unit_id,
            createdAt,
          ],
        );
      }
    }

    await tx.run(
      `INSERT INTO partner_suggestion_item_actions
        (id, suggestion_item_id, actor_user_id, scoped_appointment_id,
         global_appointment_id, action, expected_run_version,
         expected_item_lock_version, expected_planning_week_revision,
         expected_assignment_versions, resulting_status, applied_assignment_id, reason)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, '{}'::JSONB, ?, ?, ?)`,
      [
        newId("sga"),
        suggestionId,
        actor.user.id,
        scopedAuthority?.id ?? null,
        globalAuthority?.id ?? null,
        action,
        expectedRunVersion,
        expectedLockVersion,
        expectedPlanningWeekRevision,
        resultingStatus,
        appliedAssignmentId,
        reason,
      ],
    );
    if (appliedAssignmentId) {
      const advancedWeek = await tx.run(
        `UPDATE partner_planning_weeks
            SET revision = revision + 1, updated_at = ?
          WHERE id = ? AND revision = ?`,
        [now(), item.planning_week_id, expectedPlanningWeekRevision],
      );
      if (advancedWeek.changes !== 1) {
        throw new PartnerError(
          "stale_suggestion",
          "This planning week changed. Refresh before applying the draft.",
          409,
        );
      }
    }
    return {
      id: suggestionId,
      status: resultingStatus,
      lockVersion: expectedLockVersion + 1,
      appliedAssignmentId,
      planningWeekRevision: expectedPlanningWeekRevision + (appliedAssignmentId ? 1 : 0),
    };
  });
}

function planningWeekDto(row: Row) {
  return {
    id: row.id,
    ageGroupId: row.age_group_id,
    weekStart: row.week_start,
    state: row.state,
    revision: row.revision,
    publishedRevision: row.published_revision ?? null,
    publishedAt: row.published_at ?? null,
  };
}
