import { createHash } from "node:crypto";
import { newId } from "@/lib/partner/crypto";
import { getPartnerDb, type PartnerSql } from "@/lib/partner/db";
import type { PartnerActor } from "@/lib/partner/types";
import type { WorshipGoogleSheetsGateway } from "../google-sheets";
import { validateWorshipSheetOwnedPatch, type WorshipSheetCellPatch } from "../sheet-contract";
import {
  applyDepartmentOwnedWorshipSheetPatch,
  readCanonicalWorshipSheet,
  WorshipSheetSyncError,
  type CanonicalWorshipSheetSnapshot,
} from "../sheet-sync";
import { WorshipDataError } from "../types";
import {
  type Row,
  audit,
  confirmedRoster,
  dateOnly,
  defaultGateway,
  id,
  lockDepartmentScheduling,
  requireCoordinator,
  scheduleSheetTitle,
  text,
} from "./shared";

async function publishManifest(
  db: PartnerSql,
  departmentId: string,
  snapshot: CanonicalWorshipSheetSnapshot,
) {
  const pending = await db.all<Row>(
    `SELECT assignment.id, assignment.service_id, assignment.state
       FROM worship_assignments assignment
       JOIN worship_duty_roles role ON role.id = assignment.duty_role_id
      WHERE role.department_id = ?
        AND (
          assignment.state = 'draft'
          OR (
            assignment.state = 'cancelled'
            AND assignment.publish_batch_id IS NULL
          )
        )
      ORDER BY assignment.updated_at, assignment.id`,
    [departmentId],
  );
  if (!pending.length) {
    throw new WorshipDataError(
      "nothing_to_publish",
      "There are no unpublished assignments in this department.",
      409,
    );
  }
  const unresolved = await db.get<Row>(
    `SELECT change_request.id
       FROM worship_change_requests change_request
       JOIN worship_assignments assignment
         ON assignment.id = change_request.assignment_id
       JOIN worship_duty_roles role ON role.id = assignment.duty_role_id
      WHERE role.department_id = ?
        AND change_request.state = 'pending'
      LIMIT 1`,
    [departmentId],
  );
  if (unresolved) {
    throw new WorshipDataError(
      "pending_change_request",
      "Save and approve or decline pending duty changes before publishing.",
      409,
    );
  }
  const serviceIds = [
    ...new Set(pending.map((assignment) => String(assignment.service_id))),
  ];
  const roles = await db.all<Row>(
    `SELECT id, sheet_column_key, positions_per_service
       FROM worship_duty_roles
      WHERE department_id = ? AND archived_at IS NULL
      ORDER BY sort_order, name, id`,
    [departmentId],
  );
  const services = await db.all<Row>(
    `SELECT id, sheet_row_key, service_date, name, local_start_time
       FROM worship_services
      WHERE id = ANY(?::TEXT[])`,
    [serviceIds],
  );
  const assignments = await db.all<Row>(
    `SELECT assignment.id, assignment.service_id, assignment.duty_role_id,
            assignment.roster_entry_id, assignment.position,
            assignment.state, roster.id AS roster_entry_id,
            roster.display_name, roster.user_id
       FROM worship_assignments assignment
       JOIN worship_duty_roles role ON role.id = assignment.duty_role_id
       JOIN worship_roster_entries roster ON roster.id = assignment.roster_entry_id
      WHERE role.department_id = ?
        AND assignment.service_id = ANY(?::TEXT[])
        AND (
          assignment.state IN ('draft', 'published', 'change_requested')
          OR (
            assignment.state = 'cancelled'
            AND assignment.publish_batch_id IS NULL
          )
        )
        AND NOT (
          assignment.state = 'change_requested'
          AND assignment.replaced_by_assignment_id IS NOT NULL
        )
      ORDER BY assignment.service_id, role.sort_order, assignment.position`,
    [departmentId, serviceIds],
  );
  const grouped = new Map<
    string,
    { rowKey: string; columnKey: string; names: string[]; assignmentIds: string[] }
  >();
  const serviceById = new Map(
    services.map((service) => [String(service.id), service]),
  );
  for (const serviceId of serviceIds) {
    const service = serviceById.get(serviceId);
    const rowKey = service?.sheet_row_key
      ? String(service.sheet_row_key)
      : "";
    if (!rowKey || !snapshot.rowNumberByKey.has(rowKey)) {
      throw new WorshipDataError(
        "sheet_service_missing",
        "A service draft is not yet linked to a row in the master Sheet.",
        409,
      );
    }
    for (const role of roles) {
      const dutyRoleId = String(role.id);
      const columnKey = String(role.sheet_column_key);
      const matching = assignments.filter(
        (assignment) =>
          String(assignment.service_id) === serviceId &&
          String(assignment.duty_role_id) === dutyRoleId &&
          String(assignment.state) !== "cancelled",
      );
      grouped.set(`${rowKey}|${columnKey}`, {
        rowKey,
        columnKey,
        names: matching.map((assignment) => String(assignment.display_name)),
        assignmentIds: matching.map((assignment) => String(assignment.id)),
      });
    }
  }
  const changes: WorshipSheetCellPatch[] = [...grouped.values()].map((entry) => ({
    rowKey: entry.rowKey,
    columnKey: entry.columnKey,
    value: entry.names.join(" / "),
  }));
  const activeAssignments = assignments.filter(
    (assignment) => String(assignment.state) !== "cancelled",
  );
  const requiredSlotCount = roles.reduce(
    (total, role) => total + Number(role.positions_per_service ?? 1),
    0,
  );
  const gapCount = serviceIds.reduce((total, serviceId) =>
    total + Math.max(
      0,
      requiredSlotCount - activeAssignments.filter(
        (assignment) => String(assignment.service_id) === serviceId,
      ).length,
    ), 0);
  const unlinkedAssignees = [...new Map(
    activeAssignments
      .filter((assignment) => !assignment.user_id)
      .map((assignment) => [String(assignment.roster_entry_id), {
        rosterEntryId: String(assignment.roster_entry_id),
        displayName: String(assignment.display_name),
      }]),
  ).values()];
  const unlinkedCount = unlinkedAssignees.length;
  return {
    assignments,
    expectedAssignmentFacts: assignments.map((assignment) => ({
      id: String(assignment.id),
      serviceId: String(assignment.service_id),
      dutyRoleId: String(assignment.duty_role_id),
      rosterEntryId: String(assignment.roster_entry_id),
      position: Number(assignment.position),
      state: String(assignment.state),
    })),
    changes,
    previewFacts: [
      ...assignments.map((assignment) => ({
        id: String(assignment.id),
        serviceId: String(assignment.service_id),
        dutyRoleId: String(assignment.duty_role_id),
        rosterEntryId: String(assignment.roster_entry_id),
        position: Number(assignment.position),
        state: String(assignment.state),
      })),
      ...changes.map((change) => ({ ...change })),
    ],
    assignmentIds: pending.map((row) => String(row.id)),
    draftAssignmentIds: pending
      .filter((row) => String(row.state) === "draft")
      .map((row) => String(row.id)),
    cancelledAssignmentIds: pending
      .filter((row) => String(row.state) === "cancelled")
      .map((row) => String(row.id)),
    serviceIds,
    affectedServices: services
      .map((service) => ({
        id: String(service.id),
        serviceDate: dateOnly(service.service_date),
        name: String(service.name),
        localStartTime: String(service.local_start_time),
      }))
      .sort((left, right) => left.serviceDate.localeCompare(right.serviceDate)),
    gapCount,
    unlinkedCount,
    unlinkedAssignees,
  };
}

