/**
 * Section 7B: Administrator reconciliation of the Firebase to Vercel sync queue.
 *
 * During the transition period, Firebase is the schedule authority and sends
 * signed projections. Assignment member labels arrive as plain text. The
 * receiver refuses to adopt a snapshot whose labels have no explicit same-department
 * mapping. Instead, it records them in the unresolved names queue and answers 202.
 *
 * This module provides the Administrator surface to inspect the queue, resolve
 * open labels to active roster entries in an explicitly selected department,
 * and revoke mappings when duty assignments change.
 *
 * Database connection discipline:
 * The pool maximum is 1. All reads run sequentially, never in Promise.all.
 * Every write operation executes inside a single transaction where every helper
 * uses the provided transaction handle.
 */

import { newId } from "@/lib/partner/crypto";
import { getPartnerDb, type PartnerSql } from "@/lib/partner/db";
import type { PartnerActor } from "@/lib/partner/types";

import { requireWorshipAdmin } from "./authorization";
import { getWorshipCapabilities, recordWorshipAuditEvent } from "./db";
import {
  getWorshipFirebaseSyncStatus,
  WORSHIP_SYNC_SOURCE,
} from "./firebase-sync";
import { WorshipDataError } from "./types";

type Row = Record<string, unknown>;

function isoString(value: unknown): string {
  if (value instanceof Date) return value.toISOString();
  if (typeof value === "string") return new Date(value).toISOString();
  return String(value);
}

// ---------------------------------------------------------------------------
// Public shapes
// ---------------------------------------------------------------------------

export interface WorshipFirebaseUnresolvedName {
  id: string;
  memberLabel: string;
  occurrenceCount: number;
  firstSourceSequence: number;
  lastSourceSequence: number;
  firstSeenAtMs: number;
  lastSeenAtMs: number;
}

export interface WorshipFirebaseDepartmentRosterEntry {
  id: string;
  displayName: string;
}

export interface WorshipFirebaseReconciliationDepartment {
  id: string;
  name: string;
  rosterEntries: WorshipFirebaseDepartmentRosterEntry[];
}

export interface WorshipFirebaseMappingEntry {
  id: string;
  memberLabel: string;
  departmentId: string;
  departmentName: string;
  rosterEntryId: string;
  rosterDisplayName: string;
  createdAt: string;
}

export interface WorshipFirebaseReconciliation {
  source: string;
  openUnresolvedCount: number;
  unresolved: WorshipFirebaseUnresolvedName[];
  departments: WorshipFirebaseReconciliationDepartment[];
  mappings: WorshipFirebaseMappingEntry[];
}

export interface ResolveWorshipFirebaseMappingInput {
  source?: string;
  memberLabel: string;
  departmentId: string;
  rosterEntryId: string;
  reason?: string | null;
}

export interface ResolveWorshipFirebaseMappingResult {
  mapping: WorshipFirebaseMappingEntry;
  created: boolean;
  openUnresolvedCount: number;
}

export interface RevokeWorshipFirebaseMappingInput {
  mappingId: string;
  reason: string;
}

export interface RevokeWorshipFirebaseMappingResult {
  mappingId: string;
  openUnresolvedCount: number;
}

export interface MatchWorshipFirebaseNamesToRosterResult {
  matched: number;
  alreadyMapped: number;
  unmatched: number;
  unmatchedLabels: string[];
  openUnresolvedCount: number;
}

// ---------------------------------------------------------------------------
// getWorshipFirebaseReconciliation
// ---------------------------------------------------------------------------

