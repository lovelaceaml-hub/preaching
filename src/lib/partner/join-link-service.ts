import { hashSecret, newId, newOpaqueToken } from "./crypto";
import { getPartnerDb, type PartnerSql } from "./db";
import {
  decryptMinistryPayload,
  encryptMinistryPayload,
} from "./ministry-crypto";
import {
  requireCompanionPilotActor,
  requireCompanionPilotAgeGroup,
} from "./companion-access";
import { createApprovedJoinInvitationRecord } from "./service";
import { cleanMemberTitle } from "./titles";
import { PartnerError, type PartnerActor } from "./types";

type Row = Record<string, unknown>;

function requiredId(value: unknown, label: string): string {
  if (typeof value !== "string" || !/^[a-z]+_[a-f0-9]{32}$/.test(value)) {
    throw new PartnerError("invalid_request", `Invalid ${label}.`);
  }
  return value;
}

function canManageScope(
  actor: PartnerActor,
  groupId: string,
  unitId: string | null,
) {
  if (actor.isAppAdmin) return true;
  if (actor.managedGroupIds.includes(groupId)) return true;
  return Boolean(unitId && actor.managedUnitIds.includes(unitId));
}

function readPayload(row: Row) {
  const payload = decryptMinistryPayload(
    {
      ciphertext: Buffer.from(row.encrypted_payload as Uint8Array),
      iv: Buffer.from(row.encryption_iv as Uint8Array),
      authTag: Buffer.from(row.encryption_auth_tag as Uint8Array),
      keyVersion: Number(row.encryption_key_version),
    },
    `group-join-application:${String(row.id)}`,
  );
  let details: { title?: string; acceptPath?: string } = {};
  try {
    details = JSON.parse(String(payload.notes ?? "{}"));
  } catch {
    details = {};
  }
  return {
    name: String(payload.name ?? ""),
    title: String(details.title ?? ""),
    acceptPath: String(details.acceptPath ?? ""),
  };
}

async function linkByToken(db: PartnerSql, token: string) {
  if (!/^[A-Za-z0-9_-]{43}$/.test(token)) {
    throw new PartnerError("not_found", "Join link not found.", 404);
  }
  const link = await db.get<Row>(
    `SELECT link.*, age_group.name AS age_group_name, group_row.name AS group_name,
            unit.name AS unit_name
       FROM partner_group_join_links link
       JOIN partner_age_groups age_group ON age_group.id = link.age_group_id
       JOIN partner_groups group_row ON group_row.id = link.group_id
       LEFT JOIN partner_units unit ON unit.id = link.unit_id
      WHERE link.token_hash = ? AND link.revoked_at IS NULL
        AND age_group.archived_at IS NULL AND group_row.archived_at IS NULL
        AND (unit.id IS NULL OR unit.archived_at IS NULL)`,
    [hashSecret(token)],
  );
  if (!link) throw new PartnerError("not_found", "Join link not found.", 404);
  requireCompanionPilotAgeGroup(String(link.age_group_id));
  return link;
}

