import { newId } from "@/lib/partner/crypto";
import { getPartnerDb, type PartnerSql } from "@/lib/partner/db";
import type { PartnerActor } from "@/lib/partner/types";
import { requireDepartmentCoordinator } from "../authorization";
import { getWorshipCapabilities } from "../db";
import { WorshipDataError } from "../types";
import worshipSongCatalog from "../song-catalog.json";
import {
  type Row,
  text,
  optionalText,
  id,
  integer,
  dateOnly,
  iso,
  audit,
  requireAdmin,
} from "./shared";

const SONG_MODES = new Set(["manual", "rules", "ai"]);

interface SongItemInput {
  songKey: string;
  songTitle: string;
  selectionSource: "manual" | "rules" | "ai";
}

export function rankWorshipSongSuggestions(
  usage: readonly {
    songKey: string;
    useCount: number;
    lastUsed: string | null;
  }[],
  count: number,
) {
  const usageByKey = new Map(
    usage.map((row) => [
      row.songKey,
      { count: row.useCount, lastUsed: row.lastUsed },
    ]),
  );
  return worshipSongCatalog
    .map((song) => ({
      song,
      usage: usageByKey.get(song.id) ?? {
        count: 0,
        lastUsed: null,
      },
    }))
    .sort(
      (left, right) =>
        left.usage.count - right.usage.count ||
        String(left.usage.lastUsed ?? "").localeCompare(
          String(right.usage.lastUsed ?? ""),
        ) ||
        left.song.number.localeCompare(right.song.number),
    )
    .slice(0, count)
    .map(({ song, usage: songUsage }) => ({
      songKey: song.id,
      songTitle: `${song.number} · ${song.title}`,
      category: song.category,
      reason:
        songUsage.count === 0
          ? "Not used in retained song history"
          : `Used ${songUsage.count} time${songUsage.count === 1 ? "" : "s"}; last ${songUsage.lastUsed}`,
    }));
}

export async function suggestWorshipSongs(
  actor: PartnerActor,
  serviceId: string,
  input: Record<string, unknown>,
  db: PartnerSql = getPartnerDb(),
) {
  id(serviceId, "service");
  const requestedMode = input.mode === "ai" ? "ai" : "rules";
  const count = integer(input.count ?? 5, "Suggestion count", 1, 10);
  const assignment = await db.get<Row>(
    `SELECT roster.user_id, role.department_id
       FROM worship_assignments assignment
       JOIN worship_roster_entries roster
         ON roster.id = assignment.roster_entry_id
       JOIN worship_duty_roles role
         ON role.id = assignment.duty_role_id
      WHERE assignment.service_id = ?
        AND assignment.state NOT IN ('replaced', 'cancelled')
        AND role.is_presider = TRUE
      ORDER BY CASE WHEN assignment.state = 'published' THEN 0 ELSE 1 END,
               assignment.updated_at DESC
      LIMIT 1`,
    [serviceId],
  );
  if (!assignment) {
    throw new WorshipDataError(
      "presider_assignment_required",
      "Assign a Presider before requesting song suggestions.",
      409,
    );
  }
  const capabilities = await getWorshipCapabilities(actor.user.id, db);
  const isPresider = String(assignment.user_id ?? "") === actor.user.id;
  if (
    !isPresider &&
    !capabilities.canManageOrganization &&
    !capabilities.coordinatedDepartmentIds.includes(
      String(assignment.department_id),
    )
  ) {
    throw new WorshipDataError(
      "forbidden",
      "Only the assigned Presider or a Worship coordinator can request suggestions.",
      403,
    );
  }
  const usage = await db.all<Row>(
    `SELECT song_key, SUM(use_count)::INTEGER AS use_count,
            MAX(service_date) AS last_used
       FROM (
         SELECT song_key, use_count, service_date
           FROM worship_song_usage_history
         UNION ALL
         SELECT item.song_key, 1 AS use_count, service.service_date
           FROM worship_song_plan_items item
           JOIN worship_song_plans plan ON plan.id = item.song_plan_id
           JOIN worship_services service ON service.id = plan.service_id
          WHERE plan.service_id <> ?
       ) history
      GROUP BY song_key`,
    [serviceId],
  );
  const ranked = rankWorshipSongSuggestions(
    usage.map((row) => ({
      songKey: String(row.song_key),
      useCount: Number(row.use_count ?? 0),
      lastUsed: row.last_used ? dateOnly(row.last_used) : null,
    })),
    count,
  );
  return {
    requestedMode,
    modeUsed: "rules" as const,
    available: requestedMode === "rules",
    message:
      requestedMode === "ai"
        ? "AI assistance is not configured. Rule-based suggestions are shown instead."
        : "Suggestions favor songs used least often in retained history.",
    anonymizedConstraintFields: [] as string[],
    suggestions: ranked,
  };
}