export async function previewWorshipPublish(
  actor: PartnerActor,
  departmentId: string,
  options: {
    db?: PartnerSql;
    gateway?: WorshipGoogleSheetsGateway;
  } = {},
) {
  const db = options.db ?? getPartnerDb();
  await requireCoordinator(actor, departmentId, db);
  await confirmedRoster(db, actor.user.id, departmentId);
  const snapshot = await readCanonicalWorshipSheet({
    gateway: options.gateway ?? defaultGateway(),
    scheduleSheetTitle: scheduleSheetTitle(),
  });
  const manifest = await publishManifest(db, departmentId, snapshot);
  const ownedColumnKeys = snapshot.roles
    .filter(
      (role) =>
        role.departmentId === departmentId && role.status === "active",
    )
    .map((role) => role.columnKey);
  const validation = validateWorshipSheetOwnedPatch({
    contract: snapshot.contract,
    currentRevision: snapshot.revision,
    ownedColumnKeys,
    knownRowKeys: [...snapshot.rowNumberByKey.keys()],
    patch: { baseRevision: snapshot.revision, changes: manifest.changes },
  });
  if (!validation.valid) {
    throw new WorshipDataError(
      "invalid_publish_patch",
      validation.errors[0]?.message ?? "The Sheet update is invalid.",
      409,
    );
  }
  return {
    departmentId,
    expectedRevision: snapshot.revision,
    assignmentCount: manifest.assignmentIds.length,
    serviceCount: manifest.serviceIds.length,
    affectedServices: manifest.affectedServices,
    gapCount: manifest.gapCount,
    unlinkedCount: manifest.unlinkedCount,
    unlinkedAssignees: manifest.unlinkedAssignees,
    warningsRequireAcknowledgement: manifest.gapCount > 0 || manifest.unlinkedCount > 0,
    changes: validation.normalizedChanges,
    previewToken: publishPreviewToken(
      departmentId,
      snapshot.revision,
      manifest.previewFacts,
    ),
  };
}

