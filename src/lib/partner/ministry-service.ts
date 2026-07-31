import { isCompanionPilotAgeGroup } from "./companion-access";
import { normalizeNorthAmericanPhone } from "./contact";
import { newId } from "./crypto";
import { getPartnerDb, type PartnerSql } from "./db";
import { compactMemberNames } from "./display-names";
import { requirePhoneNotBlocked } from "./dnc";
import {
  decryptMinistryPayload,
  encryptMinistryPayload,
  type EncryptedMinistryPayload,
  type MinistrySensitivePayload,
} from "./ministry-crypto";
import {
  CONTACT_VISIBILITIES,
  MINISTRY_CONTACT_STATUSES,
  MINISTRY_CURRICULUM_KEYS,
  MINISTRY_EVENT_TYPES,
  PREACHING_COUNT_GROUPS,
  PartnerError,
  type AssignmentReport,
  type CompletedMinistrySubject,
  type ContactVisibility,
  type MinistryContact,
  type MinistryContactCollaborator,
  type MinistryContactStatus,
  type MinistryCurriculumKey,
  type MinistryEvent,
  type MinistryEventType,
  type PartnerActor,
  type PreachingCount,
  type PreachingCountCategory,
  type PreachingCountSegment,
} from "./types";

type Row = Record<string, unknown>;

const CURRICULUM_LENGTHS: Record<MinistryCurriculumKey, number> = {
  ea: 50,
  som: 20,
  pa: 50,
};

const PREACHING_COUNT_KEYS = new Set<string>(
  PREACHING_COUNT_GROUPS.flatMap((group) =>
    group.segments.map((segment) => `${group.key}:${segment.key}`),
  ),
);

function now(): string {
  return new Date().toISOString();
}

function requiredId(value: unknown, label: string): string {
  if (typeof value !== "string" || !/^[a-z]+_[a-f0-9]{32}$/.test(value)) {
    throw new PartnerError("invalid_request", `Invalid ${label}.`);
  }
  return value;
}

function cleanText(
  value: unknown,
  label: string,
  maximum: number,
  required = false,
): string {
  const text = typeof value === "string" ? value.trim().replace(/\s+/g, " ") : "";
  if (required && text.length < 2) {
    throw new PartnerError("invalid_request", `${label} is required.`);
  }
  if (text.length > maximum) {
    throw new PartnerError("invalid_request", `${label} must be ${maximum} characters or fewer.`);
  }
  return text;
}

function optionalDateTime(value: unknown, label: string): string | null {
  if (value === null || value === undefined || value === "") return null;
  if (typeof value !== "string") {
    throw new PartnerError("invalid_request", `${label} is invalid.`);
  }
  const parsed = new Date(value);
  if (!Number.isFinite(parsed.getTime())) {
    throw new PartnerError("invalid_request", `${label} is invalid.`);
  }
  return parsed.toISOString();
}

function responseRating(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  const rating = Number(value);
  if (!Number.isInteger(rating) || rating < 1 || rating > 5) {
    throw new PartnerError("invalid_request", "Response rating must be from 1 to 5.");
  }
  return rating;
}

function toIso(value: unknown): string {
  return new Date(String(value)).toISOString();
}

function dateOnly(value: unknown): string {
  return String(value).slice(0, 10);
}

function payloadFromRow(row: Row, context: string): MinistrySensitivePayload {
  return decryptMinistryPayload(
    {
      ciphertext: Buffer.from(row.encrypted_payload as Uint8Array),
      iv: Buffer.from(row.encryption_iv as Uint8Array),
      authTag: Buffer.from(row.encryption_auth_tag as Uint8Array),
      keyVersion: Number(row.encryption_key_version),
    },
    context,
  );
}

function payloadValues(encrypted: EncryptedMinistryPayload): unknown[] {
  return [
    encrypted.ciphertext,
    encrypted.iv,
    encrypted.authTag,
    encrypted.keyVersion,
  ];
}

async function ministryAudit(
  db: PartnerSql,
  actor: PartnerActor,
  action: string,
  resourceType: "ministry_contact" | "ministry_event" | "assignment_report",
  resourceId: string,
  facts: Record<string, unknown> = {},
): Promise<void> {
  const ageGroupId = actor.capabilities.activeRosterPlacement?.ageGroupId ?? null;
  await db.run(
    `INSERT INTO partner_audit_events
      (id, actor_user_id, age_group_id, action, resource_type, resource_id, before_json, after_json, created_at)
     VALUES (?, ?, ?, ?, ?, ?, NULL, ?, ?)`,
    [
      newId("aud"),
      actor.user.id,
      ageGroupId,
      action,
      resourceType,
      resourceId,
      JSON.stringify(facts),
      now(),
    ],
  );
}

interface Placement {
  ageGroupId: string;
  groupId: string;
}

async function currentPlacement(db: PartnerSql, userId: string): Promise<Placement | null> {
  const row = db.dialect === "postgres"
    ? await db.get<Row>(
      `SELECT age_group_id, group_id
         FROM partner_roster_placements
        WHERE user_id = ? AND ended_at IS NULL`,
      [userId],
    )
    : await db.get<Row>(
      `SELECT age_group_id, group_id
         FROM partner_memberships
        WHERE user_id = ? AND active = 1 AND age_group_id IS NOT NULL AND group_id IS NOT NULL`,
      [userId],
    );
  return row
    ? { ageGroupId: String(row.age_group_id), groupId: String(row.group_id) }
    : null;
}

async function requirePilotPlacement(
  db: PartnerSql,
  actor: PartnerActor,
): Promise<Placement> {
  if (process.env.PREACHING_COMPANION_ENABLED !== "true") {
    throw new PartnerError("not_found", "Resource not found.", 404);
  }
  const placement = await currentPlacement(db, actor.user.id);
  if (!placement) {
    throw new PartnerError("not_found", "Resource not found.", 404);
  }
  // One authority decides confinement for the whole Companion: contacts here
  // and scheduling in companion-access. No pilot age group configured means the
  // Companion is open to every age group; a configured value still confines
  // contacts to that age group, and a malformed one confines and matches
  // nothing so a typo in the environment can never open the module.
  if (!isCompanionPilotAgeGroup(placement.ageGroupId)) {
    throw new PartnerError(
      "pilot_unavailable",
      "Contacts are currently available only to the Male Young Adults pilot.",
      403,
    );
  }
  return placement;
}

type AccessReason = "owner" | "collaborator" | "group";

