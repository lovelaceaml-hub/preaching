import { createHash } from "node:crypto";
import { getPartnerDb, type PartnerSql } from "@/lib/partner/db";
import type { PartnerActor } from "@/lib/partner/types";
import { WorshipGoogleSheetsGateway } from "../google-sheets";
import { lasVegasDate } from "../service-calendar";
import { type WorshipSheetCellPatch } from "../sheet-contract";
import {
  applyDepartmentOwnedWorshipSheetPatch,
  readCanonicalWorshipSheet,
  type CanonicalWorshipSheetSnapshot,
} from "../sheet-sync";
import { WorshipDataError } from "../types";
import {
  type Row,
  text,
  id,
  truthy,
  dateOnly,
  audit,
  requireAdmin,
  defaultGateway,
  scheduleSheetTitle,
} from "./shared";

async function rosterMergeManifest(
  db: PartnerSql,
  survivorId: string,
  duplicateId: string,
  snapshot: CanonicalWorshipSheetSnapshot,
  /**
   * The Las Vegas date that separates past duties from future ones. It feeds
   * the preview token, so a caller that computes the manifest more than once
   * must pass the same value both times: a merge running across Las Vegas
   * midnight would otherwise reclassify a same-day duty between the two and
   * fail its own revalidation.
   */
  referenceDate: string = lasVegasDate(new Date()),
) {
  const entries = await db.all<Row>(
    `SELECT id, department_id, display_name, user_id, active, archived_at
       FROM worship_roster_entries
      WHERE id = ANY(?::TEXT[])
      ORDER BY id`,
    [[survivorId, duplicateId]],
  );
  const survivor = entries.find((entry) => String(entry.id) === survivorId);
  const duplicate = entries.find((entry) => String(entry.id) === duplicateId);
  if (!survivor || !duplicate || survivorId === duplicateId) {
    throw new WorshipDataError("merge_entries_not_found", "Choose two different roster entries.", 404);
  }
  if (
    String(survivor.department_id) !== String(duplicate.department_id) ||
    !truthy(survivor.active) || !truthy(duplicate.active) ||
    survivor.archived_at || duplicate.archived_at
  ) {
    throw new WorshipDataError(
      "merge_scope_mismatch",
      "Roster entries must be active and belong to the same department.",
      409,
    );
  }
  if (
    survivor.user_id && duplicate.user_id &&
    String(survivor.user_id) !== String(duplicate.user_id)
  ) {
    throw new WorshipDataError(
      "merge_account_conflict",
      "These entries are linked to different accounts and cannot be merged.",
      409,
    );
  }
  const departmentId = String(survivor.department_id);
  const assignmentRows = await db.all<Row>(
    `SELECT assignment.id, assignment.roster_entry_id, assignment.service_id,
            assignment.duty_role_id, assignment.position, assignment.state,
            service.service_date, service.name AS service_name,
            service.sheet_row_key, role.sheet_column_key,
            roster.display_name
       FROM worship_assignments assignment
       JOIN worship_services service ON service.id = assignment.service_id
       JOIN worship_duty_roles role ON role.id = assignment.duty_role_id
       JOIN worship_roster_entries roster ON roster.id = assignment.roster_entry_id
      WHERE role.department_id = ?
        AND (
          assignment.roster_entry_id = ANY(?::TEXT[])
          OR (assignment.service_id, assignment.duty_role_id) IN (
            SELECT affected.service_id, affected.duty_role_id
              FROM worship_assignments affected
             WHERE affected.roster_entry_id = ?
               AND affected.state NOT IN ('replaced', 'cancelled')
          )
        )
      ORDER BY service.service_date, service.local_start_time,
               role.sort_order, assignment.position, assignment.id`,
    [departmentId, [survivorId, duplicateId], duplicateId],
  );
  const affectedKeys = new Set(
    assignmentRows
      .filter((row) => String(row.roster_entry_id) === duplicateId &&
        !["replaced", "cancelled"].includes(String(row.state)))
      .map((row) => `${String(row.service_id)}|${String(row.duty_role_id)}`),
  );
  const sheetCells = [...affectedKeys].flatMap((key) => {
    const rows = assignmentRows.filter((row) =>
      `${String(row.service_id)}|${String(row.duty_role_id)}` === key &&
      !["replaced", "cancelled"].includes(String(row.state)),
    );
    const first = rows[0];
    const rowKey = first?.sheet_row_key ? String(first.sheet_row_key) : "";
    const columnKey = first?.sheet_column_key ? String(first.sheet_column_key) : "";
    if (!rowKey || !columnKey || !snapshot.rowNumberByKey.has(rowKey)) return [];
    const sheetValue = snapshot.rows.find((row) => row.rowKey === rowKey)
      ?.values[columnKey];
    const beforeValue = sheetValue === null || sheetValue === undefined
      ? ""
      : String(sheetValue);
    const databaseValue = rows.map((row) => String(row.display_name)).join(" / ");
    if (beforeValue !== databaseValue) {
      throw new WorshipDataError(
        "merge_sheet_db_mismatch",
        "The Sheet and app assignments differ. Reconcile them before merging roster entries.",
        409,
      );
    }
    return [{
      serviceId: String(first.service_id),
      serviceDate: dateOnly(first.service_date),
      serviceName: String(first.service_name),
      rowKey,
      columnKey,
      beforeValue,
      afterValue: rows.map((row) =>
        String(row.roster_entry_id) === duplicateId
          ? String(survivor.display_name)
          : String(row.display_name),
      ).join(" / "),
    }];
  });
  const history = (entryId: string) => assignmentRows.filter((row) =>
    String(row.roster_entry_id) === entryId,
  );
  const facts = {
    departmentId,
    survivor: {
      id: survivorId,
      displayName: String(survivor.display_name),
      accountLinked: Boolean(survivor.user_id),
      assignmentCount: history(survivorId).length,
      pastAssignmentCount: history(survivorId).filter((row) =>
        dateOnly(row.service_date) < referenceDate,
      ).length,
    },
    duplicate: {
      id: duplicateId,
      displayName: String(duplicate.display_name),
      accountLinked: Boolean(duplicate.user_id),
      assignmentCount: history(duplicateId).length,
      pastAssignmentCount: history(duplicateId).filter((row) =>
        dateOnly(row.service_date) < referenceDate,
      ).length,
    },
    sheetCells,
  };
  return {
    ...facts,
    previewToken: createHash("sha256")
      .update(JSON.stringify({ revision: snapshot.revision, ...facts }))
      .digest("base64url"),
    expectedRevision: snapshot.revision,
    survivorRow: survivor,
    duplicateRow: duplicate,
  };
}

