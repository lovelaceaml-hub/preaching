import { newId } from "../crypto";
import { getPartnerDb } from "../db";
import { compactMemberNames } from "../display-names";
import { PartnerError, type PartnerActor } from "../types";
import {
  type Row,
  now,
  requiredId,
  audit,
  requireSchedule,
  queueReminderJob,
  readInOrder,
} from "./shared";

export async function getLocationPreferences(actor: PartnerActor) {
  const db = getPartnerDb();
  if (db.dialect !== "postgres") {
    return { favoriteLocationIds: [], favoriteRegions: [], requests: [] };
  }
  const [favorites, favoriteRegions, requests] = await readInOrder(
    () => db.all<Row>(
      `SELECT location_id
         FROM partner_member_location_favorites
        WHERE user_id = ? AND removed_at IS NULL
        ORDER BY created_at`,
      [actor.user.id],
    ),
    () => db.all<Row>(
      `SELECT region
         FROM partner_member_region_favorites
        WHERE user_id = ? AND removed_at IS NULL
        ORDER BY created_at`,
      [actor.user.id],
    ),
    () => db.all<Row>(
      `SELECT id, requested_location_id, requested_location_label, request_reason,
              requested_address, status, approved_location_id, review_reason,
              created_at, reviewed_at
         FROM partner_location_requests
        WHERE requested_by_user_id = ?
        ORDER BY created_at DESC`,
      [actor.user.id],
    ),
  );
  return {
    favoriteLocationIds: favorites.map((row) => Number(row.location_id)),
    favoriteRegions: favoriteRegions.map((row) => String(row.region)),
    requests: requests.map((row) => ({
      id: row.id,
      requestedLocationId: row.requested_location_id,
      requestedLocationLabel: row.requested_location_label,
      requestedAddress: row.requested_address,
      reason: row.request_reason,
      status: row.status,
      approvedLocationId: row.approved_location_id,
      reviewReason: row.review_reason,
      createdAt: row.created_at,
      reviewedAt: row.reviewed_at,
    })),
  };
}

export async function listLocationRequests(
  actor: PartnerActor,
  ageGroupIdValue: unknown,
) {
  const ageGroupId = requiredId(ageGroupIdValue, "age group");
  if (!actor.isAppAdmin) requireSchedule(actor, ageGroupId);
  const db = getPartnerDb();
  if (db.dialect !== "postgres") return { requests: [] };
  const rows = await db.all<Row>(
    `SELECT request.id, request.requested_location_id,
            request.requested_location_label, request.requested_address,
            request.request_reason, request.status, request.approved_location_id,
            request.review_reason, request.created_at, request.reviewed_at,
            profile.id AS requester_id, profile.display_name AS requester_name
       FROM partner_location_requests request
       JOIN partner_profiles profile ON profile.id = request.requested_by_user_id
      WHERE request.age_group_id = ?
      ORDER BY
        CASE WHEN request.status = 'pending' THEN 0 ELSE 1 END,
        request.created_at DESC
      LIMIT 200`,
    [ageGroupId],
  );
  const requesterNames = compactMemberNames([
    ...new Map(rows.map((row) => [
      String(row.requester_id),
      { id: String(row.requester_id), displayName: String(row.requester_name) },
    ])).values(),
  ]);
  return {
    requests: rows.map((row) => ({
      id: row.id,
      requesterName: requesterNames.get(String(row.requester_id)) ?? row.requester_name,
      requestedLocationId: row.requested_location_id,
      requestedLocationLabel: row.requested_location_label,
      requestedAddress: row.requested_address,
      reason: row.request_reason,
      status: row.status,
      approvedLocationId: row.approved_location_id,
      reviewReason: row.review_reason,
      createdAt: row.created_at,
      reviewedAt: row.reviewed_at,
    })),
  };
}