async function accessReason(
  db: PartnerSql,
  actor: PartnerActor,
  contact: Row,
  actorPlacement?: Placement,
): Promise<AccessReason | null> {
  const placement = actorPlacement ?? await currentPlacement(db, actor.user.id);
  if (!placement || placement.ageGroupId !== String(contact.age_group_id)) return null;
  if (String(contact.owner_user_id) === actor.user.id) return "owner";
  const collaborator = await db.get<Row>(
    `SELECT contact_id
       FROM partner_ministry_contact_collaborators
      WHERE contact_id = ? AND user_id = ? AND removed_at IS NULL`,
    [contact.id, actor.user.id],
  );
  if (collaborator) return "collaborator";
  if (contact.visibility !== "group") return null;
  const ownerPlacement = await currentPlacement(db, String(contact.owner_user_id));
  return ownerPlacement &&
    ownerPlacement.ageGroupId === placement.ageGroupId &&
    ownerPlacement.groupId === placement.groupId
    ? "group"
    : null;
}

async function contactRowForAccess(
  db: PartnerSql,
  actor: PartnerActor,
  contactId: string,
  forUpdate = false,
): Promise<{ row: Row; reason: AccessReason; placement: Placement }> {
  const placement = await requirePilotPlacement(db, actor);
  const row = await db.get<Row>(
    `SELECT *
       FROM partner_ministry_contacts
      WHERE id = ? AND archived_at IS NULL${forUpdate && db.dialect === "postgres" ? " FOR UPDATE" : ""}`,
    [contactId],
  );
  if (!row) throw new PartnerError("not_found", "Resource not found.", 404);
  const reason = await accessReason(db, actor, row, placement);
  if (!reason) throw new PartnerError("not_found", "Resource not found.", 404);
  return { row, reason, placement };
}

async function collaboratorsForContacts(
  db: PartnerSql,
  contactIds: readonly string[],
  viewerId: string,
  ageGroupId: string,
): Promise<Map<string, MinistryContactCollaborator[]>> {
  const result = new Map<string, MinistryContactCollaborator[]>();
  if (contactIds.length === 0) return result;
  const placeholders = contactIds.map(() => "?").join(",");
  const rows = await db.all<Row>(
    `SELECT collaborator.contact_id, collaborator.user_id, collaborator.source,
            collaborator.collaborator_role,
            profile.display_name
       FROM partner_ministry_contact_collaborators collaborator
       JOIN partner_profiles profile ON profile.id = collaborator.user_id
      WHERE collaborator.contact_id IN (${placeholders})
        AND collaborator.removed_at IS NULL
      ORDER BY profile.display_name`,
    [...contactIds],
  );
  const compactNames = await compactNamesForAgeGroup(db, ageGroupId);
  for (const row of rows) {
    const contactId = String(row.contact_id);
    const items = result.get(contactId) ?? [];
    items.push({
      userId: String(row.user_id),
      displayName:
        compactNames.get(String(row.user_id)) ??
        String(row.display_name).trim().split(/\s+/)[0] ??
        "Partner",
      source: row.source === "manual" ? "manual" : "assignment",
      role: row.collaborator_role === "bible_teacher" ? "bible_teacher" : "partner",
      canRemoveSelf: String(row.user_id) === viewerId,
    });
    result.set(contactId, items);
  }
  return result;
}

async function compactNamesForAgeGroup(
  db: PartnerSql,
  ageGroupId: string,
): Promise<Map<string, string>> {
  const profiles = await db.all<Row>(
    `SELECT DISTINCT profile.id, profile.display_name
       FROM partner_memberships membership
       JOIN partner_profiles profile ON profile.id = membership.user_id
      WHERE membership.age_group_id = ?
        AND membership.active = 1
        AND profile.active = 1`,
    [ageGroupId],
  );
  return compactMemberNames(profiles.map((profile) => ({
    id: String(profile.id),
    displayName: String(profile.display_name),
  })));
}

function mapContact(
  row: Row,
  reason: AccessReason,
  collaborators: MinistryContactCollaborator[],
): MinistryContact {
  const payload = payloadFromRow(row, `contact:${String(row.id)}`);
  return {
    id: String(row.id),
    ownerUserId: String(row.owner_user_id),
    ageGroupId: String(row.age_group_id),
    name: String(payload.name ?? ""),
    phone: String(payload.phone ?? ""),
    meetingDetails: String(payload.meetingDetails ?? ""),
    notes: String(payload.notes ?? ""),
    visibility: row.visibility as ContactVisibility,
    status: row.status as MinistryContactStatus,
    responseRating: row.response_rating === null ? null : Number(row.response_rating),
    followUpDueAt: row.follow_up_due_at ? toIso(row.follow_up_due_at) : null,
    lastActivityAt: toIso(row.last_activity_at),
    version: Number(row.version),
    isOwner: reason === "owner",
    accessReason: reason,
    collaborators,
    createdAt: toIso(row.created_at),
    updatedAt: toIso(row.updated_at),
  };
}

function mapSubjects(rows: Row[]): CompletedMinistrySubject[] {
  return rows.map((row) => ({
    curriculum: row.curriculum_key as MinistryCurriculumKey,
    subjectNumber: Number(row.subject_number),
  }));
}

async function eventsForContact(
  db: PartnerSql,
  contactId: string,
  ageGroupId: string,
): Promise<MinistryEvent[]> {
  const rows = await db.all<Row>(
    `SELECT event.*, profile.display_name AS actor_display_name
       FROM partner_ministry_events event
       JOIN partner_profiles profile ON profile.id = event.actor_user_id
      WHERE event.contact_id = ?
      ORDER BY event.occurred_at DESC, event.created_at DESC`,
    [contactId],
  );
  const eventIds = rows.map((row) => String(row.id));
  const subjects = eventIds.length
    ? await db.all<Row>(
      `SELECT event_id, curriculum_key, subject_number
         FROM partner_ministry_event_subjects
        WHERE event_id IN (${eventIds.map(() => "?").join(",")})
        ORDER BY curriculum_key, subject_number`,
      eventIds,
    )
    : [];
  const compactNames = await compactNamesForAgeGroup(db, ageGroupId);
  return rows.map((row) => {
    const payload = payloadFromRow(row, `event:${String(row.id)}:${contactId}`);
    return {
      id: String(row.id),
      contactId,
      reportId: row.report_id ? String(row.report_id) : null,
      actorUserId: String(row.actor_user_id),
      actorDisplayName:
        compactNames.get(String(row.actor_user_id)) ??
        String(row.actor_display_name).trim().split(/\s+/)[0] ??
        "Member",
      type: row.event_type as MinistryEventType,
      occurredAt: toIso(row.occurred_at),
      scheduledFor: row.scheduled_for ? toIso(row.scheduled_for) : null,
      responseRating: row.response_rating === null ? null : Number(row.response_rating),
      notes: String(payload.notes ?? ""),
      meetingDetails: String(payload.meetingDetails ?? ""),
      completedSubjects: mapSubjects(
        subjects.filter((subject) => String(subject.event_id) === String(row.id)),
      ),
      createdAt: toIso(row.created_at),
    };
  });
}

