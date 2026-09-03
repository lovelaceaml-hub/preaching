// Fixture provenance: the reviewed migration and carrier inventory below is derived from repository files only; no personal data.
import { createHash } from "node:crypto";
import { join } from "node:path";

export type TransferInventoryAction =
  | "move"
  | "merge"
  | "preserve"
  | "preserve_history"
  | "revoke"
  | "reissue"
  | "cancel"
  | "end"
  | "manual_review"
  | "tombstone";

export type TransferCarrierKind =
  | "direct_fk"
  | "array"
  | "json"
  | "polymorphic"
  | "contact_hash"
  | "secret_adjacent"
  | "free_text"
  | "revision";

export type TransferInventoryPolicyClass =
  | "subject_current"
  | "subject_phone"
  | "subject_role"
  | "subject_grant"
  | "subject_denial"
  | "actor_history"
  | "terminal_history"
  | "secret_open"
  | "secret_terminal"
  | "pending_workflow"
  | "revision";

export type TransferInventoryItem = Readonly<{
  key: string;
  migration: string;
  sourceLine: number;
  table: string;
  columns: readonly string[];
  carrierKind: TransferCarrierKind;
  policyClass: TransferInventoryPolicyClass;
  referencedTable?: string;
  referencedColumns?: readonly string[];
  action: TransferInventoryAction;
  collisionRule: string;
  historyRule: string;
  lockRule: string;
  freezeRule: string;
  reversalRule: string;
}>;

export type PartnerMigrationSource = Readonly<{
  filename: string;
  sql: string;
}>;

// This is the reviewed filename boundary, not a parser cutoff. The loader
// still discovers every ordered migration in the directory and fails closed
// when the manifest or a carrier falls outside this explicit review set.
export const ACCOUNT_TRANSFER_REVIEWED_MIGRATION_FILENAMES = Object.freeze([
  "000_base_schema.sql",
  "001_identity_and_authorization.sql",
  "002_webauthn_sessions_and_recovery.sql",
  "003_contacts_rate_limits_and_sharing.sql",
  "004_availability_suggestions_and_assignment_history.sql",
  "005_launch_workflows.sql",
  "006_backfill_constraints_and_server_only_access.sql",
  "007_phone_verification.sql",
  "008_manual_invitation_labels.sql",
  "009_location_request_details.sql",
  "010_region_favorites.sql",
  "011_final_security_and_concurrency.sql",
  "012_legacy_security_boundary.sql",
  "013_management_titles_and_pin_access.sql",
  "014_identity_sessions_and_invitation_delivery.sql",
  "015_support_deletion_and_tombstones.sql",
  "016_preaching_companion.sql",
  "017_preaching_companion_security_hardening.sql",
  "018_preaching_counts.sql",
  "019_seven_day_member_scheduling.sql",
  "020_member_profile_calendar_and_contact_defaults.sql",
  "021_reusable_group_join_links.sql",
  "022_worship_duty.sql",
  "023_lv_zion_retention.sql",
  "024_worship_invitations.sql",
  "025_worship_release_integrity.sql",
  "026_study_rooms.sql",
  "027_email_sign_in_and_passwords.sql",
  "028_access_requests.sql",
  "029_reminder_email_channel.sql",
  "030_song_module.sql",
  "031_open_signup_rate_limit.sql",
  "032_module_grants.sql",
  "033_worship_design_function.sql",
  "034_worship_support_context.sql",
  "035_worship_member_delivery.sql",
  "036_worship_usage_privacy.sql",
  "037_worship_song_plan_concurrency.sql",
  "038_worship_twelve_month_history.sql",
  "039_rooms_access_resource_foundations.sql",
  "040_rooms_priority_overrides.sql",
  "041_rooms_day_of_tools.sql",
  "042_worship_backup_receipts.sql",
  "043_module_catalog.sql",
  "044_admin_account_lifecycle.sql",
  "045_account_transfers.sql",
  "046_app_admin_quorum_transfer.sql",
  "047_admin_support_sessions.sql",
  "048_worship_firebase_sync.sql",
  "049_worship_authority.sql",
] as const);
const ACCOUNT_TRANSFER_REVIEWED_MIGRATION_FILENAME_SET: ReadonlySet<string> = new Set(
  ACCOUNT_TRANSFER_REVIEWED_MIGRATION_FILENAMES,
);

export const ACCOUNT_TRANSFER_REVERSIBLE_TARGETS = Object.freeze([
  ["partner_profiles", "display_name"],
  ["partner_profiles", "member_title"],
  ["partner_profiles", "login_name_normalized"],
  ["partner_assignment_members", "user_id"],
  ["partner_availability", "user_id"],
  ["partner_identities", "user_id"],
  ["partner_memberships", "user_id"],
  ["partner_roster_placements", "user_id"],
  ["partner_availability_week_revisions", "user_id"],
  ["partner_availability_template_confirmations", "user_id"],
  ["partner_availability_template_revisions", "user_id"],
  ["partner_availability_templates", "user_id"],
  ["partner_member_location_favorites", "user_id"],
  ["partner_member_region_favorites", "user_id"],
  ["partner_assignment_report_members", "user_id"],
  ["partner_availability_preferences", "user_id"],
  ["worship_accommodations", "subject_user_id"],
  ["worship_department_memberships", "user_id"],
  ["worship_roster_entries", "user_id"],
  ["worship_song_plan_visibility", "user_id"],
  ["partner_leader_appointments", "user_id"],
  ["partner_scoped_role_appointments", "user_id"],
  ["partner_global_role_appointments", "user_id"],
  ["partner_phone_identities", "user_id"],
  ["partner_module_grants", "user_id"],
  ["rooms_coordinator_appointments", "user_id"],
  ["worship_song_presiders", "user_id"],
  ["worship_song_setlists", "presider_user_id"],
  ["worship_member_preferences", "user_id"],
] as const);

export type AccountTransferInventoryBuildOptions = Readonly<{
  reviewedMigrationFilenames?: ReadonlySet<string>;
}>;

type ParsedColumn = {
  table: string;
  column: string;
  typeText: string;
  offset: number;
  reference?: { table: string; columns: string[] };
};

type ParsedForeignKey = {
  table: string;
  columns: string[];
  referencedTable: string;
  referencedColumns: string[];
  offset: number;
};