function songItems(value: unknown): SongItemInput[] {
  if (!Array.isArray(value) || value.length > 20) {
    throw new WorshipDataError(
      "invalid_song_plan",
      "A song plan may contain up to 20 songs.",
    );
  }
  return value.map((item) => {
    if (!item || typeof item !== "object" || Array.isArray(item)) {
      throw new WorshipDataError("invalid_song_plan", "Song entry is invalid.");
    }
    const row = item as Record<string, unknown>;
    const source = (row.selectionSource ?? "manual") as
      | "manual"
      | "rules"
      | "ai";
    if (!SONG_MODES.has(source)) {
      throw new WorshipDataError(
        "invalid_song_plan",
        "Song selection source is invalid.",
      );
    }
    return {
      songKey: text(row.songKey, "Song key", 1, 120),
      songTitle: text(row.songTitle, "Song title", 1, 200),
      selectionSource: source,
    };
  });
}

async function songAuthority(
  actor: PartnerActor,
  serviceId: string,
  presiderAssignmentId: string | null,
  correctionReason: string | null,
  db: PartnerSql,
): Promise<{ assisted: boolean; departmentId: string | null }> {
  const capabilities = await getWorshipCapabilities(actor.user.id, db);
  const assignment = presiderAssignmentId
    ? await db.get<Row>(
        `SELECT roster.user_id, role.department_id, role.is_presider
           FROM worship_assignments assignment
           JOIN worship_roster_entries roster ON roster.id = assignment.roster_entry_id
           JOIN worship_duty_roles role ON role.id = assignment.duty_role_id
          WHERE assignment.id = ? AND assignment.service_id = ?
            AND assignment.state NOT IN ('replaced', 'cancelled')
            AND role.is_presider = TRUE`,
        [presiderAssignmentId, serviceId],
      )
    : undefined;
  if (
    assignment?.user_id &&
    String(assignment.user_id) === actor.user.id
  ) {
    return {
      assisted: false,
      departmentId: String(assignment.department_id),
    };
  }
  const departmentId = assignment?.department_id
    ? String(assignment.department_id)
    : null;
  if (
    capabilities.canManageOrganization ||
    (departmentId &&
      capabilities.coordinatedDepartmentIds.includes(departmentId))
  ) {
    if (!correctionReason) {
      throw new WorshipDataError(
        "correction_reason_required",
        "Enter why you are assisting or correcting this song plan.",
      );
    }
    requireDepartmentCoordinator(
      capabilities,
      departmentId ?? capabilities.coordinatedDepartmentIds[0] ?? "",
    );
    return { assisted: true, departmentId };
  }
  throw new WorshipDataError(
    "forbidden",
    "Only the assigned Presider or an authorized coordinator can edit this song plan.",
    403,
  );
}