export async function getWorshipFirebaseReconciliation(
  actor: PartnerActor,
  source: string = WORSHIP_SYNC_SOURCE,
  db: PartnerSql = getPartnerDb(),
): Promise<WorshipFirebaseReconciliation> {
  const capabilities = await getWorshipCapabilities(actor.user.id, db);
  requireWorshipAdmin(capabilities);

  // Queries run sequentially because the pool size is 1.
  const syncStatus = await getWorshipFirebaseSyncStatus(source, db);

  const unresolvedRows = await db.all<Row>(
    `SELECT id, member_label, occurrence_count, first_source_sequence,
            last_source_sequence, first_seen_at_ms, last_seen_at_ms
       FROM worship_firebase_sync_unresolved_names
      WHERE source = ? AND resolved_at IS NULL
      ORDER BY last_seen_at_ms DESC, member_label ASC`,
    [source],
  );

  const departmentRows = await db.all<Row>(
    `SELECT id, name
       FROM worship_departments
      WHERE archived_at IS NULL
      ORDER BY sort_order, name, id`,
  );

  const rosterRows = await db.all<Row>(
    `SELECT id, department_id, display_name
       FROM worship_roster_entries
      WHERE active = TRUE AND archived_at IS NULL
      ORDER BY display_name ASC, id ASC`,
  );

  const rosterByDepartment = new Map<string, WorshipFirebaseDepartmentRosterEntry[]>();
  for (const row of rosterRows) {
    const deptId = String(row.department_id);
    const entry: WorshipFirebaseDepartmentRosterEntry = {
      id: String(row.id),
      displayName: String(row.display_name),
    };
    const list = rosterByDepartment.get(deptId);
    if (list) {
      list.push(entry);
    } else {
      rosterByDepartment.set(deptId, [entry]);
    }
  }

  const departments: WorshipFirebaseReconciliationDepartment[] = departmentRows.map((row) => {
    const deptId = String(row.id);
    return {
      id: deptId,
      name: String(row.name),
      rosterEntries: rosterByDepartment.get(deptId) ?? [],
    };
  });

  const mappingRows = await db.all<Row>(
    `SELECT m.id, m.member_label, m.department_id, d.name AS department_name,
            m.roster_entry_id, r.display_name AS roster_display_name, m.created_at
       FROM worship_firebase_sync_member_mappings m
       JOIN worship_departments d ON d.id = m.department_id
       JOIN worship_roster_entries r ON r.id = m.roster_entry_id AND r.department_id = m.department_id
      WHERE m.source = ? AND m.revoked_at IS NULL
      ORDER BY m.member_label ASC, m.created_at DESC`,
    [source],
  );

  const mappings: WorshipFirebaseMappingEntry[] = mappingRows.map((row) => ({
    id: String(row.id),
    memberLabel: String(row.member_label),
    departmentId: String(row.department_id),
    departmentName: String(row.department_name),
    rosterEntryId: String(row.roster_entry_id),
    rosterDisplayName: String(row.roster_display_name),
    createdAt: isoString(row.created_at),
  }));

  const unresolved: WorshipFirebaseUnresolvedName[] = unresolvedRows.map((row) => ({
    id: String(row.id),
    memberLabel: String(row.member_label),
    occurrenceCount: Number(row.occurrence_count),
    firstSourceSequence: Number(row.first_source_sequence),
    lastSourceSequence: Number(row.last_source_sequence),
    firstSeenAtMs: Number(row.first_seen_at_ms),
    lastSeenAtMs: Number(row.last_seen_at_ms),
  }));

  return {
    source,
    openUnresolvedCount: syncStatus.openUnresolvedCount,
    unresolved,
    departments,
    mappings,
  };
}

// ---------------------------------------------------------------------------
// resolveWorshipFirebaseMapping
// ---------------------------------------------------------------------------