const POLICY_TEXT: Readonly<Record<TransferInventoryAction, Omit<TransferInventoryItem, "key" | "migration" | "sourceLine" | "table" | "columns" | "carrierKind" | "policyClass" | "referencedTable" | "referencedColumns" | "action">>> = {
  move: {
    collisionRule: "Destination wins an exact current-state collision; source-only non-secret values may fill an empty destination field.",
    historyRule: "Historical actor, recipient, audit, event, and prior-version references remain linked to the source.",
    lockRule: "Acquire sorted source and destination authority locks, then parent and current-state rows in canonical table order.",
    freezeRule: "Reject source writes and queue claims while transfer_in_progress is true; include the row revision in the preview digest.",
    reversalRule: "Reverse only from the applying journal when the row and both account revisions are unchanged; otherwise require manual review.",
  },
  merge: {
    collisionRule: "Destination wins an equivalent current row; retain the source row as ended evidence when it cannot be safely merged.",
    historyRule: "Never rewrite who acted or the source row history; record both before and after digests.",
    lockRule: "Lock both account-owned rows and their unique parent scope before resolving the collision.",
    freezeRule: "Reject source writes, worker claims, and stale requests before collision resolution.",
    reversalRule: "Restore only the exact journaled row state when every recorded digest still matches.",
  },
  preserve: {
    collisionRule: "The recorded parent, actor, recipient, or evidence identity is never substituted with the destination.",
    historyRule: "Keep the immutable source reference and its original value; append a new destination event only with explicit provenance.",
    lockRule: "Lock the parent row before any dependent read or append, using the canonical account lock order.",
    freezeRule: "Reject source mutations while the preview or apply context is active; include the preserved row digest in the revision.",
    reversalRule: "No rewrite is allowed; reversal can only remove a newly appended destination-side effect from the exact journal.",
  },
  preserve_history: {
    collisionRule: "The historical source identity is never substituted; current destination state may be created only as a separate, provenance-bearing record.",
    historyRule: "Retain the immutable source actor, recipient, audit, event, decision, free text, and prior-version reference exactly as recorded.",
    lockRule: "Lock the historical parent and account rows before any dependent read or append, using the canonical account lock order.",
    freezeRule: "Reject source mutations while the preview or apply context is active; include the preserved historical row digest in the revision.",
    reversalRule: "No historical rewrite is allowed; reversal can only remove a newly appended destination-side effect from the exact journal.",
  },
  revoke: {
    collisionRule: "Destination credentials and sessions remain unchanged; the source secret-adjacent row is revoked or expired and never rebound.",
    historyRule: "Retain spent, expired, revoked, and authentication evidence on the source account without copying secret values.",
    lockRule: "Lock source and destination profiles, then credentials, sessions, tokens, and dependent rows before revocation.",
    freezeRule: "Reject new authentication, token consumption, subscription writes, and queue claims for the frozen source.",
    reversalRule: "Revocation is not silently undone; any correction requires an explicit new issuance after a verified manual decision.",
  },
  reissue: {
    collisionRule: "The destination receives a new secret-bearing record only through its normal issuance path; source material never fills it.",
    historyRule: "Retain the source record and its revocation evidence; never copy a token, key, endpoint, or encrypted value.",
    lockRule: "Lock source and destination profiles and the source secret-bearing row before revocation and post-commit reissue.",
    freezeRule: "Reject source writes and worker claims until source revocation is committed; no external delivery occurs in the database transaction.",
    reversalRule: "Revoke the newly issued destination secret through its normal rotation path; do not restore source secret material.",
  },
  cancel: {
    collisionRule: "An unaccepted source-addressed workflow is cancelled with an explicit reason; accepted or terminal history remains source.",
    historyRule: "Preserve the invitation, request, and actor evidence, including its original recipient identity or contact hash.",
    lockRule: "Lock the workflow parent and both profiles before cancellation, then recheck state under the transfer context.",
    freezeRule: "Reject acceptance and worker delivery for a frozen source workflow.",
    reversalRule: "Cancellation is not replayed as acceptance; a new invitation or request requires a new explicitly audited action.",
  },
  end: {
    collisionRule: "An active role, appointment, or grant ends on the source and is recreated for the destination only after scope checks.",
    historyRule: "The ended source appointment and its appointing, reviewing, and ending actors remain immutable history.",
    lockRule: "Acquire the app-admin quorum when relevant, then authority, profile, parent scope, and role rows in sorted order.",
    freezeRule: "Reject source authority changes after the source freeze and before the end/create pair commits.",
    reversalRule: "Recreate source authority only from the journal after stale checks and a fresh last-administrator review.",
  },
  manual_review: {
    collisionRule: "Stop automatic transfer and return the exact blocker category; no silent reassignment or collision winner is chosen.",
    historyRule: "Preserve all source and destination records, actors, recipients, decisions, free text, and evidence unchanged.",
    lockRule: "Lock the affected account rows and dependent parent before classifying the blocker and hashing the preview.",
    freezeRule: "Keep the source frozen until the explicit review is completed or the preview transaction rolls back.",
    reversalRule: "A blocked or changed row cannot be reversed automatically; require a fresh preview after manual resolution.",
  },
  tombstone: {
    collisionRule: "The source profile remains the unique historical record; the destination is never treated as an authentication alias.",
    historyRule: "Retain the source lifecycle, audit, actor, recipient, and transfer evidence without rewriting identifiers.",
    lockRule: "Tombstone last, after all child rows, credentials, sessions, and source cleanup have been verified in one transaction.",
    freezeRule: "Source authentication and writes remain blocked after tombstoning; informational redirects are not consulted by auth.",
    reversalRule: "Tombstoning is not broadly restored; only a preview-first correction may create a new audited lifecycle transition.",
  },
};

const ACTOR_COLUMN = /(?:^|_)(?:actor|created|updated|approved|reviewed|recorded|issued|revoked|invited|inviter|appointed|ended|requested|decided|decision|confirmed|granted|denied|locked|bound|replaced|accepted|cancelled|completed|reported|acknowledged|accessed|linked|lifted|corrected|appellant|offered|responded|consumed|published|archived|deleted|removed|assigned|finalized|assisted|seen|claimed|prepared|verified|coordinated|configured|presided|coordinator)(?:_|$)/i;
const SECRET_COLUMN = /(?:password|credential|passkey|webauthn|token|secret|session|pin|push|feed|export|email|phone|contact)/i;
const OWNER_COLUMN = /(?:^|_)(?:user|member|owner|subject|recipient|requester|target|presider)(?:_|$)/i;
const TEXT_CARRIER_COLUMN = /(?:name|label|reason|notes?|description|message|body|title|address|email|phone|contact|token|secret|payload|snapshot|member|marked|actor|owner|subject|recipient|user|profile)/i;
const BLOCKER_TABLE = /(?:reservation|access_request|override|appeal|offer|suspension|invitation|enrollment|recovery|reminder|notification|support|preaching|ministry|sheet|transfer|hold)/i;
const HISTORY_TABLE = /(?:notification|audit|event|history|version|tombstone)/i;
const EXPLICIT_HISTORY_TABLE = /^(?:partner_account_transfer|partner_auth_attempts|partner_auth_bootstrap_state|partner_deletion_tombstones|partner_availability_history|partner_assignment_versions|partner_account_lifecycle_events)/i;
const PENDING_REVIEW_TABLE = /^(?:partner_account_lifecycle_reviews|partner_email_change_requests|partner_outbox)$/i;
const NEVER_MOVE_TABLE = /(?:auth_attempt|verification_attempt|webauthn_challenge|restricted_enrollment_session)/i;

function maskSql(source: string): string {
  const chars = [...source];
  const blank = (start: number, end: number) => {
    for (let i = start; i < end; i += 1) {
      if (chars[i] !== "\n" && chars[i] !== "\r") chars[i] = " ";
    }
  };
  let index = 0;
  while (index < source.length) {
    if (source.startsWith("--", index)) {
      const end = source.indexOf("\n", index + 2);
      const stop = end < 0 ? source.length : end;
      blank(index, stop);
      index = stop;
      continue;
    }
    if (source.startsWith("/*", index)) {
      const end = source.indexOf("*/", index + 2);
      const stop = end < 0 ? source.length : end + 2;
      blank(index, stop);
      index = stop;
      continue;
    }
    if (source[index] === "'") {
      const start = index;
      index += 1;
      while (index < source.length) {
        if (source[index] === "\\") {
          index += 2;
          continue;
        }
        if (source[index] === "'" && source[index + 1] === "'") {
          index += 2;
          continue;
        }
        if (source[index] === "'") {
          index += 1;
          break;
        }
        index += 1;
      }
      blank(start, index);
      continue;
    }
    const dollar = source.slice(index).match(/^\$(?:[A-Za-z_][A-Za-z0-9_]*|)\$/);
    if (dollar) {
      const delimiter = dollar[0];
      const end = source.indexOf(delimiter, index + delimiter.length);
      const stop = end < 0 ? source.length : end + delimiter.length;
      blank(index, stop);
      index = stop;
      continue;
    }
    index += 1;
  }
  return chars.join("");
}