function mapSongPlan(plan: Row, items: Row[], visibility: Row[]) {
  return {
    id: String(plan.id),
    serviceId: String(plan.service_id),
    presiderAssignmentId: plan.presider_assignment_id
      ? String(plan.presider_assignment_id)
      : null,
    state: String(plan.state),
    suggestionMode: String(plan.suggestion_mode),
    visibilityMode: String(plan.visibility_mode),
    version: Number(plan.version),
    finalizedAt: plan.finalized_at ? iso(plan.finalized_at) : null,
    items: items.map((item) => ({
      id: String(item.id),
      position: Number(item.position),
      songKey: String(item.song_key),
      songTitle: String(item.song_title),
      selectionSource: String(item.selection_source),
    })),
    visibility: visibility.map((grant) => ({
      id: String(grant.id),
      subjectType: String(grant.subject_type),
      subjectId:
        grant.department_id ??
        grant.duty_role_id ??
        grant.user_id ??
        null,
    })),
    updatedAt: iso(plan.updated_at),
  };
}

export async function getWorshipSongPlan(
  actor: PartnerActor,
  serviceId: string,
  db: PartnerSql = getPartnerDb(),
) {
  id(serviceId, "service");
  const capabilities = await getWorshipCapabilities(actor.user.id, db);
  const plan = await db.get<Row>(
    "SELECT * FROM worship_song_plans WHERE service_id = ?",
    [serviceId],
  );
  if (!plan) return null;
  const presider = plan.presider_assignment_id
    ? await db.get<Row>(
          `SELECT assignment.id, role.department_id
             FROM worship_assignments assignment
             JOIN worship_roster_entries roster
               ON roster.id = assignment.roster_entry_id
             JOIN worship_duty_roles role
               ON role.id = assignment.duty_role_id
            WHERE assignment.id = ? AND roster.user_id = ?
              AND assignment.state NOT IN ('replaced', 'cancelled')
              AND role.is_presider = TRUE`,
          [plan.presider_assignment_id, actor.user.id],
        )
    : false;
  const presiderDepartment = plan.presider_assignment_id
    ? await db.get<Row>(
        `SELECT role.department_id
           FROM worship_assignments assignment
           JOIN worship_duty_roles role ON role.id = assignment.duty_role_id
          WHERE assignment.id = ? AND role.is_presider = TRUE`,
        [plan.presider_assignment_id],
      )
    : undefined;
  const isPresider = Boolean(presider);
  let allowed =
    capabilities.canManageOrganization ||
    Boolean(
      presiderDepartment?.department_id &&
      capabilities.departmentIds.includes(
        String(presiderDepartment.department_id),
      ),
    ) ||
    isPresider;
  if (String(plan.visibility_mode) === "custom" && !isPresider) {
    const visibility = await db.get<Row>(
      `SELECT grant.id
         FROM worship_song_plan_visibility grant
        WHERE grant.song_plan_id = ?
          AND (
            (grant.subject_type = 'user' AND grant.user_id = ?)
            OR
            (grant.subject_type = 'department'
              AND grant.department_id = ANY(?::TEXT[]))
            OR
            (grant.subject_type = 'duty_role' AND EXISTS (
              SELECT 1
                FROM worship_assignments assignment
                JOIN worship_roster_entries roster
                  ON roster.id = assignment.roster_entry_id
               WHERE assignment.service_id = ?
                 AND assignment.duty_role_id = grant.duty_role_id
                 AND roster.user_id = ?
                 AND assignment.state NOT IN ('cancelled', 'replaced')
            ))
          )
        LIMIT 1`,
      [
        plan.id,
        actor.user.id,
        capabilities.departmentIds,
        serviceId,
        actor.user.id,
      ],
    );
    allowed =
      capabilities.canManageOrganization ||
      Boolean(
        presiderDepartment?.department_id &&
        capabilities.coordinatedDepartmentIds.includes(
          String(presiderDepartment.department_id),
        ),
      ) ||
      Boolean(visibility);
  }
  if (!allowed) {
    throw new WorshipDataError(
      "forbidden",
      "This song plan is not shared with your account.",
      403,
    );
  }
  // Read one at a time — see the concurrency note in src/lib/db/connection.ts.
  const items = await db.all<Row>(
    "SELECT * FROM worship_song_plan_items WHERE song_plan_id = ? ORDER BY position",
    [plan.id],
  );
  const visibility = await db.all<Row>(
    "SELECT * FROM worship_song_plan_visibility WHERE song_plan_id = ? ORDER BY subject_type, id",
    [plan.id],
  );
  return mapSongPlan(plan, items, visibility);
}