export async function previewWorshipRosterMerge(
  actor: PartnerActor,
  input: Record<string, unknown>,
  options: { db?: PartnerSql; gateway?: WorshipGoogleSheetsGateway } = {},
) {
  const db = options.db ?? getPartnerDb();
  await requireAdmin(actor, db);
  const survivorId = id(input.survivorId, "survivor roster entry");
  const duplicateId = id(input.duplicateId, "duplicate roster entry");
  const snapshot = await readCanonicalWorshipSheet({
    gateway: options.gateway ?? defaultGateway(),
    scheduleSheetTitle: scheduleSheetTitle(),
  });
  const manifest = await rosterMergeManifest(db, survivorId, duplicateId, snapshot);
  return {
    departmentId: manifest.departmentId,
    survivor: manifest.survivor,
    duplicate: manifest.duplicate,
    sheetCells: manifest.sheetCells,
    previewToken: manifest.previewToken,
    expectedRevision: manifest.expectedRevision,
  };
}

/**
 * Takes the row locks the merge needs. Both transactions do this: the first to
 * build a manifest nothing can change under it, the second to hold the rows
 * while it revalidates and mutates them.
 */
async function lockMergeRosterEntries(
  tx: PartnerSql,
  survivorId: string,
  duplicateId: string,
): Promise<void> {
  if (tx.dialect !== "postgres") return;
  await tx.all<Row>(
    `SELECT id FROM worship_roster_entries
      WHERE id = ANY(?::TEXT[]) ORDER BY id FOR UPDATE`,
    [[survivorId, duplicateId]],
  );
}

/**
 * The two states that make a merge impossible. Checked in both transactions:
 * the locks the first one took are released at its commit, so the second has to
 * ask again rather than trust what it saw before the Sheet was written.
 */