export async function resolveWorshipFirebaseMapping(
  actor: PartnerActor,
  input: ResolveWorshipFirebaseMappingInput,
  db: PartnerSql = getPartnerDb(),
): Promise<ResolveWorshipFirebaseMappingResult> {
  if (!input || typeof input !== "object") {
    throw new WorshipDataError("invalid_request", "Request body must be an object.", 400);
  }

  const source =
    typeof input.source === "string" && input.source.trim().length > 0
      ? input.source.trim()
      : WORSHIP_SYNC_SOURCE;

  if (
    typeof input.memberLabel !== "string" ||
    input.memberLabel.length === 0 ||
    input.memberLabel.length > 128
  ) {
    throw new WorshipDataError(
      "invalid_request",
      "Member label must be 1 to 128 characters.",
      400,
    );
  }

  // The Administrator picks the department rather than the code deriving it:
  // the queue row carries only a source and a label, and the 202 snapshot that
  // produced it was discarded rather than staged, so there is no assignment
  // row to read a department from.
  if (typeof input.departmentId !== "string" || input.departmentId.trim().length === 0) {
    throw new WorshipDataError("invalid_request", "Department ID is required.", 400);
  }

  if (typeof input.rosterEntryId !== "string" || input.rosterEntryId.trim().length === 0) {
    throw new WorshipDataError("invalid_request", "Roster entry ID is required.", 400);
  }

  let trimmedReason: string | null = null;
  if (input.reason !== undefined && input.reason !== null) {
    if (typeof input.reason !== "string") {
      throw new WorshipDataError("invalid_request", "Reason must be a string.", 400);
    }
    const trimmed = input.reason.trim();
    if (trimmed.length < 1 || trimmed.length > 500) {
      throw new WorshipDataError(
        "invalid_request",
        "Reason must be between 1 and 500 characters after trimming.",
        400,
      );
    }
    trimmedReason = trimmed;
  }

  const capabilities = await getWorshipCapabilities(actor.user.id, db);
  requireWorshipAdmin(capabilities);

  return db.transaction(async (tx) => {
    const queueRow = await tx.get<Row>(
      `SELECT id, source, member_label, resolved_at, resolved_mapping_id
         FROM worship_firebase_sync_unresolved_names
        WHERE source = ? AND member_label = ?`,
      [source, input.memberLabel],
    );

    const liveMappingRow = await tx.get<Row>(
      `SELECT m.id, m.source, m.department_id, d.name AS department_name,
              m.member_label, m.roster_entry_id, r.display_name AS roster_display_name,
              m.created_at, m.revoked_at
         FROM worship_firebase_sync_member_mappings m
         JOIN worship_departments d ON d.id = m.department_id
         JOIN worship_roster_entries r ON r.id = m.roster_entry_id AND r.department_id = m.department_id
        WHERE m.source = ? AND m.member_label = ? AND m.revoked_at IS NULL`,
      [source, input.memberLabel],
    );

    // A repeated resolve returns the existing mapping instead of writing a
    // second one: the audit trail should record decisions, not retries and
    // double taps.
    if (
      liveMappingRow &&
      String(liveMappingRow.department_id) === input.departmentId &&
      String(liveMappingRow.roster_entry_id) === input.rosterEntryId
    ) {
      const countRow = await tx.get<Row>(
        `SELECT COUNT(*)::INT AS total
           FROM worship_firebase_sync_unresolved_names
          WHERE source = ? AND resolved_at IS NULL`,
        [source],
      );
      const mapping: WorshipFirebaseMappingEntry = {
        id: String(liveMappingRow.id),
        memberLabel: String(liveMappingRow.member_label),
        departmentId: String(liveMappingRow.department_id),
        departmentName: String(liveMappingRow.department_name),
        rosterEntryId: String(liveMappingRow.roster_entry_id),
        rosterDisplayName: String(liveMappingRow.roster_display_name),
        createdAt: isoString(liveMappingRow.created_at),
      };
      return {
        mapping,
        created: false,
        openUnresolvedCount: Number(countRow?.total ?? 0),
      };
    }

    if (liveMappingRow) {
      throw new WorshipDataError(
        "mapping_exists",
        "A live mapping already exists for this member label.",
        409,
      );
    }

    if (!queueRow || queueRow.resolved_at !== null || queueRow.resolved_mapping_id !== null) {
      throw new WorshipDataError(
        "unresolved_name_not_open",
        "The unresolved name is not open.",
        409,
      );
    }

    // The roster entry is checked in the service layer even though a composite
    // foreign key already makes a cross-department mapping unrepresentable:
    // the check produces a clear refusal a person can act on, and the database
    // constraint is the guarantee behind it. The department's own archived_at
    // is checked too: archiveWorshipDepartment does not cascade to the
    // department's roster entries, so a stale client or a request built
    // outside the UI could otherwise still name an archived department.
    const rosterEntry = await tx.get<Row>(
      `SELECT r.id, r.department_id, r.display_name, d.name AS department_name
         FROM worship_roster_entries r
         JOIN worship_departments d ON d.id = r.department_id
        WHERE r.id = ? AND r.department_id = ? AND r.active = TRUE AND r.archived_at IS NULL
          AND d.archived_at IS NULL`,
      [input.rosterEntryId, input.departmentId],
    );
    if (!rosterEntry) {
      throw new WorshipDataError(
        "roster_entry_not_in_department",
        "Roster entry is not an active entry in the specified department.",
        409,
      );
    }

    const mappingId = newId("wfm");
    await tx.run(
      `INSERT INTO worship_firebase_sync_member_mappings
         (id, source, department_id, member_label, roster_entry_id)
       VALUES (?, ?, ?, ?, ?)`,
      [mappingId, source, input.departmentId, input.memberLabel, input.rosterEntryId],
    );

    const insertedRow = await tx.get<Row>(
      `SELECT created_at FROM worship_firebase_sync_member_mappings WHERE id = ?`,
      [mappingId],
    );

    await tx.run(
      `UPDATE worship_firebase_sync_unresolved_names
          SET resolved_at = CURRENT_TIMESTAMP,
              resolved_mapping_id = ?
        WHERE id = ?`,
      [mappingId, queueRow.id],
    );

    const auditCreatedAt = insertedRow?.created_at
      ? isoString(insertedRow.created_at)
      : new Date().toISOString();

    await recordWorshipAuditEvent(
      {
        id: newId("waud"),
        actorUserId: actor.user.id,
        departmentId: input.departmentId,
        action: "worship_firebase_mapping_resolved",
        resourceType: "worship_firebase_sync_member_mapping",
        resourceId: mappingId,
        before: null,
        after: {
          source,
          memberLabel: input.memberLabel,
          departmentId: input.departmentId,
          rosterEntryId: input.rosterEntryId,
        },
        reason: trimmedReason,
        createdAt: auditCreatedAt,
      },
      tx,
    );

    const countRow = await tx.get<Row>(
      `SELECT COUNT(*)::INT AS total
         FROM worship_firebase_sync_unresolved_names
        WHERE source = ? AND resolved_at IS NULL`,
      [source],
    );

    const mapping: WorshipFirebaseMappingEntry = {
      id: mappingId,
      memberLabel: input.memberLabel,
      departmentId: input.departmentId,
      departmentName: String(rosterEntry.department_name),
      rosterEntryId: input.rosterEntryId,
      rosterDisplayName: String(rosterEntry.display_name),
      createdAt: isoString(insertedRow?.created_at ?? auditCreatedAt),
    };

    return {
      mapping,
      created: true,
      openUnresolvedCount: Number(countRow?.total ?? 0),
    };
  });
}