export async function listMinistryContacts(
  actor: PartnerActor,
  filters: { view?: string } = {},
): Promise<{ contacts: MinistryContact[] }> {
  const db = getPartnerDb();
  const placement = await requirePilotPlacement(db, actor);
  const rows = await db.all<Row>(
    `SELECT *
       FROM partner_ministry_contacts
      WHERE age_group_id = ? AND archived_at IS NULL
      ORDER BY updated_at DESC`,
    [placement.ageGroupId],
  );
  const visible: Array<{ row: Row; reason: AccessReason }> = [];
  for (const row of rows) {
    const reason = await accessReason(db, actor, row, placement);
    if (reason) visible.push({ row, reason });
  }
  const collaboratorMap = await collaboratorsForContacts(
    db,
    visible.map((item) => String(item.row.id)),
    actor.user.id,
    placement.ageGroupId,
  );
  const today = Date.now();
  const contacts = visible
    .map(({ row, reason }) =>
      mapContact(row, reason, collaboratorMap.get(String(row.id)) ?? []),
    )
    .filter((contact) => {
      if (filters.view === "studies") return contact.status === "studying";
      if (filters.view === "follow_up") {
        return contact.status !== "dnc" &&
          contact.followUpDueAt !== null &&
          Date.parse(contact.followUpDueAt) <= today;
      }
      return true;
    });
  return { contacts };
}

export async function getMinistryContact(
  actor: PartnerActor,
  contactIdValue: unknown,
): Promise<{ contact: MinistryContact }> {
  const contactId = requiredId(contactIdValue, "contact");
  const db = getPartnerDb();
  const { row, reason } = await contactRowForAccess(db, actor, contactId);
  const collaborators = (
    await collaboratorsForContacts(
      db,
      [contactId],
      actor.user.id,
      String(row.age_group_id),
    )
  ).get(contactId) ?? [];
  const contact = mapContact(row, reason, collaborators);
  contact.events = await eventsForContact(db, contactId, String(row.age_group_id));
  const subjectRows = await db.all<Row>(
    `SELECT DISTINCT subject.curriculum_key, subject.subject_number
       FROM partner_ministry_event_subjects subject
       JOIN partner_ministry_events event ON event.id = subject.event_id
      WHERE event.contact_id = ?
      ORDER BY subject.curriculum_key, subject.subject_number`,
    [contactId],
  );
  contact.completedSubjects = mapSubjects(subjectRows);
  return { contact };
}

export async function deferMinistryContactDeletion(
  actor: PartnerActor,
  contactIdValue: unknown,
  db: PartnerSql = getPartnerDb(),
): Promise<{ id: string; deletionDeferredUntil: string }> {
  const contactId = requiredId(contactIdValue, "contact");
  const actorPlacement = await requirePilotPlacement(db, actor);
  return db.transaction(async (tx) => {
    const contact = await tx.get<Row>(
      `SELECT id, owner_user_id, age_group_id, visibility,
              retention_delete_after
         FROM partner_ministry_contacts
        WHERE id = ? AND deleted_at IS NULL
        FOR UPDATE`,
      [contactId],
    );
    if (!contact) {
      throw new PartnerError("not_found", "Contact not found.", 404);
    }
    const reason = await accessReason(tx, actor, contact, actorPlacement);
    if (
      reason !== "owner" &&
      !actor.capabilities.canManageAllOrganization
    ) {
      throw new PartnerError(
        "owner_required",
        "Only the contact owner or an administrator can stop deletion.",
        403,
      );
    }
    if (!contact.retention_delete_after) {
      throw new PartnerError(
        "retention_not_scheduled",
        "This contact is not scheduled for deletion.",
        409,
      );
    }
    await tx.run("SELECT partner_defer_contact_retention(?)", [contactId]);
    const deferred = await tx.get<Row>(
      `SELECT retention_deferred_until
         FROM partner_ministry_contacts
        WHERE id = ?`,
      [contactId],
    );
    const deferredUntil = toIso(deferred?.retention_deferred_until);
    await ministryAudit(
      tx,
      actor,
      "contact_retention_deferred",
      "ministry_contact",
      contactId,
      { deletionDeferredUntil: deferredUntil },
    );
    return { id: contactId, deletionDeferredUntil: deferredUntil };
  });
}

async function reportAccess(
  db: PartnerSql,
  actor: PartnerActor,
  reportId: string,
  lock = false,
): Promise<Row> {
  await requirePilotPlacement(db, actor);
  const report = await db.get<Row>(
    `SELECT report.*
       FROM partner_assignment_reports report
       JOIN partner_assignment_report_members member ON member.report_id = report.id
      WHERE report.id = ? AND member.user_id = ?
      ${lock && db.dialect === "postgres" ? "FOR UPDATE OF report" : ""}`,
    [reportId, actor.user.id],
  );
  if (!report) throw new PartnerError("not_found", "Resource not found.", 404);
  return report;
}

function cleanSubjects(value: unknown): CompletedMinistrySubject[] {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value) || value.length > 50) {
    throw new PartnerError("invalid_request", "Completed subjects are invalid.");
  }
  const seen = new Set<string>();
  return value.map((item) => {
    if (!item || typeof item !== "object" || Array.isArray(item)) {
      throw new PartnerError("invalid_request", "Completed subjects are invalid.");
    }
    const row = item as Row;
    const curriculum = row.curriculum as MinistryCurriculumKey;
    const subjectNumber = Number(row.subjectNumber);
    if (
      !MINISTRY_CURRICULUM_KEYS.includes(curriculum) ||
      !Number.isInteger(subjectNumber) ||
      subjectNumber < 1 ||
      subjectNumber > CURRICULUM_LENGTHS[curriculum]
    ) {
      throw new PartnerError("invalid_request", "A completed subject is invalid.");
    }
    const key = `${curriculum}:${subjectNumber}`;
    if (seen.has(key)) {
      throw new PartnerError("invalid_request", "A completed subject was repeated.");
    }
    seen.add(key);
    return { curriculum, subjectNumber };
  });
}