export async function setLocationFavorite(actor: PartnerActor, input: Row) {
  const region = typeof input.region === "string"
    ? input.region.trim().replace(/\s+/g, " ").slice(0, 100)
    : "";
  const favorite = input.favorite !== false;
  const db = getPartnerDb();
  if (region) {
    if (region.length < 2) throw new PartnerError("invalid_region", "Choose a valid region.");
    if (db.dialect !== "postgres") return { region, favorite };
    const exists = await db.get<Row>("SELECT id FROM clusters WHERE region = ? LIMIT 1", [region]);
    if (!exists) throw new PartnerError("invalid_region", "Choose a directory region.");
    if (favorite) {
      await db.run(
        `INSERT INTO partner_member_region_favorites (id, user_id, region)
         VALUES (?, ?, ?)
         ON CONFLICT(user_id, region) WHERE removed_at IS NULL DO NOTHING`,
        [newId("frg"), actor.user.id, region],
      );
    } else {
      await db.run(
        `UPDATE partner_member_region_favorites
            SET removed_at = ?, removed_by_user_id = ?
          WHERE user_id = ? AND region = ? AND removed_at IS NULL`,
        [now(), actor.user.id, actor.user.id, region],
      );
    }
    return { region, favorite };
  }
  const locationId = Number(input.locationId);
  if (!Number.isInteger(locationId)) {
    throw new PartnerError("invalid_location", "Choose a valid location.");
  }
  if (db.dialect !== "postgres") return { locationId, favorite };
  const location = await db.get<Row>(
    "SELECT id FROM locations WHERE id = ? AND active = TRUE",
    [locationId],
  );
  if (!location) throw new PartnerError("invalid_location", "Choose an active location.");
  if (favorite) {
    await db.run(
      `INSERT INTO partner_member_location_favorites
        (id, user_id, location_id)
       VALUES (?, ?, ?)
       ON CONFLICT(user_id, location_id) WHERE removed_at IS NULL DO NOTHING`,
      [newId("fav"), actor.user.id, locationId],
    );
  } else {
    await db.run(
      `UPDATE partner_member_location_favorites
          SET removed_at = ?, removed_by_user_id = ?
        WHERE user_id = ? AND location_id = ? AND removed_at IS NULL`,
      [now(), actor.user.id, actor.user.id, locationId],
    );
  }
  return { locationId, favorite };
}