function splitTopLevel(source: string, offset = 0): Array<{ text: string; offset: number }> {
  const segments: Array<{ text: string; offset: number }> = [];
  let start = 0;
  let depth = 0;
  for (let index = 0; index < source.length; index += 1) {
    if (source[index] === "(") depth += 1;
    else if (source[index] === ")") depth = Math.max(0, depth - 1);
    else if (source[index] === "," && depth === 0) {
      segments.push({ text: source.slice(start, index), offset: offset + start });
      start = index + 1;
    }
  }
  if (source.slice(start).trim()) segments.push({ text: source.slice(start), offset: offset + start });
  return segments;
}

function parenthesizedEnd(source: string, open: number): number {
  let depth = 0;
  for (let index = open; index < source.length; index += 1) {
    if (source[index] === "(") depth += 1;
    else if (source[index] === ")") {
      depth -= 1;
      if (depth === 0) return index;
    }
  }
  return source.length;
}

function normalizeIdentifier(value: string): string {
  return value.trim().replace(/^"|"$/g, "").replace(/^public\./i, "");
}

function parseReference(segment: string): { table: string; columns: string[] } | undefined {
  const match = segment.match(/\bREFERENCES\s+([A-Za-z_][A-Za-z0-9_.]*)\s*\(([^)]*)\)/i);
  if (!match) return undefined;
  return {
    table: normalizeIdentifier(match[1]),
    columns: match[2].split(",").map(normalizeIdentifier).filter(Boolean),
  };
}

function lineNumber(masked: string, offset: number): number {
  let line = 1;
  for (let index = 0; index < offset; index += 1) if (masked[index] === "\n") line += 1;
  return line;
}

function parseCreateTable(statement: string, statementOffset: number): { columns: ParsedColumn[]; foreignKeys: ParsedForeignKey[] } {
  const header = statement.match(/\bCREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?([A-Za-z_][A-Za-z0-9_.]*)\s*\(/i);
  if (!header) return { columns: [], foreignKeys: [] };
  const table = normalizeIdentifier(header[1]);
  const open = statement.indexOf("(", header.index ?? 0);
  const close = parenthesizedEnd(statement, open);
  const body = statement.slice(open + 1, close);
  const bodyOffset = statementOffset + open + 1;
  const columns: ParsedColumn[] = [];
  const foreignKeys: ParsedForeignKey[] = [];
  for (const segment of splitTopLevel(body, bodyOffset)) {
    const trimmed = segment.text.trim();
    const columnMatch = trimmed.match(/^(?:"([^"]+)"|([A-Za-z_][A-Za-z0-9_]*))\s+([\s\S]+)$/);
    if (columnMatch && !/^(?:CONSTRAINT|PRIMARY|UNIQUE|CHECK|FOREIGN|EXCLUDE)\b/i.test(trimmed)) {
      const column = normalizeIdentifier(columnMatch[1] ?? columnMatch[2]);
      const typeText = columnMatch[3];
      columns.push({ table, column, typeText, offset: segment.offset + segment.text.indexOf(columnMatch[0]) + columnMatch[0].indexOf(column), reference: parseReference(trimmed) });
    }
    const foreignKeyMatch = trimmed.match(/(?:CONSTRAINT\s+[A-Za-z_][A-Za-z0-9_]*\s+)?FOREIGN\s+KEY\s*\(([^)]*)\)\s+REFERENCES\s+([A-Za-z_][A-Za-z0-9_.]*)\s*\(([^)]*)\)/i);
    if (foreignKeyMatch) {
      foreignKeys.push({
        table,
        columns: foreignKeyMatch[1].split(",").map(normalizeIdentifier).filter(Boolean),
        referencedTable: normalizeIdentifier(foreignKeyMatch[2]),
        referencedColumns: foreignKeyMatch[3].split(",").map(normalizeIdentifier).filter(Boolean),
        offset: segment.offset,
      });
    }
  }
  return { columns, foreignKeys };
}

function parseAlterTable(statement: string, statementOffset: number): { columns: ParsedColumn[]; foreignKeys: ParsedForeignKey[] } {
  const header = statement.match(/^\s*ALTER\s+TABLE\s+(?:IF\s+EXISTS\s+)?([A-Za-z_][A-Za-z0-9_.]*)\s+/i);
  if (!header) return { columns: [], foreignKeys: [] };
  const table = normalizeIdentifier(header[1]);
  const bodyOffset = statementOffset + (header.index ?? 0) + header[0].length;
  const body = statement.slice(header[0].length);
  const columns: ParsedColumn[] = [];
  for (const segment of splitTopLevel(body, bodyOffset)) {
    const match = segment.text.match(/^\s*ADD\s+COLUMN\s+(?:IF\s+NOT\s+EXISTS\s+)?(?:"([^"]+)"|([A-Za-z_][A-Za-z0-9_]*))\s+([\s\S]+)$/);
    if (!match) continue;
    const column = normalizeIdentifier(match[1] ?? match[2]);
    const typeText = match[3];
    columns.push({ table, column, typeText, offset: segment.offset + segment.text.indexOf(column), reference: parseReference(typeText) });
  }
  const foreignKeys: ParsedForeignKey[] = [];
  const foreignKeyPattern = /(?:CONSTRAINT\s+[A-Za-z_][A-Za-z0-9_]*\s+)?FOREIGN\s+KEY\s*\(([^)]*)\)\s+REFERENCES\s+([A-Za-z_][A-Za-z0-9_.]*)\s*\(([^)]*)\)/gi;
  for (const match of body.matchAll(foreignKeyPattern)) {
    foreignKeys.push({
      table,
      columns: match[1].split(",").map(normalizeIdentifier).filter(Boolean),
      referencedTable: normalizeIdentifier(match[2]),
      referencedColumns: match[3].split(",").map(normalizeIdentifier).filter(Boolean),
      offset: bodyOffset + (match.index ?? 0),
    });
  }
  return { columns, foreignKeys };
}

function parseMigration(source: PartnerMigrationSource): { columns: ParsedColumn[]; foreignKeys: ParsedForeignKey[] } {
  const masked = maskSql(source.sql);
  const columns: ParsedColumn[] = [];
  const foreignKeys: ParsedForeignKey[] = [];
  let start = 0;
  for (let index = 0; index < masked.length; index += 1) {
    if (masked[index] !== ";") continue;
    const statement = masked.slice(start, index + 1);
    const parsed = parseCreateTable(statement, start);
    const altered = parseAlterTable(statement, start);
    columns.push(...parsed.columns, ...altered.columns);
    foreignKeys.push(...parsed.foreignKeys, ...altered.foreignKeys);
    start = index + 1;
  }
  if (start < masked.length) {
    const parsed = parseCreateTable(masked.slice(start), start);
    const altered = parseAlterTable(masked.slice(start), start);
    columns.push(...parsed.columns, ...altered.columns);
    foreignKeys.push(...parsed.foreignKeys, ...altered.foreignKeys);
  }
  for (const column of columns) {
    if (!column.reference) continue;
    foreignKeys.push({
      table: column.table,
      columns: [column.column],
      referencedTable: column.reference.table,
      referencedColumns: column.reference.columns,
      offset: column.offset,
    });
  }
  return { columns, foreignKeys };
}