// ---------------------------------------------------------------------------
// revokeWorshipFirebaseMapping
// ---------------------------------------------------------------------------

export async function revokeWorshipFirebaseMapping(
  actor: PartnerActor,
  input: RevokeWorshipFirebaseMappingInput,
  db: PartnerSql = getPartnerDb(),
): Promise<RevokeWorshipFirebaseMappingResult> {
  if (!input || typeof input !== "object") {
    throw new WorshipDataError("invalid_request", "Request body must be an object.", 400);
  }

  if (typeof input.mappingId !== "string" || input.mappingId.trim().length === 0) {
    throw new WorshipDataError("invalid_request", "Mapping ID is required.", 400);
  }

  if (typeof input.reason !== "string") {
    throw new WorshipDataError("invalid_request", "Reason is required.", 400);
  }

  const trimmedReason = input.reason.trim();
  if (trimmedReason.length < 1 || trimmedReason.length > 500) {
    throw new WorshipDataError(
      "invalid_request",
      "Reason must be between 1 and 500 characters after trimming.",
      400,
    );
  }

  const capabilities = await getWorshipCapabilities(actor.user.id, db);
  requireWorshipAdmin(capabilities);

  return db.transaction(async (tx) => {
    const mapping = await tx.get<Row>(
      `SELECT id, source, department_id, member_label, roster_entry_id, revoked_at
         FROM worship_firebase_sync_member_mappings
        WHERE id = ?`,
      [input.mappingId],
    );

    if (!mapping || mapping.revoked_at !== null) {
      throw new WorshipDataError(
        "mapping_not_live",
        "Mapping does not exist or is already revoked.",
        409,
      );
    }

    await tx.run(
      `UPDATE worship_firebase_sync_member_mappings
          SET revoked_at = CURRENT_TIMESTAMP
        WHERE id = ? AND revoked_at IS NULL`,
      [mapping.id],
    );

    await tx.run(
      `UPDATE worship_firebase_sync_unresolved_names
          SET resolved_at = NULL,
              resolved_mapping_id = NULL
        WHERE resolved_mapping_id = ?`,
      [mapping.id],
    );

    const source = String(mapping.source);
    const departmentId = String(mapping.department_id);
    const memberLabel = String(mapping.member_label);
    const rosterEntryId = String(mapping.roster_entry_id);

    await recordWorshipAuditEvent(
      {
        id: newId("waud"),
        actorUserId: actor.user.id,
        departmentId,
        action: "worship_firebase_mapping_revoked",
        resourceType: "worship_firebase_sync_member_mapping",
        resourceId: String(mapping.id),
        before: {
          source,
          memberLabel,
          departmentId,
          rosterEntryId,
        },
        after: null,
        reason: trimmedReason,
        createdAt: new Date().toISOString(),
      },
      tx,
    );

    const countRow = await tx.get<Row>(
      `SELECT COUNT(*)::INT AS total
         FROM worship_firebase_sync_unresolved_names
        WHERE source = ? AND resolved_at IS NULL`,
      [source],
    );

    return {
      mappingId: String(mapping.id),
      openUnresolvedCount: Number(countRow?.total ?? 0),
    };
  });
}