export async function requestLocation(actor: PartnerActor, input: Row) {
  const placement = actor.capabilities.activeRosterPlacement;
  if (!placement) throw new PartnerError("not_found", "Resource not found.", 404);
  const requestedLocationId = input.locationId === undefined || input.locationId === null
    ? null
    : Number(input.locationId);
  const requestedLocationLabel = typeof input.label === "string"
    ? input.label.trim().replace(/\s+/g, " ").slice(0, 160)
    : null;
  const requestedAddress = typeof input.address === "string"
    ? input.address.trim().replace(/\s+/g, " ").slice(0, 200)
    : null;
  const reason = typeof input.reason === "string"
    ? input.reason.trim().slice(0, 500)
    : "";
  if (
    (requestedLocationId === null && (
      !requestedLocationLabel ||
      requestedLocationLabel.length < 2 ||
      !requestedAddress ||
      requestedAddress.length < 4
    )) ||
    reason.length < 2
  ) {
    throw new PartnerError("invalid_request", "Describe the requested place and why it would help.");
  }
  const db = getPartnerDb();
  if (db.dialect !== "postgres") {
    return { id: newId("lrq"), status: "pending" };
  }
  const id = newId("lrq");
  await db.run(
    `INSERT INTO partner_location_requests
      (id, requested_by_user_id, age_group_id, requested_location_id,
       requested_location_label, requested_address, request_reason)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [
      id,
      actor.user.id,
      placement.ageGroupId,
      requestedLocationId,
      requestedLocationLabel,
      requestedAddress,
      reason,
    ],
  );
  await audit(
    db,
    actor.user.id,
    placement.ageGroupId,
    "location.request",
    "location_request",
    id,
    null,
    { requestedLocationId, requestedLocationLabel, requestedAddress, reason },
  );
  return { id, status: "pending" };
}

export async function reviewLocationRequest(
  actor: PartnerActor,
  requestIdValue: unknown,
  input: Row,
) {
  const requestId = requiredId(requestIdValue, "location request");
  const status = String(input.status ?? "");
  if (!["approved", "declined"].includes(status)) {
    throw new PartnerError("invalid_status", "Choose approved or declined.");
  }
  const reason = typeof input.reason === "string" ? input.reason.trim().slice(0, 500) : "";
  let approvedLocationId = status === "approved" && input.approvedLocationId !== undefined
    ? Number(input.approvedLocationId)
    : null;
  const approvedClusterId = Number(input.approvedClusterId);
  const traffic = Math.max(1, Math.min(4, Number(input.traffic ?? 2)));
  const approvedType = input.approvedType === "university-campus"
    ? "university-campus"
    : input.approvedType === "strip"
      ? "strip"
      : "shopping-center";
  if (
    reason.length < 2 ||
    (
      status === "approved" &&
      !Number.isInteger(approvedLocationId) &&
      !Number.isInteger(approvedClusterId)
    )
  ) {
    throw new PartnerError("invalid_request", "Choose the approved location and record the decision.");
  }
  const db = getPartnerDb();
  return db.transaction(async (tx) => {
    const request = await tx.get<Row>(
      `SELECT * FROM partner_location_requests
        WHERE id = ? AND status = 'pending' FOR UPDATE`,
      [requestId],
    );
    if (!request) throw new PartnerError("not_found", "Resource not found.", 404);
    if (!actor.isAppAdmin) requireSchedule(actor, String(request.age_group_id));
    if (
      status === "approved" &&
      !Number.isInteger(approvedLocationId) &&
      (!request.requested_location_label || !request.requested_address)
    ) {
      throw new PartnerError("invalid_request", "This request does not include enough detail to create a place.");
    }
    if (status === "approved" && !Number.isInteger(approvedLocationId)) {
      const cluster = await tx.get<Row>("SELECT id FROM clusters WHERE id = ?", [approvedClusterId]);
      if (!cluster) throw new PartnerError("invalid_cluster", "Choose a valid region or cluster.");
      const created = await tx.get<Row>(
        `INSERT INTO locations
          (cluster_id, name, chain, type, address, active, traffic)
         VALUES (?, ?, '', ?, ?, TRUE, ?)
         RETURNING id`,
        [
          approvedClusterId,
          request.requested_location_label,
          approvedType,
          request.requested_address,
          traffic,
        ],
      );
      approvedLocationId = Number(created?.id);
    }
    const reviewed = await tx.run(
      `UPDATE partner_location_requests
          SET status = ?, reviewed_by_user_id = ?, reviewed_at = ?, review_reason = ?,
              approved_location_id = ?, updated_at = ?
        WHERE id = ? AND status = 'pending'`,
      [
        status,
        actor.user.id,
        now(),
        reason,
        approvedLocationId,
        now(),
        requestId,
      ],
    );
    if (reviewed.changes !== 1) {
      throw new PartnerError("stale_request", "This place request was already reviewed.", 409);
    }
    return { id: requestId, status, approvedLocationId };
  });
}

export async function changeAssignmentLocation(
  actor: PartnerActor,
  assignmentIdValue: unknown,
  input: Row,
) {
  const assignmentId = requiredId(assignmentIdValue, "assignment");
  const expectedVersion = Number(input.version);
  const nextLocationId = Number(input.locationId);
  const reason = typeof input.reason === "string" ? input.reason.trim().slice(0, 500) : "";
  const capacityOverrideReason = typeof input.capacityOverrideReason === "string"
    ? input.capacityOverrideReason.trim().slice(0, 500)
    : "";
  if (!Number.isInteger(expectedVersion) || !Number.isInteger(nextLocationId) || reason.length < 2) {
    throw new PartnerError("invalid_request", "Choose a location, current version, and short reason.");
  }
  const db = getPartnerDb();
  return db.transaction(async (tx) => {
    const assignment = await tx.get<Row>(
      "SELECT * FROM partner_assignments WHERE id = ?",
      [assignmentId],
    );
    if (!assignment || assignment.status === "cancelled") {
      throw new PartnerError("not_found", "Resource not found.", 404);
    }
    if (Number(assignment.version) !== expectedVersion) {
      throw new PartnerError("stale_version", "This assignment changed. Refresh and try again.", 409);
    }
    const assigned = await tx.get<Row>(
      `SELECT id FROM partner_assignment_members
        WHERE assignment_id = ? AND user_id = ? AND active = 1`,
      [assignmentId, actor.user.id],
    );
    if (!assigned || !assignment.published_at) {
      requireSchedule(actor, String(assignment.age_group_id));
    }
    const location = await tx.get<Row>(
      "SELECT id, traffic FROM locations WHERE id = ? AND active = TRUE",
      [nextLocationId],
    );
    if (!location) throw new PartnerError("invalid_location", "Choose an active location.");
    const overlapping = await tx.get<Row>(
      `SELECT COUNT(*) AS count
         FROM partner_assignments
        WHERE id <> ?
          AND location_id = ?
          AND date = ?
          AND status <> 'cancelled'
          AND start_time < ?
          AND end_time > ?`,
      [
        assignmentId,
        nextLocationId,
        assignment.date,
        assignment.end_time,
        assignment.start_time,
      ],
    );
    const capacity = Math.max(1, Math.min(4, Number(location.traffic ?? 2)));
    const projectedTeams = Number(overlapping?.count ?? 0) + 1;
    if (projectedTeams > capacity && capacityOverrideReason.length < 2) {
      throw new PartnerError(
        "capacity_warning",
        `This place is expected to support ${capacity} team${capacity === 1 ? "" : "s"} at that time. Confirm an override reason to continue.`,
        409,
      );
    }
    const changedAt = now();
    const changed = await tx.run(
      tx.dialect === "postgres"
        ? `UPDATE partner_assignments
              SET location_id = ?, version = version + 1,
                  location_change_version = location_change_version + 1,
                  status = CASE WHEN published_at IS NULL THEN 'draft' ELSE 'changed' END,
                  updated_at = ?
            WHERE id = ? AND version = ?`
        : `UPDATE partner_assignments
              SET location_id = ?, version = version + 1,
                  status = CASE WHEN published_at IS NULL THEN 'draft' ELSE 'changed' END,
                  updated_at = ?
            WHERE id = ? AND version = ?`,
      [nextLocationId, changedAt, assignmentId, expectedVersion],
    );
    if (changed.changes !== 1) {
      throw new PartnerError("stale_version", "This assignment changed. Refresh and try again.", 409);
    }
    const seats = await tx.all<Row>(
      "SELECT * FROM partner_assignment_members WHERE assignment_id = ? AND active = 1",
      [assignmentId],
    );
    const confirmationsReset = Boolean(assignment.published_at);
    if (confirmationsReset) {
      await tx.run(
        `UPDATE partner_assignment_members
            SET confirmation_status = 'awaiting',
                confirmation_note = NULL,
                confirmation_version = confirmation_version + 1,
                responded_at = NULL,
                recorded_by_user_id = NULL,
                recorded_method = NULL
          WHERE assignment_id = ? AND active = 1`,
        [assignmentId],
      );
    }
    if (tx.dialect === "postgres") {
      const changeVersion = Number(assignment.location_change_version ?? 0) + 1;
      await tx.run(
        `INSERT INTO partner_assignment_location_changes
          (id, assignment_id, change_version, previous_location_id, next_location_id,
           actor_user_id, reason, confirmation_reset_version)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          newId("loc"),
          assignmentId,
          changeVersion,
          assignment.location_id,
          nextLocationId,
          actor.user.id,
          reason,
          changeVersion,
        ],
      );
      if (projectedTeams > capacity) {
        await tx.run(
          `INSERT INTO partner_location_capacity_warning_overrides
            (id, location_id, date, start_time, end_time, override_kind,
             reason, recorded_by_user_id)
           VALUES (?, ?, ?::DATE, ?::TIME, ?::TIME, 'suppress_warning', ?, ?)
           ON CONFLICT (location_id, date, start_time, end_time)
             WHERE revoked_at IS NULL
           DO UPDATE SET reason = EXCLUDED.reason,
                         recorded_by_user_id = EXCLUDED.recorded_by_user_id,
                         created_at = CURRENT_TIMESTAMP`,
          [
            newId("lco"),
            nextLocationId,
            assignment.date,
            assignment.start_time,
            assignment.end_time,
            capacityOverrideReason,
            actor.user.id,
          ],
        );
      }
      for (const seat of confirmationsReset ? seats : []) {
        await tx.run(
          `UPDATE partner_assignment_member_confirmations
              SET superseded_at = ?
            WHERE assignment_member_id = ? AND superseded_at IS NULL`,
          [changedAt, seat.id],
        );
        for (const stage of ["publication", "day_of"]) {
          const latest = await tx.get<Row>(
            `SELECT COALESCE(MAX(version), 0) AS version
               FROM partner_assignment_member_confirmations
              WHERE assignment_member_id = ? AND stage = ?`,
            [seat.id, stage],
          );
          await tx.run(
            `INSERT INTO partner_assignment_member_confirmations
              (id, assignment_member_id, stage, version, status, recorded_by_user_id)
             VALUES (?, ?, ?, ?, 'awaiting', ?)`,
            [
              newId("cnf"),
              seat.id,
              stage,
              Number(latest?.version ?? 0) + 1,
              actor.user.id,
            ],
          );
        }
        await queueReminderJob(tx, {
          userId: String(seat.user_id),
          jobType: "assignment_change",
          assignmentMemberId: String(seat.id),
          scheduledFor: changedAt,
          idempotencyKey: `assignment-change:${seat.id}:${changeVersion}`,
        });
      }
    }
    await audit(
      tx,
      actor.user.id,
      String(assignment.age_group_id),
      "assignment.location.change",
      "assignment",
      assignmentId,
      { locationId: assignment.location_id, version: expectedVersion },
      {
        locationId: nextLocationId,
        version: expectedVersion + 1,
        reason,
        confirmationsReset,
        capacityOverrideReason: capacityOverrideReason || null,
      },
    );
    return {
      id: assignmentId,
      locationId: nextLocationId,
      version: expectedVersion + 1,
      confirmationsReset,
      capacityWarningOverridden: projectedTeams > capacity,
    };
  });
}