function isSensitive(column: string, table: string): boolean {
  return SECRET_COLUMN.test(column) || SECRET_COLUMN.test(table);
}

type CarrierIdentity = Pick<TransferInventoryItem, "table" | "columns" | "carrierKind" | "referencedTable">;

export type TransferCarrierPolicy = Readonly<{
  policyClass: TransferInventoryPolicyClass;
  action: TransferInventoryAction;
  rule: string;
}>;

const EXPLICIT_CARRIER_ACTION_RULES: readonly Readonly<{
  name: string;
  matches: (carrier: CarrierIdentity) => boolean;
  policyClass: TransferInventoryPolicyClass;
  action: TransferInventoryAction;
}>[] = [
  {
    name: "current profile identity field",
    matches: ({ table, columns }) => table === "partner_profiles"
      && columns.some((column) => ["display_name", "login_name_normalized"].includes(column)),
    policyClass: "subject_current",
    action: "move",
  },
  {
    name: "current profile member title",
    matches: ({ table, columns }) => table === "partner_profiles" && columns.includes("member_title"),
    policyClass: "subject_current",
    action: "move",
  },
  {
    name: "suggestion candidate membership requires recompute",
    matches: ({ table, columns }) => table === "partner_suggestion_item_members" && columns.includes("user_id"),
    policyClass: "pending_workflow",
    action: "manual_review",
  },
  {
    name: "suggestion candidate evidence requires recompute",
    matches: ({ table, columns }) => table === "partner_suggestion_runs" && columns.includes("first_user_id"),
    policyClass: "pending_workflow",
    action: "manual_review",
  },
  {
    name: "song history marked-by evidence",
    matches: ({ table, columns }) => table === "worship_song_history" && columns.includes("marked_by"),
    policyClass: "terminal_history",
    action: "preserve_history",
  },
  {
    name: "suggestion member array evidence",
    matches: ({ table, columns }) => table === "partner_suggestion_items" && columns.includes("member_ids"),
    policyClass: "terminal_history",
    action: "preserve_history",
  },
  {
    name: "active restoration hold blocker",
    matches: ({ table, columns }) => table === "rooms_restoration_holds" && columns.includes("displaced_user_id"),
    policyClass: "pending_workflow",
    action: "manual_review",
  },
  {
    name: "restoration hold terminal claim evidence",
    matches: ({ table, columns }) => table === "rooms_restoration_holds" && columns.includes("claimed_reservation_id"),
    policyClass: "terminal_history",
    action: "preserve_history",
  },
  {
    name: "terminal email change evidence",
    matches: ({ table, columns }) => table === "partner_email_change_requests" && /(?:completed|cancelled|expired|decided|closed)/i.test(columns.join(" ")),
    policyClass: "terminal_history",
    action: "preserve_history",
  },
  {
    name: "terminal reminder evidence",
    matches: ({ table, columns }) => /(?:reminder|notification)/i.test(table) && /(?:notified|sent|delivered|completed|cancelled|expired|terminal)/i.test(columns.join(" ")),
    policyClass: "terminal_history",
    action: "preserve_history",
  },
  {
    name: "terminal restoration hold evidence",
    matches: ({ table, columns }) => table === "rooms_restoration_holds" && /(?:claimed|released|expired|closed|terminal)/i.test(columns.join(" ")),
    policyClass: "terminal_history",
    action: "preserve_history",
  },
  {
    name: "immutable rooms calendar export history",
    matches: ({ table }) => table === "rooms_calendar_exports",
    policyClass: "terminal_history",
    action: "preserve_history",
  },
  {
    name: "role subject end and recreate",
    matches: ({ table, columns }) => /(?:leader|scoped|global).*appointment/i.test(table) && OWNER_COLUMN.test(columns.join(" ")) && !ACTOR_COLUMN.test(columns.join(" ")),
    policyClass: "subject_role",
    action: "end",
  },
  {
    name: "actor or history column",
    matches: ({ columns }) => ACTOR_COLUMN.test(columns.join(" ")),
    policyClass: "actor_history",
    action: "preserve_history",
  },
  {
    name: "invitation actor history",
    matches: ({ table, columns }) => table === "partner_invitations" && ACTOR_COLUMN.test(columns.join(" ")),
    policyClass: "actor_history",
    action: "preserve_history",
  },
  {
    name: "pending invitation recipient workflow",
    matches: ({ table, columns }) => table === "partner_invitations" && /(?:recipient|intended).*hash/i.test(columns.join(" ")),
    policyClass: "pending_workflow",
    action: "manual_review",
  },
  {
    name: "pending lifecycle or outbox workflow",
    matches: ({ table }) => PENDING_REVIEW_TABLE.test(table),
    policyClass: "pending_workflow",
    action: "manual_review",
  },
  {
    name: "module denial subject",
    matches: ({ table, columns }) => /module_denials$/i.test(table) && OWNER_COLUMN.test(columns.join(" ")) && !ACTOR_COLUMN.test(columns.join(" ")),
    policyClass: "subject_denial",
    action: "manual_review",
  },
  {
    name: "module grant subject",
    matches: ({ table, columns }) => /module_grants$/i.test(table) && OWNER_COLUMN.test(columns.join(" ")) && !ACTOR_COLUMN.test(columns.join(" ")),
    policyClass: "subject_grant",
    action: "merge",
  },
  {
    name: "immutable account transfer history",
    matches: ({ table }) => /^partner_account_transfer/i.test(table),
    policyClass: "terminal_history",
    action: "preserve_history",
  },
  {
    name: "private lifecycle effect history",
    matches: ({ table }) => /^partner_internal\./i.test(table),
    policyClass: "terminal_history",
    action: "preserve_history",
  },
  {
    name: "phone owner merge",
    matches: ({ table, columns }) => /phone/i.test(table) && OWNER_COLUMN.test(columns.join(" ")) && !ACTOR_COLUMN.test(columns.join(" ")) && !/(?:verification|attempt|challenge)/i.test(table),
    policyClass: "subject_phone",
    action: "merge",
  },
  {
    name: "immutable actor and event history",
    matches: ({ table }) => EXPLICIT_HISTORY_TABLE.test(table) || HISTORY_TABLE.test(table),
    policyClass: "terminal_history",
    action: "preserve_history",
  },
  {
    name: "terminal token or session evidence",
    matches: ({ table, columns }) => /(?:token|session|credential|passkey)/i.test(`${table} ${columns.join(" ")}`) && /(?:consumed|expired|invalidated|revoked|completed|terminal)/i.test(columns.join(" ")),
    policyClass: "secret_terminal",
    action: "preserve_history",
  },
  {
    name: "terminal secret evidence",
    matches: ({ table, columns }) => /(?:token|session|credential|passkey)/i.test(`${table} ${columns.join(" ")}`) && /(?:consumed|expired|invalidated|revoked|completed|terminal)/i.test(`${table} ${columns.join(" ")}`),
    policyClass: "secret_terminal",
    action: "preserve_history",
  },
  {
    name: "open secret token or session",
    matches: ({ table, columns }) => /(?:token|session|credential|passkey)/i.test(`${table} ${columns.join(" ")}`),
    policyClass: "secret_open",
    action: "revoke",
  },
  {
    name: "non-transferable authentication evidence",
    matches: ({ table }) => NEVER_MOVE_TABLE.test(table),
    policyClass: "secret_terminal",
    action: "revoke",
  },
  {
    name: "active secret-bearing feed or export requires revocation review",
    matches: ({ table, columns }) => isSensitive(columns.join(" "), table) && /(?:feed|export)/i.test(`${table} ${columns.join(" ")}`),
    policyClass: "pending_workflow",
    action: "manual_review",
  },
  {
    name: "secret-bearing authentication material",
    matches: ({ table, columns }) => isSensitive(columns.join(" "), table),
    policyClass: "secret_open",
    action: "revoke",
  },
  {
    name: "explicit manual-review blocker",
    matches: ({ table }) => BLOCKER_TABLE.test(table) || /module_denials$/i.test(table),
    policyClass: "pending_workflow",
    action: "manual_review",
  },
  {
    name: "current account owner",
    matches: ({ referencedTable, columns }) => referencedTable === "partner_profiles" && !ACTOR_COLUMN.test(columns.join(" ")),
    policyClass: "subject_current",
    action: "move",
  },
];