// ---------------------------------------------------------------------------
// matchWorshipFirebaseNamesToRoster
// ---------------------------------------------------------------------------

/**
 * Firebase's member labels are the congregation's own official member names,
 * not free text an Administrator has to interpret. A name that exactly
 * matches an active roster entry, in any department, is that person: the
 * department and roster entry recorded on the mapping row are provenance for
 * the audit trail, not a functional join, because the only functional read of
 * this table (firebase-sync.ts) is a plain existence check keyed on the label
 * alone. One person can sit on several departments' rosters at once, so more
 * than one candidate match is not a conflict; the tie is broken the same way
 * every run so a rerun over the same fixtures lands on the same mapping.
 *
 * Shared by matchWorshipFirebaseNamesToRoster (the Administrator button) and
 * matchWorshipFirebaseNamesToRosterAsSystem (the nightly maintenance job) so
 * the two callers cannot drift onto different matching rules. actorUserId is
 * null for the system caller: worship_audit_events allows that, and the
 * scheduled job is not a person to attribute the write to.
 */
async function matchNamesToRoster(
  source: string,
  tx: PartnerSql,
  actorUserId: string | null,
  describeMatch: (memberLabel: string, candidateCount: number) => string,
): Promise<MatchWorshipFirebaseNamesToRosterResult> {
  const queueRows = await tx.all<Row>(
    `SELECT id, member_label
       FROM worship_firebase_sync_unresolved_names
      WHERE source = ? AND resolved_at IS NULL
      ORDER BY member_label ASC, id ASC`,
    [source],
  );

  let matched = 0;
  let alreadyMapped = 0;
  const unmatchedLabels: string[] = [];

  // One connection: each label's lookup, live-mapping check, and (when it
  // matches) its two writes all run in sequence, never fanned out.
  for (const queueRow of queueRows) {
    const memberLabel = String(queueRow.member_label);

    const liveMappingRow = await tx.get<Row>(
      `SELECT 1 AS present
         FROM worship_firebase_sync_member_mappings
        WHERE source = ? AND member_label = ? AND revoked_at IS NULL LIMIT 1`,
      [source, memberLabel],
    );
    if (liveMappingRow) {
      alreadyMapped += 1;
      continue;
    }

    // Trimmed, case-folded equality only: these labels come from a
    // spreadsheet, so casing and padding drift, but nothing looser than
    // that is a safe automatic match.
    const rosterMatches = await tx.all<Row>(
      `SELECT r.id AS roster_entry_id, r.department_id, d.name AS department_name
         FROM worship_roster_entries r
         JOIN worship_departments d ON d.id = r.department_id
        WHERE r.active = TRUE AND r.archived_at IS NULL AND d.archived_at IS NULL
          AND TRIM(LOWER(r.display_name)) = TRIM(LOWER(?))
        ORDER BY d.sort_order ASC, d.name ASC, r.id ASC`,
      [memberLabel],
    );

    if (rosterMatches.length === 0) {
      unmatchedLabels.push(memberLabel);
      continue;
    }

    const chosen = rosterMatches[0]!;
    const chosenDepartmentId = String(chosen.department_id);
    const chosenRosterEntryId = String(chosen.roster_entry_id);

    const mappingId = newId("wfm");
    await tx.run(
      `INSERT INTO worship_firebase_sync_member_mappings
         (id, source, department_id, member_label, roster_entry_id)
       VALUES (?, ?, ?, ?, ?)`,
      [mappingId, source, chosenDepartmentId, memberLabel, chosenRosterEntryId],
    );

    await tx.run(
      `UPDATE worship_firebase_sync_unresolved_names
          SET resolved_at = CURRENT_TIMESTAMP,
              resolved_mapping_id = ?
        WHERE id = ?`,
      [mappingId, queueRow.id],
    );

    await recordWorshipAuditEvent(
      {
        id: newId("waud"),
        actorUserId,
        departmentId: chosenDepartmentId,
        action: "worship_firebase_mapping_resolved",
        resourceType: "worship_firebase_sync_member_mapping",
        resourceId: mappingId,
        before: null,
        after: {
          source,
          memberLabel,
          departmentId: chosenDepartmentId,
          rosterEntryId: chosenRosterEntryId,
        },
        reason: describeMatch(memberLabel, rosterMatches.length),
        createdAt: new Date().toISOString(),
      },
      tx,
    );

    matched += 1;
  }

  const countRow = await tx.get<Row>(
    `SELECT COUNT(*)::INT AS total
       FROM worship_firebase_sync_unresolved_names
      WHERE source = ? AND resolved_at IS NULL`,
    [source],
  );

  return {
    matched,
    alreadyMapped,
    unmatched: unmatchedLabels.length,
    unmatchedLabels,
    openUnresolvedCount: Number(countRow?.total ?? 0),
  };
}