export async function createReusableJoinLink(actor: PartnerActor, raw: Row) {
  requireCompanionPilotActor(actor);
  const groupId = requiredId(raw.groupId, "group");
  const unitId = raw.unitId ? requiredId(raw.unitId, "unit") : null;
  const db = getPartnerDb();
  const group = await db.get<Row>(
    `SELECT group_row.*, age_group.name AS age_group_name
       FROM partner_groups group_row
       JOIN partner_age_groups age_group ON age_group.id = group_row.age_group_id
      WHERE group_row.id = ? AND group_row.archived_at IS NULL
        AND age_group.archived_at IS NULL`,
    [groupId],
  );
  if (!group || !canManageScope(actor, groupId, unitId)) {
    throw new PartnerError("not_found", "Resource not found.", 404);
  }
  requireCompanionPilotAgeGroup(String(group.age_group_id));
  if (unitId) {
    const unit = await db.get<Row>(
      "SELECT id FROM partner_units WHERE id = ? AND group_id = ? AND archived_at IS NULL",
      [unitId, groupId],
    );
    if (!unit) throw new PartnerError("invalid_unit", "Choose a unit in this group.");
  }
  const token = newOpaqueToken();
  const createdAt = new Date().toISOString();
  await db.transaction(async (tx) => {
    await tx.run(
      `UPDATE partner_group_join_links
          SET revoked_at = ?, revoked_by_user_id = ?
        WHERE group_id = ? AND COALESCE(unit_id, '') = COALESCE(?, '')
          AND revoked_at IS NULL`,
      [createdAt, actor.user.id, groupId, unitId],
    );
    await tx.run(
      `INSERT INTO partner_group_join_links
        (id, token_hash, age_group_id, group_id, unit_id,
         created_by_user_id, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [
        newId("jnl"),
        hashSecret(token),
        group.age_group_id,
        groupId,
        unitId,
        actor.user.id,
        createdAt,
      ],
    );
  });
  return {
    path: `/partner/join-group/${token}`,
    ageGroupName: String(group.age_group_name),
  };
}

export async function previewReusableJoinLink(token: string) {
  const link = await linkByToken(getPartnerDb(), token);
  return {
    ageGroupName: String(link.age_group_name),
    groupName: String(link.group_name),
    unitName: link.unit_name ? String(link.unit_name) : null,
  };
}

export async function applyThroughReusableJoinLink(token: string, raw: Row) {
  const db = getPartnerDb();
  const link = await linkByToken(db, token);
  const name = typeof raw.name === "string"
    ? raw.name.trim().replace(/\s+/g, " ")
    : "";
  if (name.length < 2 || name.length > 80) {
    throw new PartnerError("invalid_name", "Name must be 2–80 characters.");
  }
  const title = cleanMemberTitle(raw.title);
  const id = newId("jna");
  const receipt = newOpaqueToken();
  const encrypted = encryptMinistryPayload(
    { name, notes: JSON.stringify({ title, acceptPath: "" }) },
    `group-join-application:${id}`,
  );
  await db.run(
    `INSERT INTO partner_group_join_applications
      (id, join_link_id, receipt_token_hash, status, encrypted_payload,
       encryption_iv, encryption_auth_tag, encryption_key_version, created_at)
     VALUES (?, ?, ?, 'pending', ?, ?, ?, ?, ?)`,
    [
      id,
      link.id,
      hashSecret(receipt),
      encrypted.ciphertext,
      encrypted.iv,
      encrypted.authTag,
      encrypted.keyVersion,
      new Date().toISOString(),
    ],
  );
  return { receiptPath: `/partner/join-request/${receipt}` };
}

export async function reusableJoinApplicationStatus(receipt: string) {
  if (!/^[A-Za-z0-9_-]{43}$/.test(receipt)) {
    throw new PartnerError("not_found", "Join request not found.", 404);
  }
  const row = await getPartnerDb().get<Row>(
    `SELECT application.*, link.age_group_id, group_row.name AS group_name
       FROM partner_group_join_applications application
       JOIN partner_group_join_links link ON link.id = application.join_link_id
       JOIN partner_groups group_row ON group_row.id = link.group_id
      WHERE application.receipt_token_hash = ?`,
    [hashSecret(receipt)],
  );
  if (!row) throw new PartnerError("not_found", "Join request not found.", 404);
  requireCompanionPilotAgeGroup(String(row.age_group_id));
  const payload = readPayload(row);
  return {
    status: row.status === "reviewing" ? "pending" : row.status,
    groupName: String(row.group_name),
    acceptPath: row.status === "approved" ? payload.acceptPath : null,
    reason: row.status === "declined" ? String(row.review_reason ?? "") : null,
  };
}

export async function listReusableJoinApplications(actor: PartnerActor) {
  const pilotAgeGroupId = requireCompanionPilotActor(actor);
  const db = getPartnerDb();
  const rows = await db.all<Row>(
    `SELECT application.*, link.age_group_id, link.group_id, link.unit_id,
            age_group.name AS age_group_name, group_row.name AS group_name,
            unit.name AS unit_name
       FROM partner_group_join_applications application
       JOIN partner_group_join_links link ON link.id = application.join_link_id
       JOIN partner_age_groups age_group ON age_group.id = link.age_group_id
       JOIN partner_groups group_row ON group_row.id = link.group_id
       LEFT JOIN partner_units unit ON unit.id = link.unit_id
      WHERE link.age_group_id = ?
        AND application.status IN ('pending', 'reviewing')
      ORDER BY application.created_at`,
    [pilotAgeGroupId],
  );
  return {
    applications: rows
      .filter((row) =>
        canManageScope(
          actor,
          String(row.group_id),
          row.unit_id ? String(row.unit_id) : null,
        ),
      )
      .map((row) => {
        const payload = readPayload(row);
        return {
          id: String(row.id),
          name: payload.name,
          title: payload.title,
          ageGroupName: String(row.age_group_name),
          groupName: String(row.group_name),
          unitName: row.unit_name ? String(row.unit_name) : null,
          createdAt: String(row.created_at),
          status: row.status === "reviewing" ? "pending" : row.status,
        };
      }),
  };
}

export async function reviewReusableJoinApplication(
  actor: PartnerActor,
  applicationIdValue: unknown,
  raw: Row,
) {
  requireCompanionPilotActor(actor);
  const applicationId = requiredId(applicationIdValue, "join application");
  const decision = raw.decision === "approved" ? "approved" : raw.decision === "declined" ? "declined" : "";
  const reason = typeof raw.reason === "string" ? raw.reason.trim().slice(0, 500) : "";
  if (!decision || reason.length < 2) {
    throw new PartnerError("invalid_review", "Choose approve or decline and record a short reason.");
  }
  const db = getPartnerDb();
  const reviewedAt = new Date().toISOString();
  return db.transaction(async (tx) => {
    const application = await tx.get<Row>(
      `SELECT application.*, link.age_group_id, link.group_id, link.unit_id
         FROM partner_group_join_applications application
         JOIN partner_group_join_links link ON link.id = application.join_link_id
        WHERE application.id = ?${tx.dialect === "postgres" ? " FOR UPDATE OF application" : ""}`,
      [applicationId],
    );
    if (
      !application ||
      !canManageScope(
        actor,
        String(application.group_id),
        application.unit_id ? String(application.unit_id) : null,
      )
    ) {
      throw new PartnerError("not_found", "Resource not found.", 404);
    }
    requireCompanionPilotAgeGroup(String(application.age_group_id));
    if (application.status !== "pending") {
      throw new PartnerError("stale_review", "This join request was already reviewed.", 409);
    }
    if (decision === "declined") {
      await tx.run(
        `UPDATE partner_group_join_applications
            SET status = 'declined', reviewed_at = ?, reviewed_by_user_id = ?,
                review_reason = ?
          WHERE id = ? AND status = 'pending'`,
        [reviewedAt, actor.user.id, reason, applicationId],
      );
      return { id: applicationId, status: "declined" };
    }
    const payload = readPayload(application);
    const invitation = await createApprovedJoinInvitationRecord(tx, actor, {
      ageGroupId: String(application.age_group_id),
      groupId: String(application.group_id),
      unitId: application.unit_id ? String(application.unit_id) : null,
      recipientLabel: payload.name,
      recipientTitle: cleanMemberTitle(payload.title),
    });
    const encrypted = encryptMinistryPayload(
      {
        name: payload.name,
        notes: JSON.stringify({
          title: payload.title,
          acceptPath: invitation.acceptPath,
        }),
      },
      `group-join-application:${applicationId}`,
    );
    await tx.run(
      `UPDATE partner_group_join_applications
          SET status = 'approved', encrypted_payload = ?, encryption_iv = ?,
              encryption_auth_tag = ?, encryption_key_version = ?,
              reviewed_at = ?, reviewed_by_user_id = ?, review_reason = ?
        WHERE id = ? AND status = 'pending'`,
      [
        encrypted.ciphertext,
        encrypted.iv,
        encrypted.authTag,
        encrypted.keyVersion,
        reviewedAt,
        actor.user.id,
        reason,
        applicationId,
      ],
    );
    return { id: applicationId, status: "approved" };
  });
}