export function expectedAccountTransferPolicy(carrier: CarrierIdentity): TransferCarrierPolicy {
  const rule = EXPLICIT_CARRIER_ACTION_RULES.find((candidate) => candidate.matches(carrier));
  if (rule) return { policyClass: rule.policyClass, action: rule.action, rule: rule.name };
  return { policyClass: "terminal_history", action: "preserve", rule: "default immutable evidence" };
}

export function expectedAccountTransferAction(carrier: CarrierIdentity): TransferInventoryAction {
  return expectedAccountTransferPolicy(carrier).action;
}

function carrierIsRelevant(carrierKind: TransferCarrierKind): boolean {
  return carrierKind === "direct_fk" || carrierKind === "array" || carrierKind === "json" ||
    carrierKind === "polymorphic" || carrierKind === "contact_hash" || carrierKind === "secret_adjacent" ||
    carrierKind === "free_text" || carrierKind === "revision";
}

function migrationOrdinal(filename: string): number | undefined {
  const match = filename.match(/^(\d{3})_[a-z0-9_]+\.sql$/);
  if (!match) return undefined;
  return Number(match[1]);
}

function reviewedCarrierError(filename: string): Error {
  return new Error(`Account transfer inventory has unreviewed identity carriers in ${filename}`);
}

function denormalizedKind(column: ParsedColumn): TransferCarrierKind | undefined {
  const type = column.typeText.toLowerCase();
  if (/\bjsonb?\b/.test(type)) return "json";
  if (/\[\]|\barray\b/.test(type)) return "array";
  if (/(?:contact|email|phone).*hash|hash.*(?:contact|email|phone)/i.test(column.column)) return "contact_hash";
  if (isSensitive(column.column, column.table)) return "secret_adjacent";
  if (column.column !== "id" && /(?:^|_)(?:user|member|profile|actor|owner|subject|recipient|requester|target|presider|resource|entity|object|parent|source|destination|provider|contact|invitation|request)_?ids?$/i.test(column.column)) return "polymorphic";
  if (TEXT_CARRIER_COLUMN.test(column.column) && /(?:text|char|varchar|bytea)/i.test(type)) return "free_text";
  return undefined;
}

const STATIC_CARRIERS: readonly Omit<TransferInventoryItem, "sourceLine">[] = [
  {
    key: "000:partner-profiles-tombstone",
    migration: "000_base_schema.sql",
    table: "partner_profiles",
    columns: ["id", "lifecycle_state", "transfer_in_progress"],
    carrierKind: "revision",
    policyClass: "revision",
    action: "tombstone",
    ...POLICY_TEXT.tombstone,
  },
  {
    key: "000:pending-invitations",
    migration: "000_base_schema.sql",
    table: "partner_invitations",
    columns: ["state", "recipient_email_hash", "token_hash"],
    carrierKind: "secret_adjacent",
    policyClass: "pending_workflow",
    action: "cancel",
    ...POLICY_TEXT.cancel,
  },
  {
    key: "041:rooms-calendar-exports",
    migration: "041_rooms_day_of_tools.sql",
    table: "rooms_calendar_exports",
    columns: ["user_id", "calendar_url", "created_at"],
    carrierKind: "revision",
    policyClass: "terminal_history",
    action: "preserve_history",
    ...POLICY_TEXT.preserve_history,
  },
  {
    key: "041:active-restoration-holds",
    migration: "040_rooms_priority_overrides.sql",
    table: "rooms_restoration_holds",
    columns: ["state=open", "displaced_user_id", "expires_at"],
    carrierKind: "direct_fk",
    policyClass: "pending_workflow",
    action: "manual_review",
    ...POLICY_TEXT.manual_review,
  },
  {
    key: "041:terminal-restoration-holds",
    migration: "040_rooms_priority_overrides.sql",
    table: "rooms_restoration_holds",
    columns: ["state=claimed|expired", "displaced_user_id", "claimed_at"],
    carrierKind: "revision",
    policyClass: "terminal_history",
    action: "preserve_history",
    ...POLICY_TEXT.preserve_history,
  },
  {
    key: "041:pending-reminders",
    migration: "041_rooms_day_of_tools.sql",
    table: "rooms_reservation_reminders",
    columns: ["notified_at IS NULL", "user_id", "enabled"],
    carrierKind: "direct_fk",
    policyClass: "pending_workflow",
    action: "manual_review",
    ...POLICY_TEXT.manual_review,
  },
  {
    key: "041:terminal-reminder-evidence",
    migration: "041_rooms_day_of_tools.sql",
    table: "rooms_reservation_reminders",
    columns: ["notified_at IS NOT NULL", "user_id", "notification_id"],
    carrierKind: "revision",
    policyClass: "terminal_history",
    action: "preserve_history",
    ...POLICY_TEXT.preserve_history,
  },
  {
    key: "044:pending-lifecycle-reviews",
    migration: "044_admin_account_lifecycle.sql",
    table: "partner_account_lifecycle_reviews",
    columns: ["state", "expected_account_revision"],
    carrierKind: "revision",
    policyClass: "pending_workflow",
    action: "manual_review",
    ...POLICY_TEXT.manual_review,
  },
  {
    key: "044:terminal-lifecycle-reviews",
    migration: "044_admin_account_lifecycle.sql",
    table: "partner_account_lifecycle_reviews",
    columns: ["state", "decided_at", "decided_by_user_id"],
    carrierKind: "revision",
    policyClass: "terminal_history",
    action: "preserve_history",
    ...POLICY_TEXT.preserve_history,
  },
  {
    key: "044:terminal-lifecycle-events",
    migration: "044_admin_account_lifecycle.sql",
    table: "partner_account_lifecycle_events",
    columns: ["event_type", "account_revision", "lifecycle_version"],
    carrierKind: "revision",
    policyClass: "terminal_history",
    action: "preserve_history",
    ...POLICY_TEXT.preserve_history,
  },
  {
    key: "044:pending-email-change",
    migration: "044_admin_account_lifecycle.sql",
    table: "partner_email_change_requests",
    columns: ["state", "old_token_hash", "new_token_hash", "old_email_ciphertext", "new_email_ciphertext"],
    carrierKind: "secret_adjacent",
    policyClass: "pending_workflow",
    action: "manual_review",
    ...POLICY_TEXT.manual_review,
  },
  {
    key: "044:terminal-email-change",
    migration: "044_admin_account_lifecycle.sql",
    table: "partner_email_change_requests",
    columns: ["state=completed|cancelled|expired", "old_token_hash", "new_token_hash"],
    carrierKind: "secret_adjacent",
    policyClass: "terminal_history",
    action: "preserve_history",
    ...POLICY_TEXT.preserve_history,
  },
  {
    key: "027:open-email-auth-tokens",
    migration: "027_email_sign_in_and_passwords.sql",
    table: "partner_email_auth_tokens",
    columns: ["consumed_at IS NULL", "invalidated_at IS NULL", "token_hash"],
    carrierKind: "secret_adjacent",
    policyClass: "secret_open",
    action: "revoke",
    ...POLICY_TEXT.revoke,
  },
  {
    key: "027:terminal-email-auth-tokens",
    migration: "027_email_sign_in_and_passwords.sql",
    table: "partner_email_auth_tokens",
    columns: ["consumed_at IS NOT NULL OR invalidated_at IS NOT NULL", "token_hash"],
    carrierKind: "secret_adjacent",
    policyClass: "secret_terminal",
    action: "preserve_history",
    ...POLICY_TEXT.preserve_history,
  },
  {
    key: "044:live-outbox-states",
    migration: "044_admin_account_lifecycle.sql",
    table: "partner_outbox",
    columns: ["state", "claim_token_hash", "token_hash", "payload"],
    carrierKind: "secret_adjacent",
    policyClass: "pending_workflow",
    action: "manual_review",
    ...POLICY_TEXT.manual_review,
  },
  {
    key: "044:terminal-outbox-evidence",
    migration: "044_admin_account_lifecycle.sql",
    table: "partner_outbox",
    columns: ["accepted", "failed", "unknown", "cancelled"],
    carrierKind: "revision",
    policyClass: "terminal_history",
    action: "preserve_history",
    ...POLICY_TEXT.preserve_history,
  },
  {
    key: "044:partner-internal-effects",
    migration: "044_admin_account_lifecycle.sql",
    table: "partner_internal",
    columns: ["transaction_id", "user_id", "actor_user_id", "user_ids"],
    carrierKind: "revision",
    policyClass: "terminal_history",
    action: "preserve_history",
    ...POLICY_TEXT.preserve_history,
  },
  {
    key: "044:opaque-account-revisions",
    migration: "044_admin_account_lifecycle.sql",
    table: "partner_profiles",
    columns: ["lifecycle_version", "account_revision", "transfer_revision", "auth_generation"],
    carrierKind: "revision",
    policyClass: "revision",
    action: "preserve_history",
    ...POLICY_TEXT.preserve_history,
  },
  {
    key: "045:secret-free-journal",
    migration: "045_account_transfers.sql",
    table: "partner_internal.account_transfer_journal",
    columns: ["row_id", "column_name", "before_digest", "after_digest"],
    carrierKind: "revision",
    policyClass: "terminal_history",
    action: "preserve_history",
    ...POLICY_TEXT.preserve_history,
  },
];