function describeAdminMatch(memberLabel: string, candidateCount: number): string {
  return `Matched automatically by name against ${candidateCount} active roster entr${
    candidateCount === 1 ? "y" : "ies"
  } named "${memberLabel}".`;
}

function describeSystemMatch(memberLabel: string, candidateCount: number): string {
  return `Matched automatically by the scheduled maintenance job, with no human actor, against ${candidateCount} active roster entr${
    candidateCount === 1 ? "y" : "ies"
  } named "${memberLabel}".`;
}

export async function matchWorshipFirebaseNamesToRoster(
  actor: PartnerActor,
  source: string = WORSHIP_SYNC_SOURCE,
  db: PartnerSql = getPartnerDb(),
): Promise<MatchWorshipFirebaseNamesToRosterResult> {
  const capabilities = await getWorshipCapabilities(actor.user.id, db);
  requireWorshipAdmin(capabilities);

  return db.transaction((tx) =>
    matchNamesToRoster(source, tx, actor.user.id, describeAdminMatch),
  );
}

/**
 * Same matching as matchWorshipFirebaseNamesToRoster, for the scheduled
 * maintenance job rather than the Administrator screen. It takes no actor and
 * performs no requireWorshipAdmin check: its only caller is the internal cron
 * route, which is already authorized by CRON_SECRET before this runs.
 *
 * This lives in the maintenance job, not in firebase-sync.ts's ingestion path,
 * because migration 048 records as a design decision that a mapping is
 * created by an Administrator and never by the receiver. The maintenance job
 * is a separate, later step, not the receiver itself, so running the same
 * matching here closes the queue automatically without a person opening the
 * screen while still honoring that boundary.
 */
export async function matchWorshipFirebaseNamesToRosterAsSystem(
  source: string = WORSHIP_SYNC_SOURCE,
  db: PartnerSql = getPartnerDb(),
): Promise<MatchWorshipFirebaseNamesToRosterResult> {
  return db.transaction((tx) =>
    matchNamesToRoster(source, tx, null, describeSystemMatch),
  );
}