async function insertEvent(
  db: PartnerSql,
  actor: PartnerActor,
  contactId: string,
  input: {
    reportId?: string | null;
    type: MinistryEventType;
    occurredAt: string;
    scheduledFor?: string | null;
    rating?: number | null;
    notes?: string;
    meetingDetails?: string;
    subjects?: CompletedMinistrySubject[];
  },
): Promise<string> {
  const eventId = newId("evt");
  const encrypted = encryptMinistryPayload(
    {
      notes: input.notes ?? "",
      meetingDetails: input.meetingDetails ?? "",
    },
    `event:${eventId}:${contactId}`,
  );
  await db.run(
    `INSERT INTO partner_ministry_events
      (id, contact_id, report_id, actor_user_id, event_type, occurred_at,
       scheduled_for, response_rating, encrypted_payload, encryption_iv,
       encryption_auth_tag, encryption_key_version, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      eventId,
      contactId,
      input.reportId ?? null,
      actor.user.id,
      input.type,
      input.occurredAt,
      input.scheduledFor ?? null,
      input.rating ?? null,
      ...payloadValues(encrypted),
      now(),
    ],
  );
  for (const subject of input.subjects ?? []) {
    await db.run(
      `INSERT INTO partner_ministry_event_subjects
        (event_id, curriculum_key, subject_number)
       VALUES (?, ?, ?)`,
      [eventId, subject.curriculum, subject.subjectNumber],
    );
  }
  return eventId;
}

export async function createMinistryContact(
  actor: PartnerActor,
  raw: Row,
): Promise<{ contact: MinistryContact }> {
  const db = getPartnerDb();
  const placement = await requirePilotPlacement(db, actor);
  const name = cleanText(raw.name, "Contact name", 120, true);
  const phoneInput = cleanText(raw.phone, "Phone number", 40);
  let phone = "";
  if (phoneInput) {
    try {
      phone = normalizeNorthAmericanPhone(phoneInput);
    } catch (error) {
      throw new PartnerError(
        "invalid_phone",
        error instanceof Error ? error.message : "Enter a valid phone number.",
      );
    }
  }
  const visibility = raw.visibility ?? "group";
  if (!CONTACT_VISIBILITIES.includes(visibility as ContactVisibility)) {
    throw new PartnerError("invalid_request", "Contact visibility is invalid.");
  }
  const meetingDetails = cleanText(raw.meetingDetails, "Meeting details", 1000);
  const notes = cleanText(raw.notes, "Notes", 4000);
  const reportId = raw.reportId
    ? requiredId(raw.reportId, "assignment report")
    : null;
  const createdAt = now();
  const followUpDueAt = new Date(Date.parse(createdAt) + 7 * 24 * 60 * 60 * 1000).toISOString();
  const contactId = newId("cnt");
  const encrypted = encryptMinistryPayload(
    { name, phone, meetingDetails, notes },
    `contact:${contactId}`,
  );

  await db.transaction(async (tx) => {
    await requirePhoneNotBlocked(tx, phone);
    let report: Row | null = null;
    if (reportId) {
      report = await reportAccess(tx, actor, reportId, true);
      if (String(report.age_group_id) !== placement.ageGroupId) {
        throw new PartnerError("not_found", "Resource not found.", 404);
      }
      if (report.status !== "open") {
        throw new PartnerError(
          "report_completed",
          "This shared report is complete and cannot accept more results.",
          409,
        );
      }
    }
    await tx.run(
      `INSERT INTO partner_ministry_contacts
        (id, owner_user_id, age_group_id, initial_assignment_id, initial_location_id,
         visibility, status, response_rating, follow_up_due_at, last_activity_at,
         encrypted_payload, encryption_iv, encryption_auth_tag, encryption_key_version,
         version, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, 'follow_up', ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`,
      [
        contactId,
        actor.user.id,
        placement.ageGroupId,
        report?.assignment_id ?? null,
        report?.location_id ?? null,
        visibility,
        responseRating(raw.responseRating),
        followUpDueAt,
        createdAt,
        ...payloadValues(encrypted),
        createdAt,
        createdAt,
      ],
    );
    if (report) {
      const partners = await tx.all<Row>(
        "SELECT user_id FROM partner_assignment_report_members WHERE report_id = ?",
        [reportId],
      );
      for (const partner of partners) {
        if (String(partner.user_id) === actor.user.id) continue;
        await tx.run(
          `INSERT INTO partner_ministry_contact_collaborators
            (contact_id, user_id, source, added_by_user_id, added_at, removed_at)
           VALUES (?, ?, 'assignment', ?, ?, NULL)
           ON CONFLICT(contact_id, user_id)
           DO UPDATE SET source = 'assignment', added_by_user_id = excluded.added_by_user_id,
                         added_at = excluded.added_at, removed_at = NULL`,
          [contactId, partner.user_id, actor.user.id, createdAt],
        );
      }
      await tx.run(
        `INSERT INTO partner_assignment_report_contacts
          (report_id, contact_id, link_type, linked_by_user_id, linked_at)
         VALUES (?, ?, 'new', ?, ?)
         ON CONFLICT(report_id, contact_id) DO NOTHING`,
        [reportId, contactId, actor.user.id, createdAt],
      );
      await tx.run(
        `UPDATE partner_assignment_reports
            SET contact_count = (
                  SELECT COUNT(*) FROM partner_assignment_report_contacts
                   WHERE report_id = ? AND link_type = 'new'
                ),
                version = version + 1,
                updated_at = ?
          WHERE id = ?`,
        [reportId, createdAt, reportId],
      );
    }
    await insertEvent(tx, actor, contactId, {
      reportId,
      type: "contact_created",
      occurredAt: createdAt,
      rating: responseRating(raw.responseRating),
    });
    await ministryAudit(tx, actor, "ministry_contact.create", "ministry_contact", contactId, {
      assignmentReport: Boolean(reportId),
      visibility,
    });
  });
  return getMinistryContact(actor, contactId);
}

export async function updateMinistryContact(
  actor: PartnerActor,
  contactIdValue: unknown,
  raw: Row,
): Promise<{ contact: MinistryContact }> {
  const contactId = requiredId(contactIdValue, "contact");
  if (
    raw.status !== undefined ||
    raw.followUpDueAt !== undefined ||
    raw.responseRating !== undefined
  ) {
    throw new PartnerError(
      "append_event_required",
      "Record status, follow-up, and rating changes as a new history event.",
    );
  }
  const db = getPartnerDb();
  await db.transaction(async (tx) => {
    const { row, reason } = await contactRowForAccess(tx, actor, contactId, true);
    if (reason !== "owner") {
      throw new PartnerError(
        "owner_required",
        "Only the contact owner can change identity, visibility, or partner access.",
        403,
      );
    }
    const expectedVersion = Number(raw.version);
    if (!Number.isInteger(expectedVersion) || expectedVersion !== Number(row.version)) {
      throw new PartnerError(
        "stale_version",
        "This contact changed. Refresh it before saving.",
        409,
      );
    }
    const current = payloadFromRow(row, `contact:${contactId}`);
    const name = raw.name === undefined
      ? String(current.name ?? "")
      : cleanText(raw.name, "Contact name", 120, true);
    const phoneInput = raw.phone === undefined
      ? String(current.phone ?? "")
      : cleanText(raw.phone, "Phone number", 40);
    let phone = "";
    if (phoneInput) {
      try {
        phone = normalizeNorthAmericanPhone(phoneInput);
      } catch (error) {
        throw new PartnerError(
          "invalid_phone",
          error instanceof Error ? error.message : "Enter a valid phone number.",
        );
      }
    }
    await requirePhoneNotBlocked(tx, phone);
    const visibility = raw.visibility ?? row.visibility;
    if (!CONTACT_VISIBILITIES.includes(visibility as ContactVisibility)) {
      throw new PartnerError("invalid_request", "Contact visibility is invalid.");
    }
    const updatedAt = now();
    const encrypted = encryptMinistryPayload(
      {
        name,
        phone,
        meetingDetails: raw.meetingDetails === undefined
          ? String(current.meetingDetails ?? "")
          : cleanText(raw.meetingDetails, "Meeting details", 1000),
        notes: raw.notes === undefined
          ? String(current.notes ?? "")
          : cleanText(raw.notes, "Notes", 4000),
      },
      `contact:${contactId}`,
    );
    const result = await tx.run(
      `UPDATE partner_ministry_contacts
          SET visibility = ?,
              encrypted_payload = ?, encryption_iv = ?, encryption_auth_tag = ?,
              encryption_key_version = ?, version = version + 1, updated_at = ?
        WHERE id = ? AND version = ?`,
      [
        visibility,
        ...payloadValues(encrypted),
        updatedAt,
        contactId,
        expectedVersion,
      ],
    );
    if (result.changes !== 1) {
      throw new PartnerError(
        "stale_version",
        "This contact changed. Refresh it before saving.",
        409,
      );
    }
    await ministryAudit(tx, actor, "ministry_contact.update", "ministry_contact", contactId, {
      visibility,
      version: expectedVersion + 1,
    });
  });
  return getMinistryContact(actor, contactId);
}

export async function addMinistryCollaborator(
  actor: PartnerActor,
  contactIdValue: unknown,
  raw: Row,
): Promise<{ contact: MinistryContact }> {
  const contactId = requiredId(contactIdValue, "contact");
  const userId = requiredId(raw.userId, "member");
  const collaboratorRole = raw.role === "bible_teacher" ? "bible_teacher" : "partner";
  const db = getPartnerDb();
  await db.transaction(async (tx) => {
    const { row, reason, placement } = await contactRowForAccess(tx, actor, contactId, true);
    if (reason !== "owner") {
      throw new PartnerError("owner_required", "Only the contact owner can add a partner or Bible teacher.", 403);
    }
    if (userId === actor.user.id) {
      throw new PartnerError("invalid_request", "The owner is already part of this contact.");
    }
    const targetPlacement = await currentPlacement(tx, userId);
    if (!targetPlacement || targetPlacement.ageGroupId !== placement.ageGroupId) {
      throw new PartnerError("not_found", "Resource not found.", 404);
    }
    const addedAt = now();
    await tx.run(
      `INSERT INTO partner_ministry_contact_collaborators
        (contact_id, user_id, source, collaborator_role, added_by_user_id, added_at, removed_at)
       VALUES (?, ?, 'manual', ?, ?, ?, NULL)
       ON CONFLICT(contact_id, user_id)
       DO UPDATE SET source = 'manual', collaborator_role = excluded.collaborator_role,
                     added_by_user_id = excluded.added_by_user_id,
                     added_at = excluded.added_at, removed_at = NULL`,
      [contactId, userId, collaboratorRole, actor.user.id, addedAt],
    );
    await tx.run(
      "UPDATE partner_ministry_contacts SET version = version + 1, updated_at = ? WHERE id = ?",
      [addedAt, row.id],
    );
    await ministryAudit(tx, actor, "ministry_collaborator.add", "ministry_contact", contactId, {
      collaboratorUserId: userId,
      collaboratorRole,
    });
  });
  return getMinistryContact(actor, contactId);
}

export async function removeMinistryCollaborator(
  actor: PartnerActor,
  contactIdValue: unknown,
  collaboratorIdValue: unknown,
): Promise<{ removed: true; contact?: MinistryContact }> {
  const contactId = requiredId(contactIdValue, "contact");
  const collaboratorId = requiredId(collaboratorIdValue, "member");
  const db = getPartnerDb();
  let ownerRemains = false;
  await db.transaction(async (tx) => {
    const { reason } = await contactRowForAccess(tx, actor, contactId, true);
    if (reason !== "owner" && collaboratorId !== actor.user.id) {
      throw new PartnerError(
        "not_allowed",
        "A partner may remove only themselves from a contact.",
        403,
      );
    }
    if (reason !== "owner" && collaboratorId === actor.user.id) {
      ownerRemains = false;
    } else {
      ownerRemains = true;
    }
    const removedAt = now();
    const result = await tx.run(
      `UPDATE partner_ministry_contact_collaborators
          SET removed_at = ?
        WHERE contact_id = ? AND user_id = ? AND removed_at IS NULL`,
      [removedAt, contactId, collaboratorId],
    );
    if (result.changes !== 1) {
      throw new PartnerError("not_found", "Resource not found.", 404);
    }
    await tx.run(
      "UPDATE partner_ministry_contacts SET version = version + 1, updated_at = ? WHERE id = ?",
      [removedAt, contactId],
    );
    await ministryAudit(tx, actor, "ministry_collaborator.remove", "ministry_contact", contactId, {
      collaboratorUserId: collaboratorId,
      selfRemoval: collaboratorId === actor.user.id,
    });
  });
  return ownerRemains
    ? { removed: true, ...(await getMinistryContact(actor, contactId)) }
    : { removed: true };
}

export async function addMinistryEvent(
  actor: PartnerActor,
  contactIdValue: unknown,
  raw: Row,
): Promise<{ contact: MinistryContact; eventId: string }> {
  const contactId = requiredId(contactIdValue, "contact");
  const type = raw.type as MinistryEventType;
  if (!MINISTRY_EVENT_TYPES.includes(type) || type === "contact_created") {
    throw new PartnerError("invalid_request", "Activity type is invalid.");
  }
  const occurredAt = optionalDateTime(raw.occurredAt, "Activity time") ?? now();
  const scheduledFor = optionalDateTime(raw.scheduledFor, "Scheduled time");
  if (
    (type === "study_scheduled" || type === "follow_up_scheduled") &&
    !scheduledFor
  ) {
    throw new PartnerError("invalid_request", "Choose the scheduled date and time.");
  }
  const notes = cleanText(raw.notes, "Notes", 4000);
  const meetingDetails = cleanText(raw.meetingDetails, "Meeting details", 1000);
  const rating = responseRating(raw.responseRating);
  const subjects = cleanSubjects(raw.completedSubjects);
  const reportId = raw.reportId ? requiredId(raw.reportId, "assignment report") : null;
  const db = getPartnerDb();
  let eventId = "";
  await db.transaction(async (tx) => {
    const { row, reason } = await contactRowForAccess(tx, actor, contactId, true);
    if (reason === "group") {
      throw new PartnerError(
        "collaborator_required",
        "Only the owner or a named partner can record contact activity.",
        403,
      );
    }
    let report: Row | null = null;
    if (reportId) {
      report = await reportAccess(tx, actor, reportId, true);
      if (String(report.age_group_id) !== String(row.age_group_id)) {
        throw new PartnerError("not_found", "Resource not found.", 404);
      }
      if (report.status !== "open") {
        throw new PartnerError(
          "report_completed",
          "This shared report is complete and cannot accept more results.",
          409,
        );
      }
      await tx.run(
        `INSERT INTO partner_assignment_report_contacts
          (report_id, contact_id, link_type, linked_by_user_id, linked_at)
         VALUES (?, ?, 'existing', ?, ?)
         ON CONFLICT(report_id, contact_id) DO NOTHING`,
        [reportId, contactId, actor.user.id, now()],
      );
    }
    eventId = await insertEvent(tx, actor, contactId, {
      reportId,
      type,
      occurredAt,
      scheduledFor,
      rating,
      notes,
      meetingDetails,
      subjects,
    });
    let status = String(row.status);
    if (type === "study" || type === "study_scheduled") status = "studying";
    if (type === "status_changed") {
      if (!MINISTRY_CONTACT_STATUSES.includes(raw.status as MinistryContactStatus)) {
        throw new PartnerError("invalid_request", "Choose a valid contact status.");
      }
      status = String(raw.status);
    }
    const nextFollowUp = status === "dnc"
      ? null
      : type === "follow_up_scheduled" || type === "study_scheduled"
        ? scheduledFor
        : new Date(Date.parse(occurredAt) + 7 * 24 * 60 * 60 * 1000).toISOString();
    await tx.run(
      `UPDATE partner_ministry_contacts
          SET status = ?, response_rating = COALESCE(?, response_rating),
              follow_up_due_at = ?, last_activity_at = ?,
              version = version + 1, updated_at = ?
        WHERE id = ?`,
      [status, rating, nextFollowUp, occurredAt, now(), contactId],
    );
    if (report) {
      await tx.run(
        `UPDATE partner_assignment_reports
            SET activity_count = (
                  SELECT COUNT(*) FROM partner_ministry_events
                   WHERE report_id = ? AND event_type <> 'contact_created'
                ),
                version = version + 1,
                updated_at = ?
          WHERE id = ?`,
        [reportId, now(), reportId],
      );
    }
    await ministryAudit(tx, actor, "ministry_event.append", "ministry_event", eventId, {
      contactId,
      type,
      subjectCount: subjects.length,
      assignmentReport: Boolean(reportId),
    });
  });
  return { ...(await getMinistryContact(actor, contactId)), eventId };
}

async function assignmentForReport(
  db: PartnerSql,
  actor: PartnerActor,
  assignmentId: string,
  lock = false,
): Promise<Row> {
  await requirePilotPlacement(db, actor);
  const assignment = await db.get<Row>(
    `SELECT assignment.*, location.name AS location_name
       FROM partner_assignments assignment
       JOIN partner_assignment_members member
         ON member.assignment_id = assignment.id AND member.active = 1
       LEFT JOIN locations location ON location.id = assignment.location_id
      WHERE assignment.id = ? AND member.user_id = ?
        AND assignment.status IN ('published', 'changed')
        AND assignment.published_at IS NOT NULL
      ${lock && db.dialect === "postgres" ? "FOR UPDATE OF assignment" : ""}`,
    [assignmentId, actor.user.id],
  );
  if (!assignment) throw new PartnerError("not_found", "Resource not found.", 404);
  return assignment;
}

async function reportDto(
  db: PartnerSql,
  actor: PartnerActor,
  report: Row,
): Promise<AssignmentReport> {
  const assignment = await assignmentForReport(
    db,
    actor,
    String(report.assignment_id),
  );
  const members = await db.all<Row>(
    "SELECT user_id FROM partner_assignment_report_members WHERE report_id = ? ORDER BY user_id",
    [report.id],
  );
  const contactRows = await db.all<Row>(
    `SELECT contact.*
       FROM partner_assignment_report_contacts link
       JOIN partner_ministry_contacts contact ON contact.id = link.contact_id
      WHERE link.report_id = ?
      ORDER BY link.linked_at`,
    [report.id],
  );
  const preachingCountRows = await db.all<Row>(
    `SELECT audience_category, audience_segment, SUM(delta) AS count
       FROM partner_preaching_count_events
      WHERE report_id = ?
      GROUP BY audience_category, audience_segment`,
    [report.id],
  );
  const preachingCounts: PreachingCount[] = preachingCountRows
    .map((row) => ({
      category: row.audience_category as PreachingCountCategory,
      segment: row.audience_segment as PreachingCountSegment,
      count: Number(row.count),
    }))
    .filter((row) => row.count > 0);
  const contacts: Array<{ id: string; name: string }> = [];
  for (const contact of contactRows) {
    const reason = await accessReason(db, actor, contact);
    if (!reason) continue;
    const payload = payloadFromRow(contact, `contact:${String(contact.id)}`);
    contacts.push({ id: String(contact.id), name: String(payload.name ?? "") });
  }
  return {
    id: String(report.id),
    assignmentId: String(report.assignment_id),
    ageGroupId: String(report.age_group_id),
    locationId: report.location_id === null ? null : Number(report.location_id),
    assignmentDate: dateOnly(assignment.date),
    assignmentStartTime: String(assignment.start_time).slice(0, 5),
    assignmentEndTime: String(assignment.end_time).slice(0, 5),
    locationName: assignment.location_name ? String(assignment.location_name) : null,
    status: report.status === "completed" ? "completed" : "open",
    outcome: report.outcome
      ? report.outcome as AssignmentReport["outcome"]
      : null,
    contactCount: Number(report.contact_count),
    activityCount: Number(report.activity_count),
    preachingCountTotal: preachingCounts.reduce((total, item) => total + item.count, 0),
    preachingCounts,
    version: Number(report.version),
    memberIds: members.map((member) => String(member.user_id)),
    contacts,
    completedAt: report.completed_at ? toIso(report.completed_at) : null,
    createdAt: toIso(report.created_at),
    updatedAt: toIso(report.updated_at),
  };
}

export async function getAssignmentReport(
  actor: PartnerActor,
  assignmentIdValue: unknown,
): Promise<{ report: AssignmentReport | null; assignment: Omit<AssignmentReport, "id" | "status" | "outcome" | "contactCount" | "activityCount" | "preachingCountTotal" | "preachingCounts" | "version" | "contacts" | "completedAt" | "createdAt" | "updatedAt"> }> {
  const assignmentId = requiredId(assignmentIdValue, "assignment");
  const db = getPartnerDb();
  const assignment = await assignmentForReport(db, actor, assignmentId);
  const members = await db.all<Row>(
    `SELECT user_id FROM partner_assignment_members
      WHERE assignment_id = ? AND active = 1 ORDER BY user_id`,
    [assignmentId],
  );
  const shared = {
    assignmentId,
    ageGroupId: String(assignment.age_group_id),
    locationId: assignment.location_id === null ? null : Number(assignment.location_id),
    assignmentDate: dateOnly(assignment.date),
    assignmentStartTime: String(assignment.start_time).slice(0, 5),
    assignmentEndTime: String(assignment.end_time).slice(0, 5),
    locationName: assignment.location_name ? String(assignment.location_name) : null,
    memberIds: members.map((member) => String(member.user_id)),
  };
  const report = await db.get<Row>(
    "SELECT * FROM partner_assignment_reports WHERE assignment_id = ?",
    [assignmentId],
  );
  return {
    report: report ? await reportDto(db, actor, report) : null,
    assignment: shared,
  };
}

export async function openAssignmentReport(
  actor: PartnerActor,
  assignmentIdValue: unknown,
): Promise<{ report: AssignmentReport }> {
  const assignmentId = requiredId(assignmentIdValue, "assignment");
  const db = getPartnerDb();
  let reportId = "";
  await db.transaction(async (tx) => {
    const assignment = await assignmentForReport(tx, actor, assignmentId, true);
    const existing = await tx.get<Row>(
      "SELECT id FROM partner_assignment_reports WHERE assignment_id = ?",
      [assignmentId],
    );
    if (existing) {
      reportId = String(existing.id);
      return;
    }
    reportId = newId("rpt");
    const createdAt = now();
    await tx.run(
      `INSERT INTO partner_assignment_reports
        (id, assignment_id, age_group_id, location_id, created_by_user_id,
         status, contact_count, activity_count, version, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, 'open', 0, 0, 1, ?, ?)`,
      [
        reportId,
        assignmentId,
        assignment.age_group_id,
        assignment.location_id,
        actor.user.id,
        createdAt,
        createdAt,
      ],
    );
    const members = await tx.all<Row>(
      `SELECT user_id FROM partner_assignment_members
        WHERE assignment_id = ? AND active = 1`,
      [assignmentId],
    );
    for (const member of members) {
      await tx.run(
        `INSERT INTO partner_assignment_report_members(report_id, user_id, added_at)
         VALUES (?, ?, ?)`,
        [reportId, member.user_id, createdAt],
      );
    }
    await ministryAudit(tx, actor, "assignment_report.open", "assignment_report", reportId, {
      assignmentId,
      memberCount: members.length,
    });
  });
  const report = await db.get<Row>(
    "SELECT * FROM partner_assignment_reports WHERE id = ?",
    [reportId],
  );
  if (!report) throw new PartnerError("not_found", "Resource not found.", 404);
  return { report: await reportDto(db, actor, report) };
}

export async function adjustAssignmentReportPreachingCount(
  actor: PartnerActor,
  assignmentIdValue: unknown,
  raw: Row,
): Promise<{ report: AssignmentReport }> {
  const assignmentId = requiredId(assignmentIdValue, "assignment");
  const category = raw.category as PreachingCountCategory;
  const segment = raw.segment as PreachingCountSegment;
  const delta = Number(raw.delta);
  if (
    typeof category !== "string" ||
    typeof segment !== "string" ||
    !PREACHING_COUNT_KEYS.has(`${category}:${segment}`)
  ) {
    throw new PartnerError("invalid_request", "Choose a valid preaching count category.");
  }
  if (delta !== 1 && delta !== -1) {
    throw new PartnerError("invalid_request", "A preaching count can change by one at a time.");
  }

  const opened = await openAssignmentReport(actor, assignmentId);
  const db = getPartnerDb();
  await db.transaction(async (tx) => {
    const report = await reportAccess(tx, actor, opened.report.id, true);
    if (report.status !== "open") {
      throw new PartnerError(
        "report_completed",
        "This shared report is complete and its preaching counts are locked.",
        409,
      );
    }
    const current = await tx.get<Row>(
      `SELECT COALESCE(SUM(delta), 0) AS count
         FROM partner_preaching_count_events
        WHERE report_id = ? AND audience_category = ? AND audience_segment = ?`,
      [report.id, category, segment],
    );
    const nextCount = Number(current?.count ?? 0) + delta;
    if (nextCount < 0) {
      throw new PartnerError(
        "count_already_zero",
        "This preaching count is already zero.",
        409,
      );
    }
    const createdAt = now();
    const eventId = newId("pce");
    await tx.run(
      `INSERT INTO partner_preaching_count_events
        (id, report_id, actor_user_id, audience_category, audience_segment, delta, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [eventId, report.id, actor.user.id, category, segment, delta, createdAt],
    );
    await tx.run(
      `UPDATE partner_assignment_reports
          SET version = version + 1, updated_at = ?
        WHERE id = ?`,
      [createdAt, report.id],
    );
    await ministryAudit(
      tx,
      actor,
      "assignment_report.preaching_count",
      "assignment_report",
      String(report.id),
      { category, segment, delta, resultingCount: nextCount },
    );
  });
  const report = await db.get<Row>(
    "SELECT * FROM partner_assignment_reports WHERE id = ?",
    [opened.report.id],
  );
  if (!report) throw new PartnerError("not_found", "Resource not found.", 404);
  return { report: await reportDto(db, actor, report) };
}