function stableDirectKey(filename: string, fk: ParsedForeignKey): string {
  return `${filename}:fk:${fk.table}:${fk.columns.join(",")}->${fk.referencedTable}(${fk.referencedColumns.join(",")})`;
}

function stableDenormalizedKey(filename: string, column: ParsedColumn): string {
  return `${filename}:carrier:${column.table}:${column.column}`;
}

function withPolicy(
  source: PartnerMigrationSource,
  sourceLine: number,
  identity: Pick<TransferInventoryItem, "key" | "table" | "columns" | "carrierKind" | "referencedTable" | "referencedColumns">,
  policy: TransferCarrierPolicy,
): TransferInventoryItem {
  return {
    ...identity,
    migration: source.filename,
    sourceLine,
    policyClass: policy.policyClass,
    action: policy.action,
    ...POLICY_TEXT[policy.action],
  };
}

function canonicalInventoryRecord(item: TransferInventoryItem): Record<string, unknown> {
  return {
    key: item.key,
    migration: item.migration,
    sourceLine: item.sourceLine,
    table: item.table,
    columns: [...item.columns],
    carrierKind: item.carrierKind,
    policyClass: item.policyClass,
    referencedTable: item.referencedTable ?? null,
    referencedColumns: item.referencedColumns ? [...item.referencedColumns] : [],
    action: item.action,
    collisionRule: item.collisionRule,
    historyRule: item.historyRule,
    lockRule: item.lockRule,
    freezeRule: item.freezeRule,
    reversalRule: item.reversalRule,
  };
}

function accountTransferCarrierPolicyDigest(items: readonly TransferInventoryItem[]): string {
  return createHash("sha256")
    .update(items.map((item) => JSON.stringify(canonicalInventoryRecord(item))).sort().join("\n"), "utf8")
    .digest("hex");
}