async function assertMergeIsStillPossible(
  tx: PartnerSql,
  survivorId: string,
  duplicateId: string,
): Promise<void> {
  const conflict = await tx.get<Row>(
    `SELECT loser.id
       FROM worship_assignments loser
       JOIN worship_assignments survivor
         ON survivor.roster_entry_id = ?
        AND survivor.service_id = loser.service_id
       LEFT JOIN worship_compatible_role_pairs pair
         ON (pair.first_role_id = loser.duty_role_id AND pair.second_role_id = survivor.duty_role_id)
         OR (pair.second_role_id = loser.duty_role_id AND pair.first_role_id = survivor.duty_role_id)
      WHERE loser.roster_entry_id = ?
        AND loser.state NOT IN ('replaced', 'cancelled')
        AND survivor.state NOT IN ('replaced', 'cancelled')
        AND pair.first_role_id IS NULL
      LIMIT 1`,
    [survivorId, duplicateId],
  );
  if (conflict) {
    throw new WorshipDataError(
      "merge_assignment_conflict",
      "The entries have incompatible duties in the same service. Resolve those duties before merging.",
      409,
    );
  }
  const accommodationConflict = await tx.get<Row>(
    `SELECT department_id FROM worship_accommodations
      WHERE roster_entry_id = ANY(?::TEXT[]) AND archived_at IS NULL
      GROUP BY department_id HAVING COUNT(*) > 1 LIMIT 1`,
    [[survivorId, duplicateId]],
  );
  if (accommodationConflict) {
    throw new WorshipDataError(
      "merge_accommodation_conflict",
      "Both entries have active scheduling accommodations. Consolidate them before merging.",
      409,
    );
  }
}

/**
 * Two transactions with the Google Sheets write between them, never inside one.
 * The Sheet patch is several HTTP round trips and each has its own timeout, so
 * holding the process-wide database lock across it would spend a transaction
 * deadline on work the database is not doing — and a trip mid-transaction tears
 * the shared client down for every other request on the instance.
 *
 * The cost of committing in between is that the `FOR UPDATE` locks release
 * while the Sheet is written, so the second transaction retakes them and
 * revalidates everything the first one checked — the same preview token against
 * the same pre-write snapshot, and both conflict checks. A mismatch there means
 * the database moved under the write, which raises `merge_preview_stale` and
 * lands on the compensating reverse patch below.
 */