export async function completeAssignmentReport(
  actor: PartnerActor,
  assignmentIdValue: unknown,
  raw: Row,
): Promise<{ report: AssignmentReport }> {
  const opened = await openAssignmentReport(actor, assignmentIdValue);
  const expectedVersion = Number(raw.version);
  if (!Number.isInteger(expectedVersion)) {
    throw new PartnerError("invalid_version", "Refresh the report before completing it.");
  }
  const db = getPartnerDb();
  await db.transaction(async (tx) => {
    const report = await reportAccess(tx, actor, opened.report.id, true);
    if (report.status === "completed") return;
    if (Number(report.version) !== expectedVersion) {
      throw new PartnerError(
        "stale_version",
        "Your partner updated this report. Refresh it before completing.",
        409,
      );
    }
    const counts = await tx.get<Row>(
      `SELECT
         (SELECT COUNT(*) FROM partner_assignment_report_contacts
           WHERE report_id = ? AND link_type = 'new') AS contact_count,
         (SELECT COUNT(*) FROM partner_ministry_events
           WHERE report_id = ? AND event_type <> 'contact_created') AS activity_count`,
      [report.id, report.id],
    );
    const contactCount = Number(counts?.contact_count ?? 0);
    const activityCount = Number(counts?.activity_count ?? 0);
    const preachingCount = await tx.get<Row>(
      `SELECT COALESCE(SUM(delta), 0) AS total
         FROM partner_preaching_count_events
        WHERE report_id = ?`,
      [report.id],
    );
    const requested = raw.outcome;
    let outcome: AssignmentReport["outcome"];
    if (requested === "no_new_contact") {
      if (contactCount > 0 || activityCount > 0) {
        throw new PartnerError(
          "report_has_activity",
          "This shared report already contains a contact or activity.",
          409,
        );
      }
      outcome = "no_new_contact";
    } else if (contactCount > 0 && activityCount > 0) {
      outcome = "mixed";
    } else if (contactCount > 0 || activityCount > 0) {
      outcome = "contact_activity";
    } else {
      throw new PartnerError(
        "report_empty",
        "Record no new contact, add a contact, or log existing-contact activity.",
      );
    }
    const completedAt = now();
    const result = await tx.run(
      `UPDATE partner_assignment_reports
          SET status = 'completed', outcome = ?, contact_count = ?, activity_count = ?,
              completed_at = ?, completed_by_user_id = ?, version = version + 1,
              updated_at = ?
        WHERE id = ? AND version = ? AND status = 'open'`,
      [
        outcome,
        contactCount,
        activityCount,
        completedAt,
        actor.user.id,
        completedAt,
        report.id,
        expectedVersion,
      ],
    );
    if (result.changes !== 1) {
      throw new PartnerError(
        "stale_version",
        "Your partner updated this report. Refresh it before completing.",
        409,
      );
    }
    await ministryAudit(tx, actor, "assignment_report.complete", "assignment_report", String(report.id), {
      outcome,
      contactCount,
      activityCount,
      preachingCountTotal: Number(preachingCount?.total ?? 0),
    });
  });
  const report = await db.get<Row>(
    "SELECT * FROM partner_assignment_reports WHERE id = ?",
    [opened.report.id],
  );
  if (!report) throw new PartnerError("not_found", "Resource not found.", 404);
  return { report: await reportDto(db, actor, report) };
}