// Explicit per-migration carrier-policy anchors. A new migration filename is
// not reviewable merely because it was discovered or added to a caller set.
export const ACCOUNT_TRANSFER_REVIEWED_POLICY_ANCHORS: Readonly<Record<string, string>> = Object.freeze({
  "000_base_schema.sql": "1683ddc0d1c6794d8920643d74c2e4cb7a55cbc6aa40e05d54501376aa57890b",
  "001_identity_and_authorization.sql": "83f9f2b02c322ec033ab4dccec8fad7588c9a8a5f77d129e40be733fc6aca94c",
  "002_webauthn_sessions_and_recovery.sql": "a7e80238a6d0861fba4cac8edc400693f2f4e2f78ff1e2e212713885c2595ae7",
  "003_contacts_rate_limits_and_sharing.sql": "f47e8db927fff2747e1b616e6b2a3fcea29882325c6096ceb2a7c3d1875f4f11",
  "004_availability_suggestions_and_assignment_history.sql": "30e6bf53322470b4fed7f868428602f5a107e875187500bcfa6b9f9e382baa38",
  "005_launch_workflows.sql": "4261a8a152bd1d450f30a8a4765cd6c61676b0d7548e93b81be3c8106ed4574b",
  "007_phone_verification.sql": "f26ec045de4488d84fda0fbfd7e2fe8f4a5e4d2d92e153069392b80b6344ebef",
  "008_manual_invitation_labels.sql": "1a882341f397b9f6a877deb0b9f317f7ac75ffc02bcdb89b9c844869ceb24fbf",
  "009_location_request_details.sql": "89efaa269bdd86cf281643990b38146fb8e93b4a9e533ef9fc46a05350b6ccf4",
  "010_region_favorites.sql": "267ab52ac5ba8053faf782c82195407fd87207f94813e17874b0c521df5233f7",
  "012_legacy_security_boundary.sql": "fc39cbe764447d1471c5fa73390cc8eafc447ce64c1f4c601726b436c80f0d21",
  "013_management_titles_and_pin_access.sql": "b4f0a2c4fd7d7a2421e58d4915377649f0e4883861aa8e07f3a4456cbd60f9e0",
  "014_identity_sessions_and_invitation_delivery.sql": "537256cdf79071cc552d392e4540c07e6de5d96db8fdc43765ddb8e2413de5fd",
  "015_support_deletion_and_tombstones.sql": "44f001296a915e44aea187d788c52ed80ec8a34be9e8c4f3e993f3528480c65b",
  "016_preaching_companion.sql": "55063389853ba33e0277c484daf1a2026c4af7c7b21df1165b8b21dbc327cde7",
  "018_preaching_counts.sql": "fd1995feb3d1c01c27b5c94b8ba5e0bf10caef5103ec18dacdeb9a814f2c62da",
  "019_seven_day_member_scheduling.sql": "03659749e70fbe4036265f0d37b9aff6a16be8297bf46bc1e1f7af840d6a4709",
  "020_member_profile_calendar_and_contact_defaults.sql": "998489f92fd46286dd2dd0861ed39bdd025950e2d7a6b3715f47fa7b7f512559",
  "021_reusable_group_join_links.sql": "028a8cc829bdb23d1cd9b5209d8bcb036605e45cde7c48544bef69c3c7c2b494",
  "022_worship_duty.sql": "f7b375efea5c72c3e8918df6e2dddcb93173ce7e5a135006df954294dee3963f",
  "023_lv_zion_retention.sql": "edfe7ab1919ece11f1d57e08bd11d0d1658fcbc2ab79979938e0826ed5403b83",
  "024_worship_invitations.sql": "b45be7dd3cac572082bfb499c559e81bac60f4e656277bebd561aa8640177421",
  "025_worship_release_integrity.sql": "5871fa11449f70b921085e3427511ccbe4daf9d1752ae05f84499ab92c1f6c23",
  "026_study_rooms.sql": "7e3d86dff32e1b0b1159429e5f8d2c7589db248a23fff37c299f00e1edb942f4",
  "027_email_sign_in_and_passwords.sql": "75debce4d8664059e475bacde0945d84bfafc0a9afb73d3e097ee0e6d9323e00",
  "028_access_requests.sql": "27b0af56bd415bf47aefbfd11644290dd3166ad3859e46d304d9934be48bb79b",
  "030_song_module.sql": "3406f6fc203be7dc966b0de954c884a0be2581112fe89851e9d56d347038c94c",
  "032_module_grants.sql": "4b2b5bc7580c66789f155bc47cb7a115261b4fe6a54997efa6290b1946d31c8e",
  "033_worship_design_function.sql": "ad19a90f091cefdb1f2d09a800ec8c90ff68df07a2b734b555816b46f73dc995",
  "034_worship_support_context.sql": "55c8a881082f6c0e11c04f8b36c991d28b5e0e9ee43579738c50d515f5ad8c8c",
  "036_worship_usage_privacy.sql": "9b6f674681cb2cbcf9155961a0f0089d2168fa76b522b0a85e2262698611a4ef",
  "039_rooms_access_resource_foundations.sql": "55292f4f9e81da98a8c2b200115b921f5ba6a964428f74b5693724d9cf5dd985",
  "040_rooms_priority_overrides.sql": "9fa5feadb43a0e2789876162428703dfc7fae607b1b0becc83702c514037c6fb",
  "041_rooms_day_of_tools.sql": "4794456551ce2570ee12e0299d19d31331833e128fd75b07fdc5737061e622cd",
  "042_worship_backup_receipts.sql": "abc8775f9670e749e0acc1e98af1350d519b9be8e6358c12b8812caf87bbcbe8",
  "043_module_catalog.sql": "a7a9337065c8fd2b18663eb116541a1fbc99c851a876560c25631d8b4703d33c",
  "044_admin_account_lifecycle.sql": "ad5be0a9f13b44f88e740a29b20629d5a0587c035321f0b285b1ad47f3a8d087",
  "045_account_transfers.sql": "d78e85cdb4751b209386eba5872cd7f34b84bf4229cc5a6317768ff264e035c6",
  "047_admin_support_sessions.sql": "1d31d92c43276df147bd94585f05860f6532691c1f5cc56b3f667147be6dcb72",
  // 048 carries no account identity at all. Its projection is keyed by the
  // source's own service id and stores assignment NAMES as bounded text, and
  // its mapping table references a worship roster entry rather than a profile,
  // so nothing here is a partner_profiles carrier for a transfer to move. The
  // parsed carriers are the bounded label columns, the source ids, and the
  // roster, department, and self references, all reviewed as immutable
  // evidence.
  //
  // One quirk worth naming so a later reviewer is not puzzled by the fixture:
  // `worship_firebase_sync_member_mappings` matches SECRET_COLUMN by accident,
  // because "mappings" contains "pin". That pushes the mapping table's columns
  // into the secret-bearing class and the `revoke` action. The name is kept as
  // it is: `revoke` is the more conservative of the two candidate policies for
  // a revocable mapping row, and renaming a table to dodge a fail-closed
  // heuristic would trade an accurate name for a weaker classification.
  "048_worship_firebase_sync.sql": "bd316ba370b9b2f8ac1341dca1e40987abcc80fae7af46eace8e69dc75b015f0",
  // 049 adds the Worship schedule authority row, its transition ledger, and a
  // per-version snapshot of an authored service. Two columns name a profile:
  // `worship_authority_transitions.actor_user_id` and
  // `worship_service_revisions.actor_user_id`. Both sit on tables the
  // migration makes append-only with their own BEFORE UPDATE OR DELETE
  // triggers, so each is reviewed as immutable evidence and preserved rather
  // than moved. `worship_authority_state` names no account at all: it holds a
  // source, a revision, a counter, and two hashes, so a transfer has nothing
  // there to touch.
  "049_worship_authority.sql": "d43d7672d347b4307513506bc15c1f1e01b49d41e75e4733b6c234900483cb21",
});