export async function mergeWorshipRosterEntries(
  actor: PartnerActor,
  input: Record<string, unknown>,
  options: { db?: PartnerSql; gateway?: WorshipGoogleSheetsGateway } = {},
) {
  const db = options.db ?? getPartnerDb();
  await requireAdmin(actor, db);
  const survivorId = id(input.survivorId, "survivor roster entry");
  const duplicateId = id(input.duplicateId, "duplicate roster entry");
  const expectedRevision = text(input.expectedRevision, "expected Sheet revision", 10, 200);
  const previewToken = text(input.previewToken, "merge preview", 20, 200);
  const reason = text(input.reason, "merge reason", 4, 500);
  const gateway = options.gateway ?? defaultGateway();
  const snapshot = await readCanonicalWorshipSheet({ gateway, scheduleSheetTitle: scheduleSheetTitle() });
  if (snapshot.revision !== expectedRevision) {
    throw new WorshipDataError("sheet_revision_conflict", "The Sheet changed. Preview the merge again.", 409);
  }
  // Pinned once for both manifest computations: see `rosterMergeManifest`.
  const referenceDate = lasVegasDate(new Date());
  let appliedRevision: string | null = null;
  let reverseChanges: WorshipSheetCellPatch[] = [];
  let forwardChanges: WorshipSheetCellPatch[] = [];
  let mergeDepartmentId: string | null = null;
  try {
    const prepared = await db.transaction(async (tx) => {
      await lockMergeRosterEntries(tx, survivorId, duplicateId);
      const manifest = await rosterMergeManifest(
        tx,
        survivorId,
        duplicateId,
        snapshot,
        referenceDate,
      );
      mergeDepartmentId = manifest.departmentId;
      if (manifest.previewToken !== previewToken) {
        throw new WorshipDataError("merge_preview_stale", "Roster or assignments changed. Preview the merge again.", 409);
      }
      await assertMergeIsStillPossible(tx, survivorId, duplicateId);
      // Set before this transaction commits, so any failure from here on —
      // including one raised by the Sheet write itself — finds what the catch
      // block needs to reverse it.
      reverseChanges = manifest.sheetCells.map((cell) => ({
        rowKey: cell.rowKey,
        columnKey: cell.columnKey,
        value: cell.beforeValue,
      }));
      forwardChanges = manifest.sheetCells.map((cell) => ({
        rowKey: cell.rowKey,
        columnKey: cell.columnKey,
        value: cell.afterValue,
      }));
      return {
        departmentId: manifest.departmentId,
        changes: forwardChanges,
      };
    });

    if (prepared.changes.length) {
      const write = await applyDepartmentOwnedWorshipSheetPatch({
        gateway,
        scheduleSheetTitle: scheduleSheetTitle(),
        departmentId: prepared.departmentId,
        patch: { baseRevision: expectedRevision, changes: prepared.changes },
      });
      appliedRevision = write.observedRevision;
    } else {
      appliedRevision = expectedRevision;
    }

    return await db.transaction(async (tx) => {
      await lockMergeRosterEntries(tx, survivorId, duplicateId);
      const manifest = await rosterMergeManifest(
        tx,
        survivorId,
        duplicateId,
        snapshot,
        referenceDate,
      );
      if (manifest.previewToken !== previewToken) {
        throw new WorshipDataError("merge_preview_stale", "Roster or assignments changed. Preview the merge again.", 409);
      }
      await assertMergeIsStillPossible(tx, survivorId, duplicateId);
      const linkedUserId = manifest.survivorRow.user_id ?? manifest.duplicateRow.user_id ?? null;
      const now = new Date().toISOString();
      await tx.run(
        `UPDATE worship_roster_entries
            SET user_id = NULL, active = FALSE, archived_at = ?, archived_by_user_id = ?, updated_at = ?
          WHERE id = ?`,
        [now, actor.user.id, now, duplicateId],
      );
      await tx.run(
        `UPDATE worship_roster_entries SET user_id = ?, updated_at = ? WHERE id = ?`,
        [linkedUserId, now, survivorId],
      );
      for (const table of [
        "worship_department_memberships",
        "worship_accommodations",
        "worship_unavailability",
        "worship_invitations",
        "worship_unavailability_override_confirmations",
        "worship_unavailability_override_requests",
        "worship_assignments",
      ]) {
        await tx.run(`UPDATE ${table} SET roster_entry_id = ? WHERE roster_entry_id = ?`, [survivorId, duplicateId]);
      }
      await audit(tx, {
        actorUserId: actor.user.id,
        departmentId: manifest.departmentId,
        action: "roster_entries_merged",
        resourceType: "roster_entry",
        resourceId: survivorId,
        before: { survivorId, duplicateId },
        after: { survivorId, archivedDuplicateId: duplicateId, observedSheetRevision: appliedRevision },
        reason,
      });
      return {
        survivorId,
        archivedDuplicateId: duplicateId,
        observedRevision: appliedRevision,
        mergedAt: now,
      };
    });
  } catch (error) {
    if (appliedRevision && appliedRevision !== expectedRevision && reverseChanges.length && mergeDepartmentId) {
      try {
        // Re-read before reversing, outside any transaction — this is already
        // the failure path. `appliedRevision` can be out of date by the time we
        // get here: the transaction that failed may have queued behind other
        // work for a whole transaction deadline first, and a patch whose
        // `baseRevision` has been overtaken is refused outright, which would
        // turn a recoverable merge into a manual reconciliation.
        const current = await readCanonicalWorshipSheet({
          gateway,
          scheduleSheetTitle: scheduleSheetTitle(),
        });
        // Reverse only if every target cell still holds exactly what this merge
        // wrote. Anything else is a later legitimate edit, and undoing our
        // write on top of it would destroy someone else's.
        const stillOurs = forwardChanges.every((change) => {
          const observed = current.rows.find((row) => row.rowKey === change.rowKey)
            ?.values[change.columnKey];
          return String(observed ?? "") === String(change.value ?? "");
        });
        if (!stillOurs) {
          throw new Error("A later edit sits on the cells this merge wrote.");
        }
        await applyDepartmentOwnedWorshipSheetPatch({
          gateway,
          scheduleSheetTitle: scheduleSheetTitle(),
          departmentId: mergeDepartmentId,
          patch: { baseRevision: current.revision, changes: reverseChanges },
        });
      } catch {
        throw new WorshipDataError(
          "merge_sheet_recovery_required",
          "The roster merge stopped after the Sheet changed. An administrator must compare the Sheet and app before continuing.",
          500,
        );
      }
    }
    throw error;
  }
}
