import { newId } from "@/lib/partner/crypto";
import { getPartnerDb, type PartnerSql } from "@/lib/partner/db";
import type { PartnerActor } from "@/lib/partner/types";
import { encryptWorshipPayload } from "../crypto";
import { WorshipDataError, type WorshipChangeRequestCategory } from "../types";
import { incrementWorshipUsage } from "../administration";
import {
  type Row,
  lockDepartmentScheduling,
  optionalText,
  id,
  dateOnly,
  iso,
  audit,
  requireCoordinator,
} from "./shared";

export async function submitWorshipChangeRequest(
  actor: PartnerActor,
  assignmentId: string,
  input: Record<string, unknown>,
  db: PartnerSql = getPartnerDb(),
) {
  id(assignmentId, "assignment");
  const category = String(input.category ?? "other") as WorshipChangeRequestCategory;
  if (!["unavailable", "schedule_conflict", "emergency", "other"].includes(category)) {
    throw new WorshipDataError("invalid_request", "Choose a change-request category.", 400);
  }
  // `reason` is the compatibility input used by the current member screen.
  // The redesigned screen sends `privateNote`; neither is returned in lists.
  const privateNote = optionalText(
    input.privateNote ?? input.reason,
    "Private note",
    2_000,
  );
  return db.transaction(async (tx) => {
    const assignment = await tx.get<Row>(
      `SELECT assignment.*, roster.user_id, role.department_id
         FROM worship_assignments assignment
         JOIN worship_roster_entries roster ON roster.id = assignment.roster_entry_id
         JOIN worship_duty_roles role ON role.id = assignment.duty_role_id
        WHERE assignment.id = ? FOR UPDATE`,
      [assignmentId],
    );
    if (!assignment || String(assignment.state) !== "published") {
      throw new WorshipDataError(
        "assignment_not_found",
        "The published assignment was not found.",
        404,
      );
    }
    if (String(assignment.user_id ?? "") !== actor.user.id) {
      throw new WorshipDataError(
        "forbidden",
        "Only the assigned member can request this change.",
        403,
      );
    }
    const pending = await tx.get<Row>(
      `SELECT id FROM worship_change_requests
        WHERE assignment_id = ? AND state = 'pending'`,
      [assignmentId],
    );
    if (pending) {
      throw new WorshipDataError(
        "change_request_exists",
        "A change request is already pending for this assignment.",
        409,
      );
    }
    const requestId = newId("wcrq");
    const now = new Date().toISOString();
    const encrypted = encryptWorshipPayload(
      { category },
      `change-request:${requestId}`,
    );
    const encryptedPrivateNote = privateNote
      ? encryptWorshipPayload(
          { privateNote },
          `change-request-private:${requestId}`,
        )
      : null;
    await tx.run(
      `INSERT INTO worship_change_requests
        (id, assignment_id, requested_by_user_id, state, category, workflow_state,
         encrypted_payload,
         encryption_iv, encryption_auth_tag, encryption_key_version,
         private_note_payload, private_note_iv, private_note_auth_tag,
         private_note_key_version,
         requested_at)
       VALUES (?, ?, ?, 'pending', ?, 'pending', ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        requestId,
        assignmentId,
        actor.user.id,
        category,
        encrypted.ciphertext,
        encrypted.iv,
        encrypted.authTag,
        encrypted.keyVersion,
        encryptedPrivateNote?.ciphertext ?? null,
        encryptedPrivateNote?.iv ?? null,
        encryptedPrivateNote?.authTag ?? null,
        encryptedPrivateNote?.keyVersion ?? null,
        now,
      ],
    );
    await tx.run(
      "UPDATE worship_assignments SET state = 'change_requested', updated_at = ? WHERE id = ?",
      [now, assignmentId],
    );
    await tx.run(
      `INSERT INTO worship_notifications
        (id, recipient_user_id, notification_type, service_id, assignment_id,
         actor_user_id, dedupe_key, push_state, push_not_before, created_at)
       SELECT 'wntf_' || md5(membership.user_id || ':' || ?),
              membership.user_id, 'department_change_request',
              assignment.service_id, ?, ?,
              'department-change-request:' || ? || ':' || membership.user_id,
              'queued', ?, ?
         FROM worship_department_memberships membership
         JOIN worship_assignments assignment ON assignment.id = ?
        WHERE membership.department_id = ?
          AND membership.membership_role = 'coordinator'
          AND membership.ended_at IS NULL
       ON CONFLICT(recipient_user_id, dedupe_key) DO NOTHING`,
      [requestId, assignmentId, actor.user.id, requestId, now, now, assignmentId, assignment.department_id],
    );
    await audit(tx, {
      actorUserId: actor.user.id,
      departmentId: String(assignment.department_id),
      action: "assignment_change_requested",
      resourceType: "change_request",
      resourceId: requestId,
      after: { assignmentId, category, privateNoteProvided: privateNote !== null },
    });
    await incrementWorshipUsage(tx, "change_requests");
    return { id: requestId, assignmentId, state: "pending", requestedAt: now };
  });
}

export async function approveWorshipChangeRequest(
  actor: PartnerActor,
  requestId: string,
  input: Record<string, unknown>,
  db: PartnerSql = getPartnerDb(),
) {
  id(requestId, "change request");
  const replacementAssignmentId = id(
    input.replacementAssignmentId,
    "replacement assignment",
  );
  const expectedRosterEntryId = id(
    input.expectedRosterEntryId,
    "expected replacement member",
  );
  return db.transaction(async (tx) => {
    const request = await tx.get<Row>(
      `SELECT change_request.*, role.department_id,
              assignment.service_id AS original_service_id,
              assignment.duty_role_id AS original_duty_role_id,
              assignment.position AS original_position
         FROM worship_change_requests change_request
         JOIN worship_assignments assignment
           ON assignment.id = change_request.assignment_id
         JOIN worship_duty_roles role ON role.id = assignment.duty_role_id
        WHERE change_request.id = ? FOR UPDATE`,
      [requestId],
    );
    if (!request || String(request.state) !== "pending") {
      throw new WorshipDataError(
        "change_request_not_found",
        "The pending change request was not found.",
        404,
      );
    }
    const departmentId = String(request.department_id);
    await requireCoordinator(actor, departmentId, tx);
    await lockDepartmentScheduling(tx, departmentId);
    const replacement = await tx.get<Row>(
      `SELECT id, service_id, duty_role_id, roster_entry_id, position, state
         FROM worship_assignments WHERE id = ? FOR UPDATE`,
      [replacementAssignmentId],
    );
    if (
      !replacement ||
      String(replacement.id) === String(request.assignment_id) ||
      String(replacement.service_id) !== String(request.original_service_id) ||
      String(replacement.duty_role_id) !== String(request.original_duty_role_id) ||
      Number(replacement.position) !== Number(request.original_position) ||
      String(replacement.roster_entry_id) !== expectedRosterEntryId ||
      ["replaced", "cancelled"].includes(String(replacement.state))
    ) {
      throw new WorshipDataError(
        "replacement_required",
        "The replacement draft changed after it was selected. Review the member and try again.",
        409,
      );
    }
    const now = new Date().toISOString();
    await tx.run(
      `UPDATE worship_change_requests
          SET state = 'approved', workflow_state = 'replacement_prepared',
              replacement_assignment_id = ?,
              replacement_prepared_by_user_id = ?, replacement_prepared_at = ?,
              member_visible_reason = 'replacement_being_arranged',
              reviewed_by_user_id = ?, reviewed_at = ?
        WHERE id = ?`,
      [
        replacementAssignmentId,
        actor.user.id,
        now,
        actor.user.id,
        now,
        requestId,
      ],
    );
    await tx.run(
      `UPDATE worship_assignments
          SET replaced_by_assignment_id = ?, updated_by_user_id = ?,
              updated_at = ?
        WHERE id = ? AND state = 'change_requested'`,
      [
        replacementAssignmentId,
        actor.user.id,
        now,
        String(request.assignment_id),
      ],
    );
    await tx.run(
      `UPDATE worship_services
          SET state = 'changed', version = version + 1, updated_at = ?
        WHERE id = (
          SELECT service_id FROM worship_assignments WHERE id = ?
        )`,
      [now, replacementAssignmentId],
    );
    await tx.run(
      `INSERT INTO worship_notifications
        (id, recipient_user_id, notification_type, service_id, assignment_id,
         actor_user_id, dedupe_key, push_state, push_not_before, created_at)
       VALUES (?, ?, 'change_request_update', ?, ?, ?, ?, 'queued', ?, ?)
       ON CONFLICT(recipient_user_id, dedupe_key) DO NOTHING`,
      [
        newId("wntf"),
        request.requested_by_user_id,
        request.original_service_id,
        request.assignment_id,
        actor.user.id,
        `change-request-prepared:${requestId}`,
        now,
        now,
      ],
    );
    await audit(tx, {
      actorUserId: actor.user.id,
      departmentId,
      action: "assignment_change_approved",
      resourceType: "change_request",
      resourceId: requestId,
      after: {
        assignmentId: request.assignment_id,
        replacementAssignmentId,
        requiresRepublish: true,
      },
    });
    return {
      id: requestId,
      state: "approved",
      replacementAssignmentId,
      requiresRepublish: true,
    };
  });
}

export async function listWorshipChangeRequests(
  actor: PartnerActor,
  departmentId: string,
  db: PartnerSql = getPartnerDb(),
) {
  id(departmentId, "department");
  await requireCoordinator(actor, departmentId, db);
  const rows = await db.all<Row>(
    `SELECT request.*, assignment.service_id, assignment.duty_role_id,
            assignment.position, service.service_date, service.local_start_time,
            role.name AS role_name, roster.display_name AS member_display_name
       FROM worship_change_requests request
       JOIN worship_assignments assignment ON assignment.id = request.assignment_id
       JOIN worship_duty_roles role ON role.id = assignment.duty_role_id
       JOIN worship_services service ON service.id = assignment.service_id
       JOIN worship_roster_entries roster ON roster.id = assignment.roster_entry_id
      WHERE role.department_id = ?
      ORDER BY CASE WHEN request.state = 'pending' THEN 0 ELSE 1 END,
               request.requested_at DESC
      LIMIT 250`,
    [departmentId],
  );
  return rows.map((row) => ({
    id: String(row.id),
    assignmentId: String(row.assignment_id),
    replacementAssignmentId: row.replacement_assignment_id
      ? String(row.replacement_assignment_id)
      : null,
    state: String(row.state),
    category: String(row.category ?? "other"),
    reason: String(row.category ?? "other").replaceAll("_", " "),
    privateNoteAvailable: Boolean(row.private_note_payload),
    workflowState: String(row.workflow_state ?? row.state),
    claimedByUserId: row.claimed_by_user_id ? String(row.claimed_by_user_id) : null,
    claimedAt: row.claimed_at ? iso(row.claimed_at) : null,
    claimExpiresAt: row.claim_expires_at ? iso(row.claim_expires_at) : null,
    claimExpired: row.claim_expires_at
      ? new Date(String(row.claim_expires_at)).getTime() <= Date.now()
      : false,
    replacementPreparedAt: row.replacement_prepared_at
      ? iso(row.replacement_prepared_at)
      : null,
    memberDisplayName: String(row.member_display_name),
    serviceId: String(row.service_id),
    serviceDate: dateOnly(row.service_date),
    localStartTime: String(row.local_start_time),
    dutyRoleId: String(row.duty_role_id),
    roleName: String(row.role_name),
    position: Number(row.position),
    requestedAt: iso(row.requested_at),
    reviewedAt: row.reviewed_at ? iso(row.reviewed_at) : null,
  }));
}

export async function claimWorshipChangeRequest(
  actor: PartnerActor,
  requestId: string,
  db: PartnerSql = getPartnerDb(),
) {
  id(requestId, "change request");
  return db.transaction(async (tx) => {
    const request = await tx.get<Row>(
      `SELECT request.*, role.department_id
         FROM worship_change_requests request
         JOIN worship_assignments assignment ON assignment.id = request.assignment_id
         JOIN worship_duty_roles role ON role.id = assignment.duty_role_id
        WHERE request.id = ? FOR UPDATE`,
      [requestId],
    );
    if (!request || !["pending", "claimed"].includes(String(request.workflow_state))) {
      throw new WorshipDataError("change_request_not_claimable", "This request no longer needs a claim.", 409);
    }
    const departmentId = String(request.department_id);
    await requireCoordinator(actor, departmentId, tx);
    const now = new Date();
    const claimedAt = now.toISOString();
    const claimExpiresAt = new Date(now.getTime() + 24 * 60 * 60_000).toISOString();
    const priorOwner = request.claimed_by_user_id ? String(request.claimed_by_user_id) : null;
    await tx.run(
      `UPDATE worship_change_requests
          SET workflow_state = 'claimed', claimed_by_user_id = ?,
              claimed_at = ?, claim_expires_at = ?
        WHERE id = ?`,
      [actor.user.id, claimedAt, claimExpiresAt, requestId],
    );
    await audit(tx, {
      actorUserId: actor.user.id,
      departmentId,
      action: priorOwner && priorOwner !== actor.user.id
        ? "change_request_claim_taken_over"
        : "change_request_claimed",
      resourceType: "change_request",
      resourceId: requestId,
      before: { claimedByUserId: priorOwner },
      after: { claimedByUserId: actor.user.id, claimExpiresAt },
    });
    return { id: requestId, claimedByUserId: actor.user.id, claimedAt, claimExpiresAt };
  });
}

export async function declineWorshipChangeRequest(
  actor: PartnerActor,
  requestId: string,
  input: Record<string, unknown> = {},
  db: PartnerSql = getPartnerDb(),
) {
  id(requestId, "change request");
  const memberVisibleNote = optionalText(
    input.memberVisibleNote,
    "Member-visible note",
    500,
  );
  const memberVisibleReason = String(input.memberVisibleReason ?? "request_not_approved");
  if (!["request_not_approved", "please_contact_coordinator"].includes(memberVisibleReason)) {
    throw new WorshipDataError("invalid_request", "Choose a valid member-visible decline reason.", 400);
  }
  return db.transaction(async (tx) => {
    const request = await tx.get<Row>(
      `SELECT request.*, role.department_id,
              assignment.replaced_by_assignment_id
         FROM worship_change_requests request
         JOIN worship_assignments assignment ON assignment.id = request.assignment_id
         JOIN worship_duty_roles role ON role.id = assignment.duty_role_id
        WHERE request.id = ? FOR UPDATE`,
      [requestId],
    );
    if (!request || String(request.state) !== "pending") {
      throw new WorshipDataError(
        "change_request_not_found",
        "The pending change request was not found.",
        404,
      );
    }
    const departmentId = String(request.department_id);
    await requireCoordinator(actor, departmentId, tx);
    const now = new Date().toISOString();
    await tx.run(
      `UPDATE worship_change_requests
          SET state = 'declined', workflow_state = 'declined',
              member_visible_reason = ?,
              member_visible_note = ?,
              reviewed_by_user_id = ?, reviewed_at = ?
        WHERE id = ?`,
      [memberVisibleReason, memberVisibleNote, actor.user.id, now, requestId],
    );
    await tx.run(
      `UPDATE worship_assignments
          SET state = 'published', replaced_by_assignment_id = NULL,
              updated_by_user_id = ?, updated_at = ?
        WHERE id = ? AND state = 'change_requested'`,
      [actor.user.id, now, request.assignment_id],
    );
    if (request.replaced_by_assignment_id) {
      await tx.run(
        `UPDATE worship_assignments
            SET state = 'cancelled', updated_by_user_id = ?, updated_at = ?
          WHERE id = ? AND state = 'draft'`,
        [
          actor.user.id,
          now,
          request.replaced_by_assignment_id,
        ],
      );
    }
    await tx.run(
      `INSERT INTO worship_notifications
        (id, recipient_user_id, notification_type, assignment_id,
         actor_user_id, dedupe_key, push_state, push_not_before, created_at)
       VALUES (?, ?, 'change_request_update', ?, ?, ?, 'queued', ?, ?)
       ON CONFLICT(recipient_user_id, dedupe_key) DO NOTHING`,
      [
        newId("wntf"),
        request.requested_by_user_id,
        request.assignment_id,
        actor.user.id,
        `change-request-declined:${requestId}`,
        now,
        now,
      ],
    );
    await audit(tx, {
      actorUserId: actor.user.id,
      departmentId,
      action: "assignment_change_declined",
      resourceType: "change_request",
      resourceId: requestId,
      after: {
        assignmentId: request.assignment_id,
        state: "declined",
        memberVisibleReason,
        memberVisibleNoteProvided: memberVisibleNote !== null,
      },
    });
    return { id: requestId, state: "declined" };
  });
}

export async function cancelWorshipChangeRequest(
  actor: PartnerActor,
  requestId: string,
  db: PartnerSql = getPartnerDb(),
) {
  id(requestId, "change request");
  return db.transaction(async (tx) => {
    const request = await tx.get<Row>(
      `SELECT request.*, roster.user_id, role.department_id,
              assignment.replaced_by_assignment_id
         FROM worship_change_requests request
         JOIN worship_assignments assignment ON assignment.id = request.assignment_id
         JOIN worship_roster_entries roster ON roster.id = assignment.roster_entry_id
         JOIN worship_duty_roles role ON role.id = assignment.duty_role_id
        WHERE request.id = ? FOR UPDATE`,
      [requestId],
    );
    if (
      !request ||
      String(request.state) !== "pending" ||
      String(request.requested_by_user_id) !== actor.user.id ||
      String(request.user_id ?? "") !== actor.user.id
    ) {
      throw new WorshipDataError(
        "change_request_not_found",
        "The pending change request was not found.",
        404,
      );
    }
    const now = new Date().toISOString();
    await tx.run(
      `UPDATE worship_change_requests
          SET state = 'cancelled', workflow_state = 'cancelled',
              member_visible_reason = 'request_cancelled', reviewed_at = ?
        WHERE id = ?`,
      [now, requestId],
    );
    await tx.run(
      `UPDATE worship_assignments
          SET state = 'published', replaced_by_assignment_id = NULL,
              updated_by_user_id = ?, updated_at = ?
        WHERE id = ? AND state = 'change_requested'`,
      [actor.user.id, now, request.assignment_id],
    );
    if (request.replaced_by_assignment_id) {
      await tx.run(
        `UPDATE worship_assignments
            SET state = 'cancelled', updated_by_user_id = ?, updated_at = ?
          WHERE id = ? AND state = 'draft'`,
        [
          actor.user.id,
          now,
          request.replaced_by_assignment_id,
        ],
      );
    }
    await audit(tx, {
      actorUserId: actor.user.id,
      departmentId: String(request.department_id),
      action: "assignment_change_cancelled",
      resourceType: "change_request",
      resourceId: requestId,
      after: { assignmentId: request.assignment_id, state: "cancelled" },
    });
    return { id: requestId, state: "cancelled" };
  });
}