export function buildAccountTransferInventory(
  sources: readonly PartnerMigrationSource[],
  options: AccountTransferInventoryBuildOptions = {},
): TransferInventoryItem[] {
  const result: TransferInventoryItem[] = [];
  for (const source of sources) {
    const ordinal = migrationOrdinal(source.filename);
    if (ordinal === undefined) continue;
    const parsed = parseMigration(source);
    const sourceItemStart = result.length;
    const hasRelevantCarrier = parsed.foreignKeys.length > 0 || parsed.columns.some((column) => {
      const carrierKind = denormalizedKind(column);
      return carrierKind !== undefined && carrierIsRelevant(carrierKind);
    });
    const explicitlyReviewed = options.reviewedMigrationFilenames?.has(source.filename)
      && ACCOUNT_TRANSFER_REVIEWED_MIGRATION_FILENAME_SET.has(source.filename);
    if (hasRelevantCarrier && !explicitlyReviewed) {
      throw reviewedCarrierError(source.filename);
    }
    const seen = new Map<string, number>();
    for (const fk of parsed.foreignKeys) {
      const baseKey = stableDirectKey(source.filename, fk);
      const occurrence = (seen.get(baseKey) ?? 0) + 1;
      seen.set(baseKey, occurrence);
      const key = occurrence === 1 ? baseKey : `${baseKey}#${occurrence}`;
      result.push(withPolicy(
        source,
        lineNumber(maskSql(source.sql), fk.offset),
        {
          key,
          table: fk.table,
          columns: fk.columns,
          carrierKind: "direct_fk",
          referencedTable: fk.referencedTable,
          referencedColumns: fk.referencedColumns,
        },
        expectedAccountTransferPolicy({
          table: fk.table,
          columns: fk.columns,
          carrierKind: "direct_fk",
          referencedTable: fk.referencedTable,
        }),
      ));
    }
    const directFkColumns = new Set(
      parsed.foreignKeys.flatMap((fk) => fk.columns.map((column) => `${fk.table}:${column}`)),
    );
    for (const column of parsed.columns) {
      if (column.reference || directFkColumns.has(`${column.table}:${column.column}`)) continue;
      const carrierKind = denormalizedKind(column);
      if (!carrierKind) continue;
      const key = stableDenormalizedKey(source.filename, column);
      if (result.some((item) => item.key === key)) continue;
      const policy = expectedAccountTransferPolicy({
        table: column.table,
        columns: [column.column],
        carrierKind,
      });
      result.push(withPolicy(
        source,
        lineNumber(maskSql(source.sql), column.offset),
        { key, table: column.table, columns: [column.column], carrierKind },
        policy,
      ));
    }
    if (hasRelevantCarrier) {
      const expectedAnchor = ACCOUNT_TRANSFER_REVIEWED_POLICY_ANCHORS[source.filename];
      const actualAnchor = accountTransferCarrierPolicyDigest(result.slice(sourceItemStart));
      if (!expectedAnchor || actualAnchor !== expectedAnchor) {
        // The actual anchor is named so a reviewer who has read the new
        // migration can see exactly what they are being asked to sign off,
        // matching how the manifest and inventory digest errors already read.
        throw new Error(
          `Account transfer carrier-policy fixture is not explicitly reviewed: ${source.filename} (${actualAnchor})`,
        );
      }
    }
  }
  for (const staticCarrier of STATIC_CARRIERS) {
    result.push({ ...staticCarrier, sourceLine: 1 });
  }
  return result.sort((left, right) => left.key.localeCompare(right.key));
}

export function serializeAccountTransferInventoryKeys(items: readonly TransferInventoryItem[]): string {
  return items.map((item) => item.key).sort().join("\n");
}

export function serializeAccountTransferInventory(items: readonly TransferInventoryItem[]): string {
  return items.map((item) => JSON.stringify(canonicalInventoryRecord(item))).sort().join("\n");
}

export function accountTransferInventoryDigest(items: readonly TransferInventoryItem[]): string {
  return createHash("sha256").update(serializeAccountTransferInventory(items), "utf8").digest("hex");
}

export async function loadAccountTransferInventory(
  migrationDirectory = join(process.cwd(), "migrations", "partner"),
): Promise<TransferInventoryItem[]> {
  const { buildPartnerMigrationManifest, loadPartnerMigrations } = await import("../../../scripts/partner-migration-manifest.mjs");
  const migrations = await loadPartnerMigrations({ directory: migrationDirectory });
  const manifest = buildPartnerMigrationManifest(migrations);
  if (manifest.digest !== ACCOUNT_TRANSFER_REVIEWED_MANIFEST_DIGEST) {
    throw new Error(`Account transfer inventory manifest is not explicitly reviewed: ${manifest.digest}`);
  }
  const reviewedMigrationFilenames: Set<string> = new Set(ACCOUNT_TRANSFER_REVIEWED_MIGRATION_FILENAMES);
  const discoveredMigrationFilenames = new Set(migrations.map((migration) => migration.filename));
  const unreviewedFilenames = [...discoveredMigrationFilenames].filter(
    (filename) => !reviewedMigrationFilenames.has(filename),
  );
  if (unreviewedFilenames.length > 0) {
    throw new Error(`Account transfer inventory has unreviewed migration filenames: ${unreviewedFilenames.join(", ")}`);
  }
  const inventory = buildAccountTransferInventory(
    migrations.map((migration) => ({ filename: migration.filename, sql: migration.sqlText ?? new TextDecoder().decode(migration.bytes) })),
    { reviewedMigrationFilenames },
  );
  const digest = accountTransferInventoryDigest(inventory);
  if (digest !== ACCOUNT_TRANSFER_INVENTORY_DIGEST) {
    throw new Error(`Account transfer identity carriers are not explicitly reviewed: ${digest}`);
  }
  return inventory;
}

export const ACCOUNT_TRANSFER_REQUIRED_POLICY_ANCHORS = Object.freeze([
  "000:partner-profiles-tombstone",
  "000:pending-invitations",
  "041:rooms-calendar-exports",
  "041:active-restoration-holds",
  "041:terminal-restoration-holds",
  "041:pending-reminders",
  "041:terminal-reminder-evidence",
  "044:pending-lifecycle-reviews",
  "044:terminal-lifecycle-reviews",
  "044:terminal-lifecycle-events",
  "044:pending-email-change",
  "044:terminal-email-change",
  "044:live-outbox-states",
  "044:terminal-outbox-evidence",
  "044:partner-internal-effects",
  "044:opaque-account-revisions",
  "027:open-email-auth-tokens",
  "027:terminal-email-auth-tokens",
  "045:secret-free-journal",
]);

export const ACCOUNT_TRANSFER_EXPECTED_POLICY_FIXTURE = Object.freeze([
  { key: "004_availability_suggestions_and_assignment_history.sql:carrier:partner_suggestion_items:member_ids", policyClass: "terminal_history", action: "preserve_history" },
  { key: "027_email_sign_in_and_passwords.sql:fk:partner_email_auth_tokens:user_id->partner_profiles(id)", policyClass: "secret_open", action: "revoke" },
  { key: "030_song_module.sql:carrier:worship_song_history:marked_by", policyClass: "terminal_history", action: "preserve_history" },
  { key: "040_rooms_priority_overrides.sql:fk:rooms_restoration_holds:displaced_user_id->partner_profiles(id)", policyClass: "pending_workflow", action: "manual_review" },
  { key: "041:active-restoration-holds", policyClass: "pending_workflow", action: "manual_review" },
  { key: "041:terminal-restoration-holds", policyClass: "terminal_history", action: "preserve_history" },
  { key: "041:pending-reminders", policyClass: "pending_workflow", action: "manual_review" },
  { key: "041:terminal-reminder-evidence", policyClass: "terminal_history", action: "preserve_history" },
  { key: "044:pending-email-change", policyClass: "pending_workflow", action: "manual_review" },
  { key: "044:terminal-email-change", policyClass: "terminal_history", action: "preserve_history" },
  { key: "044:live-outbox-states", policyClass: "pending_workflow", action: "manual_review" },
  { key: "044:terminal-outbox-evidence", policyClass: "terminal_history", action: "preserve_history" },
  { key: "027:open-email-auth-tokens", policyClass: "secret_open", action: "revoke" },
  { key: "027:terminal-email-auth-tokens", policyClass: "secret_terminal", action: "preserve_history" },
]);

export const ACCOUNT_TRANSFER_REVIEWED_MANIFEST_DIGEST = "87bed9b0d1448e078ac78fd84eee69476129a396da0cecbf2f28e26c0752a5cd";

// Updated only when the reviewed carrier-policy fixture changes. Serialization
// includes every parsed carrier and every policy field, so a new carrier cannot
// pass without an explicit migration filename and digest update.
export const ACCOUNT_TRANSFER_INVENTORY_DIGEST = "f3215411bd3fb86a1412d73f65038ae203ccb2f81df331a59d4cc54c676d5dab";