export async function publishWorshipDepartment(
  actor: PartnerActor,
  input: Record<string, unknown>,
  options: {
    db?: PartnerSql;
    gateway?: WorshipGoogleSheetsGateway;
  } = {},
) {
  const db = options.db ?? getPartnerDb();
  const departmentId = id(input.departmentId, "department");
  const expectedRevision = text(
    input.expectedRevision,
    "Expected Sheet revision",
    10,
    100,
  );
  const reviewedPreviewToken = text(
    input.previewToken,
    "Reviewed publish preview",
    20,
    200,
  );
  await requireCoordinator(actor, departmentId, db);
  await confirmedRoster(db, actor.user.id, departmentId);
  const gateway = options.gateway ?? defaultGateway();
  const snapshot = await readCanonicalWorshipSheet({
    gateway,
    scheduleSheetTitle: scheduleSheetTitle(),
  });
  if (snapshot.revision !== expectedRevision) {
    throw new WorshipDataError(
      "sheet_revision_conflict",
      "The Sheet changed. Refresh this draft before publishing.",
      409,
    );
  }
  const manifest = await publishManifest(db, departmentId, snapshot);
  if (
    (manifest.gapCount > 0 || manifest.unlinkedCount > 0) &&
    input.warningAcknowledged !== true
  ) {
    throw new WorshipDataError(
      "publish_warning_not_acknowledged",
      "Review and acknowledge the open duties and unlinked roster names before publishing.",
      409,
    );
  }
  const ownedColumnKeys = snapshot.roles
    .filter(
      (role) =>
        role.departmentId === departmentId && role.status === "active",
    )
    .map((role) => role.columnKey);
  const validation = validateWorshipSheetOwnedPatch({
    contract: snapshot.contract,
    currentRevision: snapshot.revision,
    ownedColumnKeys,
    knownRowKeys: [...snapshot.rowNumberByKey.keys()],
    patch: { baseRevision: expectedRevision, changes: manifest.changes },
  });
  if (!validation.valid) {
    throw new WorshipDataError(
      "invalid_publish_patch",
      validation.errors[0]?.message ?? "The Sheet update is invalid.",
      409,
    );
  }
  const currentPreviewToken = publishPreviewToken(
    departmentId,
    expectedRevision,
    manifest.previewFacts,
  );
  if (currentPreviewToken !== reviewedPreviewToken) {
    throw new WorshipDataError(
      "publish_preview_stale",
      "An assignment changed after review. Refresh the publish preview.",
      409,
    );
  }
  const batchId = newId("wpub");
  const requestedAt = new Date().toISOString();
  await db.transaction(async (tx) => {
    await confirmedRoster(tx, actor.user.id, departmentId);
    await tx.run(
      `INSERT INTO worship_publish_batches
        (id, department_id, state, expected_sheet_revision, write_manifest,
         requested_by_user_id, requested_at)
       VALUES (?, ?, 'writing', ?, ?::JSONB, ?, ?)`,
      [
        batchId,
        departmentId,
        expectedRevision,
        JSON.stringify({
          previewToken: reviewedPreviewToken,
          assignmentIds: manifest.assignmentIds,
          serviceIds: manifest.serviceIds,
          changes: validation.normalizedChanges,
        }),
        actor.user.id,
        requestedAt,
      ],
    );
  });
  let verifiedWrite:
    | Awaited<ReturnType<typeof applyDepartmentOwnedWorshipSheetPatch>>
    | undefined;
  try {
    const appliedWrite = await applyDepartmentOwnedWorshipSheetPatch({
      gateway,
      scheduleSheetTitle: scheduleSheetTitle(),
      departmentId,
      patch: {
        baseRevision: expectedRevision,
        changes: validation.normalizedChanges,
      },
    });
    verifiedWrite = appliedWrite;
    // Read back outside the transaction. This is a Google Sheets HTTP round
    // trip, and the verification transaction holds the process-wide database
    // lock for its whole body under a hard deadline — spending that budget
    // waiting on Google would recycle the shared client for every other request
    // on the instance.
    //
    // Be honest about what that costs. This snapshot can be up to a full
    // transaction deadline stale by the time the transaction below commits,
    // because `lockDepartmentScheduling` may wait out a concurrent publisher on
    // the same department, and nothing reconciles a verified batch's
    // `observed_sheet_revision` afterwards. The consequence is bounded rather
    // than eliminated: any Sheet writer that landed in that window had to
    // validate its own `baseRevision` against a Sheet state that already
    // included our applied write, or `sheet-sync` would have refused it as
    // `stale_revision`. So a stale read-back can record an outdated observed
    // revision on the batch, but it cannot let an unverified write pass as
    // verified.
    const finalSheetSnapshot = await readCanonicalWorshipSheet({
      gateway,
      scheduleSheetTitle: scheduleSheetTitle(),
    });
    const verifiedAt = new Date().toISOString();
    await db.transaction(async (tx) => {
      await lockDepartmentScheduling(tx, departmentId);
      await confirmedRoster(tx, actor.user.id, departmentId);
      const finalSheetMatches =
        finalSheetSnapshot.revision === appliedWrite.observedRevision &&
        validation.normalizedChanges.every((change) => {
          const observed = finalSheetSnapshot.rows.find(
            (row) => row.rowKey === change.rowKey,
          )?.values[change.columnKey];
          return String(observed ?? "") === String(change.value ?? "");
        });
      if (!finalSheetMatches) {
        throw new WorshipDataError(
          "sheet_revision_conflict",
          "The Sheet changed while publishing. Refresh before trying again.",
          409,
        );
      }
      const lockedAssignments = await tx.all<Row>(
        `SELECT assignment.id, assignment.service_id,
                assignment.duty_role_id, assignment.roster_entry_id,
                assignment.position, assignment.state
           FROM worship_assignments assignment
           JOIN worship_duty_roles role ON role.id = assignment.duty_role_id
          WHERE role.department_id = ?
            AND assignment.service_id = ANY(?::TEXT[])
            AND (
              assignment.state IN ('draft', 'published', 'change_requested')
              OR (
                assignment.state = 'cancelled'
                AND assignment.publish_batch_id IS NULL
              )
            )
            AND NOT (
              assignment.state = 'change_requested'
              AND assignment.replaced_by_assignment_id IS NOT NULL
            )
          ORDER BY assignment.id
          FOR UPDATE`,
        [departmentId, manifest.serviceIds],
      );
      const lockedFacts = lockedAssignments.map((assignment) => ({
        id: String(assignment.id),
        serviceId: String(assignment.service_id),
        dutyRoleId: String(assignment.duty_role_id),
        rosterEntryId: String(assignment.roster_entry_id),
        position: Number(assignment.position),
        state: String(assignment.state),
      })).sort((left, right) => left.id.localeCompare(right.id));
      const expectedFacts = [...manifest.expectedAssignmentFacts]
        .sort((left, right) => left.id.localeCompare(right.id));
      if (JSON.stringify(lockedFacts) !== JSON.stringify(expectedFacts)) {
        throw new WorshipDataError(
          "publish_manifest_conflict",
          "An assignment changed while publishing. Reconcile the Sheet before trying again.",
          409,
        );
      }
      const batch = await tx.get<Row>(
        `SELECT state FROM worship_publish_batches WHERE id = ? FOR UPDATE`,
        [batchId],
      );
      if (!batch || String(batch.state) !== "writing") {
        throw new WorshipDataError(
          "publish_batch_conflict",
          "This publish attempt is no longer active.",
          409,
        );
      }
      await tx.run(
        `UPDATE worship_publish_batches
            SET state = 'verified', observed_sheet_revision = ?,
                verified_by_user_id = ?, verified_at = ?,
                write_manifest = ?::JSONB
          WHERE id = ?`,
        [
          appliedWrite.observedRevision,
          actor.user.id,
          verifiedAt,
          JSON.stringify({
            assignmentCount: manifest.assignmentIds.length,
            serviceCount: manifest.serviceIds.length,
            changedCellCount: validation.normalizedChanges.length,
            previewToken: reviewedPreviewToken,
            expectedRevision,
            observedRevision: appliedWrite.observedRevision,
          }),
          batchId,
        ],
      );
      await tx.run(
        `UPDATE worship_assignments
            SET state = 'published', publish_batch_id = ?,
                updated_by_user_id = ?, updated_at = ?
          WHERE id = ANY(?::TEXT[]) AND state = 'draft'`,
        [batchId, actor.user.id, verifiedAt, manifest.draftAssignmentIds],
      );
      const replacementTargets = [
        ...manifest.draftAssignmentIds,
        ...manifest.cancelledAssignmentIds,
      ];
      await tx.run(
        `UPDATE worship_assignments original
            SET state = 'replaced', publish_batch_id = ?,
                updated_by_user_id = ?, updated_at = ?
          WHERE original.state = 'change_requested'
            AND original.replaced_by_assignment_id = ANY(?::TEXT[])`,
        [batchId, actor.user.id, verifiedAt, replacementTargets],
      );
      await tx.run(
        `UPDATE worship_song_plans plan
            SET presider_assignment_id = original.replaced_by_assignment_id,
                version = version + 1, updated_at = ?
           FROM worship_assignments original
          WHERE plan.presider_assignment_id = original.id
            AND original.state = 'replaced'
            AND original.replaced_by_assignment_id = ANY(?::TEXT[])`,
        [verifiedAt, manifest.draftAssignmentIds],
      );
      await tx.run(
        `INSERT INTO worship_notifications
          (id, recipient_user_id, notification_type, service_id,
           assignment_id, actor_user_id, dedupe_key, push_state,
           push_not_before, created_at)
         SELECT
           'wntf_' || md5(assignment.id || ':' || ?),
           roster.user_id,
           'assignment_published',
           assignment.service_id,
           assignment.id,
           ?,
           'assignment-published:' || assignment.id || ':' || ?,
           'queued',
           ?,
           ?
         FROM worship_assignments assignment
         JOIN worship_roster_entries roster
           ON roster.id = assignment.roster_entry_id
        WHERE assignment.id = ANY(?::TEXT[])
          AND roster.user_id IS NOT NULL
        ON CONFLICT (recipient_user_id, dedupe_key) DO NOTHING`,
        [
          batchId,
          actor.user.id,
          batchId,
          verifiedAt,
          verifiedAt,
          manifest.draftAssignmentIds,
        ],
      );
      await tx.run(
        `INSERT INTO worship_notifications
          (id, recipient_user_id, notification_type, service_id,
           assignment_id, actor_user_id, dedupe_key, push_state,
           push_not_before, created_at)
         SELECT
           'wntf_' || md5(assignment.id || ':cancelled:' || ?),
           roster.user_id,
           'assignment_changed',
           assignment.service_id,
           assignment.id,
           ?,
           'assignment-cancelled:' || assignment.id || ':' || ?,
           'queued',
           ?,
           ?
         FROM worship_assignments assignment
         JOIN worship_roster_entries roster
           ON roster.id = assignment.roster_entry_id
        WHERE assignment.id = ANY(?::TEXT[])
          AND assignment.state = 'cancelled'
          AND roster.user_id IS NOT NULL
        ON CONFLICT (recipient_user_id, dedupe_key) DO NOTHING`,
        [
          batchId,
          actor.user.id,
          batchId,
          verifiedAt,
          verifiedAt,
          manifest.cancelledAssignmentIds,
        ],
      );
      await tx.run(
        `UPDATE worship_assignments
            SET publish_batch_id = ?, updated_by_user_id = ?, updated_at = ?
          WHERE id = ANY(?::TEXT[]) AND state = 'cancelled'`,
        [
          batchId,
          actor.user.id,
          verifiedAt,
          manifest.cancelledAssignmentIds,
        ],
      );
      await tx.run(
        `UPDATE worship_services
            SET state = 'published', sheet_revision = ?,
                published_at = ?, published_by_user_id = ?, updated_at = ?
          WHERE id = ANY(?::TEXT[])`,
        [
          appliedWrite.observedRevision,
          verifiedAt,
          actor.user.id,
          verifiedAt,
          manifest.serviceIds,
        ],
      );
      const resolvedRequests = manifest.draftAssignmentIds.length
        ? await tx.all<Row>(
            `UPDATE worship_change_requests request
                SET workflow_state = 'resolved', resolved_publish_batch_id = ?,
                    member_visible_reason = 'replacement_published',
                    reviewed_at = COALESCE(request.reviewed_at, ?)
              WHERE request.workflow_state = 'replacement_prepared'
                AND request.replacement_assignment_id = ANY(?::TEXT[])
              RETURNING request.id, request.assignment_id,
                        request.requested_by_user_id`,
            [batchId, verifiedAt, manifest.draftAssignmentIds],
          )
        : [];
      for (const request of resolvedRequests) {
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
            `change-request-resolved:${String(request.id)}:${batchId}`,
            verifiedAt,
            verifiedAt,
          ],
        );
      }
      await audit(tx, {
        actorUserId: actor.user.id,
        departmentId,
        action: "department_schedule_published",
        resourceType: "publish_batch",
        resourceId: batchId,
        after: {
          assignmentIds: manifest.assignmentIds,
          serviceIds: manifest.serviceIds,
          expectedRevision,
          observedRevision: appliedWrite.observedRevision,
          resolvedChangeRequestIds: resolvedRequests.map((request) => String(request.id)),
        },
      });
    });
    return {
      batchId,
      state: "verified",
      publishedAssignmentCount: manifest.assignmentIds.length,
      observedRevision: appliedWrite.observedRevision,
    };
  } catch (error) {
    let compensationVerified = false;
    if (verifiedWrite) {
      const reverseChanges = validation.normalizedChanges.map((change) => ({
        rowKey: change.rowKey,
        columnKey: change.columnKey,
        value:
          snapshot.rows.find((row) => row.rowKey === change.rowKey)?.values[
            change.columnKey
          ] ?? "",
      }));
      try {
        await applyDepartmentOwnedWorshipSheetPatch({
          gateway,
          scheduleSheetTitle: scheduleSheetTitle(),
          departmentId,
          patch: {
            baseRevision: verifiedWrite.observedRevision,
            changes: reverseChanges,
          },
        });
        compensationVerified = true;
      } catch {
        compensationVerified = false;
      }
    }
    const rollbackVerified =
      compensationVerified ||
      error instanceof WorshipSheetSyncError &&
      error.code === "write_failed_rolled_back";
    const stale =
      error instanceof WorshipSheetSyncError &&
      error.code === "stale_revision";
    await db.run(
      `UPDATE worship_publish_batches
          SET state = 'failed', error_code = ?, error_detail = ?
        WHERE id = ?`,
      [
        rollbackVerified
          ? verifiedWrite
            ? "post_write_failed_rolled_back"
            : "write_failed_rolled_back"
          : "write_failed_recovery_needed",
        error instanceof Error ? error.name.slice(0, 1000) : "UnknownError",
        batchId,
      ],
    );
    if (stale) {
      throw new WorshipDataError(
        "sheet_revision_conflict",
        "The Sheet changed. Refresh this draft before publishing.",
        409,
      );
    }
    throw new WorshipDataError(
      rollbackVerified
        ? "sheet_publish_failed"
        : "sheet_publish_recovery_needed",
      rollbackVerified
        ? "Publishing failed and the Sheet was restored. Refresh and try again."
        : "Publishing could not be verified. An administrator must compare the app and Sheet.",
      503,
    );
  }
}

export function publishPreviewToken(
  departmentId: string,
  expectedRevision: string,
  reviewedFacts: readonly unknown[],
): string {
  const canonicalFacts = reviewedFacts
    .map((fact) => JSON.stringify(fact))
    .sort();
  return createHash("sha256")
    .update(
      JSON.stringify({
        departmentId,
        expectedRevision,
        reviewedFacts: canonicalFacts,
      }),
    )
    .digest("base64url");
}