export async function saveWorshipSongPlan(
  actor: PartnerActor,
  serviceId: string,
  input: Record<string, unknown>,
  db: PartnerSql = getPartnerDb(),
) {
  id(serviceId, "service");
  const items = songItems(input.items);
  const suggestionMode = (input.suggestionMode ?? "manual") as
    | "manual"
    | "rules"
    | "ai";
  if (!SONG_MODES.has(suggestionMode)) {
    throw new WorshipDataError(
      "invalid_song_plan",
      "Song suggestion mode is invalid.",
    );
  }
  const existing = await db.get<Row>(
    "SELECT * FROM worship_song_plans WHERE service_id = ?",
    [serviceId],
  );
  const presiderAssignmentId = existing?.presider_assignment_id
    ? String(existing.presider_assignment_id)
    : id(input.presiderAssignmentId, "Presider assignment");
  const correctionReason = optionalText(
    input.correctionReason,
    "Correction reason",
    500,
  );
  const authority = await songAuthority(
    actor,
    serviceId,
    presiderAssignmentId,
    correctionReason,
    db,
  );
  const expectedVersion = input.expectedVersion;
  if (
    existing &&
    (!Number.isSafeInteger(Number(expectedVersion)) ||
      Number(expectedVersion) !== Number(existing.version))
  ) {
    throw new WorshipDataError(
      "song_plan_version_conflict",
      "This song plan changed. Reopen the latest version before saving.",
      409,
    );
  }
  if (existing && String(existing.state) === "finalized") {
    throw new WorshipDataError(
      "song_plan_finalized",
      "Reopen the finalized plan before editing it.",
      409,
    );
  }
  const planId = existing ? String(existing.id) : newId("wsng");
  const version = existing ? Number(existing.version) + 1 : 1;
  const now = new Date().toISOString();
  await db.transaction(async (tx) => {
    if (existing) {
      const locked = await tx.get<Row>(
        "SELECT version, state FROM worship_song_plans WHERE id = ? FOR UPDATE",
        [planId],
      );
      if (
        !locked ||
        Number(locked.version) !== Number(existing.version) ||
        String(locked.state) === "finalized"
      ) {
        throw new WorshipDataError(
          "song_plan_version_conflict",
          "This song plan changed. Reopen the latest version before saving.",
          409,
        );
      }
      await tx.run(
        `UPDATE worship_song_plans
            SET suggestion_mode = ?, version = ?,
                last_assisted_by_user_id = ?,
                assistance_reason = ?, updated_at = ?
          WHERE id = ? AND version = ?`,
        [
          suggestionMode,
          version,
          authority.assisted ? actor.user.id : null,
          authority.assisted ? correctionReason : null,
          now,
          planId,
          Number(existing.version),
        ],
      );
      await tx.run(
        "DELETE FROM worship_song_plan_items WHERE song_plan_id = ?",
        [planId],
      );
    } else {
      await tx.run(
        `INSERT INTO worship_song_plans
          (id, service_id, presider_assignment_id, state, suggestion_mode,
           visibility_mode, version, last_assisted_by_user_id,
           assistance_reason, created_by_user_id, created_at, updated_at)
         VALUES (?, ?, ?, 'draft', ?, 'worship_team', 1, ?, ?, ?, ?, ?)`,
        [
          planId,
          serviceId,
          presiderAssignmentId,
          suggestionMode,
          authority.assisted ? actor.user.id : null,
          authority.assisted ? correctionReason : null,
          actor.user.id,
          now,
          now,
        ],
      );
    }
    for (let index = 0; index < items.length; index += 1) {
      const item = items[index];
      await tx.run(
        `INSERT INTO worship_song_plan_items
          (id, song_plan_id, position, song_key, song_title, selection_source,
           created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [
          newId("wsni"),
          planId,
          index + 1,
          item.songKey,
          item.songTitle,
          item.selectionSource,
          now,
        ],
      );
    }
    await audit(tx, {
      actorUserId: actor.user.id,
      departmentId: authority.departmentId,
      action: existing ? "song_plan_saved" : "song_plan_created",
      resourceType: "song_plan",
      resourceId: planId,
      after: {
        serviceId,
        version,
        suggestionMode,
        songCount: items.length,
        assisted: authority.assisted,
      },
      reason: authority.assisted ? correctionReason : null,
    });
  });
  return {
    id: planId,
    serviceId,
    state: "draft",
    version,
    suggestionMode,
    items,
  };
}

async function setWorshipSongPlanState(
  actor: PartnerActor,
  serviceId: string,
  input: Record<string, unknown>,
  state: "draft" | "finalized",
  db: PartnerSql,
) {
  id(serviceId, "service");
  const plan = await db.get<Row>(
    "SELECT * FROM worship_song_plans WHERE service_id = ?",
    [serviceId],
  );
  if (!plan) {
    throw new WorshipDataError(
      "song_plan_not_found",
      "The song plan was not found.",
      404,
    );
  }
  if (String(plan.state) === state) {
    return {
      id: String(plan.id),
      serviceId,
      state,
      version: Number(plan.version),
    };
  }
  const expectedVersion = integer(input.expectedVersion, "Version", 1, 1_000_000);
  if (expectedVersion !== Number(plan.version)) {
    throw new WorshipDataError(
      "song_plan_version_conflict",
      "This song plan changed. Reopen the latest version.",
      409,
    );
  }
  const correctionReason = optionalText(
    input.correctionReason,
    "Correction reason",
    500,
  );
  const authority = await songAuthority(
    actor,
    serviceId,
    plan.presider_assignment_id
      ? String(plan.presider_assignment_id)
      : null,
    correctionReason,
    db,
  );
  const version = expectedVersion + 1;
  const now = new Date().toISOString();
  await db.transaction(async (tx) => {
    const locked = await tx.get<Row>(
      "SELECT version, state FROM worship_song_plans WHERE id = ? FOR UPDATE",
      [plan.id],
    );
    if (!locked || Number(locked.version) !== expectedVersion) {
      throw new WorshipDataError(
        "song_plan_version_conflict",
        "This song plan changed. Reopen the latest version.",
        409,
      );
    }
    await tx.run(
      `UPDATE worship_song_plans
          SET state = ?, version = ?,
              finalized_by_user_id = ?,
              finalized_at = ?,
              last_assisted_by_user_id = ?,
              assistance_reason = ?, updated_at = ?
        WHERE id = ? AND version = ?`,
      [
        state,
        version,
        state === "finalized" ? actor.user.id : null,
        state === "finalized" ? now : null,
        authority.assisted ? actor.user.id : null,
        authority.assisted ? correctionReason : null,
        now,
        plan.id,
        expectedVersion,
      ],
    );
    await audit(tx, {
      actorUserId: actor.user.id,
      departmentId: authority.departmentId,
      action:
        state === "finalized" ? "song_plan_finalized" : "song_plan_reopened",
      resourceType: "song_plan",
      resourceId: String(plan.id),
      before: { state: plan.state, version: expectedVersion },
      after: { state, version, assisted: authority.assisted },
      reason: authority.assisted ? correctionReason : null,
    });
  });
  return { id: String(plan.id), serviceId, state, version };
}

export function finalizeWorshipSongPlan(
  actor: PartnerActor,
  serviceId: string,
  input: Record<string, unknown>,
  db: PartnerSql = getPartnerDb(),
) {
  return setWorshipSongPlanState(actor, serviceId, input, "finalized", db);
}

export function reopenWorshipSongPlan(
  actor: PartnerActor,
  serviceId: string,
  input: Record<string, unknown>,
  db: PartnerSql = getPartnerDb(),
) {
  return setWorshipSongPlanState(actor, serviceId, input, "draft", db);
}

export async function setWorshipSongPlanVisibility(
  actor: PartnerActor,
  serviceId: string,
  input: Record<string, unknown>,
  db: PartnerSql = getPartnerDb(),
) {
  id(serviceId, "service");
  await requireAdmin(actor, db);
  const plan = await db.get<Row>(
    "SELECT * FROM worship_song_plans WHERE service_id = ?",
    [serviceId],
  );
  if (!plan) {
    throw new WorshipDataError(
      "song_plan_not_found",
      "The song plan was not found.",
      404,
    );
  }
  const visibilityMode = input.visibilityMode;
  if (!["worship_team", "custom"].includes(String(visibilityMode))) {
    throw new WorshipDataError(
      "invalid_request",
      "Song-plan visibility is invalid.",
    );
  }
  const grants = Array.isArray(input.grants) ? input.grants : [];
  if (grants.length > 100) {
    throw new WorshipDataError(
      "invalid_request",
      "A song plan may have at most 100 visibility grants.",
    );
  }
  const normalized = grants.map((grant) => {
    if (!grant || typeof grant !== "object" || Array.isArray(grant)) {
      throw new WorshipDataError(
        "invalid_request",
        "Song-plan visibility grant is invalid.",
      );
    }
    const row = grant as Record<string, unknown>;
    const subjectType = String(row.subjectType);
    if (!["department", "duty_role", "user"].includes(subjectType)) {
      throw new WorshipDataError(
        "invalid_request",
        "Song-plan visibility subject is invalid.",
      );
    }
    return { subjectType, subjectId: id(row.subjectId, "visibility subject") };
  });
  const unique = new Set(
    normalized.map((grant) => `${grant.subjectType}:${grant.subjectId}`),
  );
  if (unique.size !== normalized.length) {
    throw new WorshipDataError(
      "invalid_request",
      "Remove duplicate song-plan visibility grants.",
    );
  }
  const now = new Date().toISOString();
  await db.transaction(async (tx) => {
    await tx.run(
      "DELETE FROM worship_song_plan_visibility WHERE song_plan_id = ?",
      [plan.id],
    );
    for (const grant of normalized) {
      await tx.run(
        `INSERT INTO worship_song_plan_visibility
          (id, song_plan_id, subject_type, department_id, duty_role_id,
           user_id, granted_by_user_id, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          newId("wvis"),
          plan.id,
          grant.subjectType,
          grant.subjectType === "department" ? grant.subjectId : null,
          grant.subjectType === "duty_role" ? grant.subjectId : null,
          grant.subjectType === "user" ? grant.subjectId : null,
          actor.user.id,
          now,
        ],
      );
    }
    await tx.run(
      `UPDATE worship_song_plans
          SET visibility_mode = ?, version = version + 1, updated_at = ?
        WHERE id = ?`,
      [visibilityMode, now, plan.id],
    );
    await audit(tx, {
      actorUserId: actor.user.id,
      action: "song_plan_visibility_updated",
      resourceType: "song_plan",
      resourceId: String(plan.id),
      after: { visibilityMode, grants: normalized },
    });
  });
  return {
    id: String(plan.id),
    visibilityMode,
    grants: normalized,
    version: Number(plan.version) + 1,
  };
}