export async function getMinistryDashboard(actor: PartnerActor): Promise<{
  overdueFollowUps: MinistryContact[];
  upcomingStudies: Array<{
    eventId: string;
    contactId: string;
    contactName: string;
    scheduledFor: string;
    meetingDetails: string;
  }>;
}> {
  const db = getPartnerDb();
  await requirePilotPlacement(db, actor);
  const { contacts } = await listMinistryContacts(actor);
  const currentTime = Date.now();
  const overdueFollowUps = contacts
    .filter(
      (contact) =>
        contact.status !== "dnc" &&
        contact.status !== "closed" &&
        contact.followUpDueAt !== null &&
        Date.parse(contact.followUpDueAt) <= currentTime,
    )
    .sort(
      (left, right) =>
        Date.parse(left.followUpDueAt ?? "") - Date.parse(right.followUpDueAt ?? ""),
    )
    .slice(0, 6);
  const upcomingStudies: Array<{
    eventId: string;
    contactId: string;
    contactName: string;
    scheduledFor: string;
    meetingDetails: string;
  }> = [];
  for (const contact of contacts) {
    if (contact.status === "dnc" || contact.status === "closed") continue;
    const events = await eventsForContact(db, contact.id, contact.ageGroupId);
    for (const event of events) {
      if (
        event.type === "study_scheduled" &&
        event.scheduledFor &&
        Date.parse(event.scheduledFor) >= currentTime
      ) {
        upcomingStudies.push({
          eventId: event.id,
          contactId: contact.id,
          contactName: contact.name,
          scheduledFor: event.scheduledFor,
          meetingDetails: event.meetingDetails,
        });
      }
    }
  }
  upcomingStudies.sort(
    (left, right) => Date.parse(left.scheduledFor) - Date.parse(right.scheduledFor),
  );
  return { overdueFollowUps, upcomingStudies: upcomingStudies.slice(0, 6) };
}
