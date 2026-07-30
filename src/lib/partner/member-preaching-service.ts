import { getPartnerDb } from "./db";
import { newId } from "./crypto";
import {
  decryptMinistryPayload,
  encryptMinistryPayload,
} from "./ministry-crypto";
import { requireCompanionPilotActor } from "./companion-access";
import { PartnerError, type PartnerActor } from "./types";

type Row = Record<string, unknown>;

function cleanText(value: unknown, label: string, maximum: number): string {
  const text = typeof value === "string" ? value.trim() : "";
  if (text.length > maximum) {
    throw new PartnerError(
      "invalid_request",
      `${label} must be ${maximum} characters or fewer.`,
    );
  }
  return text;
}

function decodeProfile(row: Row) {
  return decryptMinistryPayload(
    {
      ciphertext: Buffer.from(row.encrypted_payload as Uint8Array),
      iv: Buffer.from(row.encryption_iv as Uint8Array),
      authTag: Buffer.from(row.encryption_auth_tag as Uint8Array),
      keyVersion: Number(row.encryption_key_version),
    },
    `member-preaching-profile:${String(row.user_id)}`,
  );
}

export async function getMemberPreachingProfile(actor: PartnerActor) {
  requireCompanionPilotActor(actor);
  const row = await getPartnerDb().get<Row>(
    "SELECT * FROM partner_member_preaching_profiles WHERE user_id = ?",
    [actor.user.id],
  );
  if (!row) {
    return {
      profile: {
        preferredLocationId: null,
        homeLocation: "",
        workLocation: "",
        workHours: "",
        workSchedule: "",
        version: 0,
      },
    };
  }
  const payload = decodeProfile(row);
  return {
    profile: {
      preferredLocationId:
        row.preferred_location_id === null
          ? null
          : Number(row.preferred_location_id),
      homeLocation: String(payload.homeLocation ?? ""),
      workLocation: String(payload.workLocation ?? ""),
      workHours: String(payload.workHours ?? ""),
      workSchedule: String(payload.workSchedule ?? ""),
      version: Number(row.version),
    },
  };
}

export async function saveMemberPreachingProfile(
  actor: PartnerActor,
  raw: Row,
) {
  requireCompanionPilotActor(actor);
  const expectedVersion = Number(raw.version);
  if (!Number.isInteger(expectedVersion) || expectedVersion < 0) {
    throw new PartnerError("invalid_version", "Current profile version is required.");
  }
  const preferredLocationId =
    raw.preferredLocationId === null ||
    raw.preferredLocationId === undefined ||
    raw.preferredLocationId === ""
      ? null
      : Number(raw.preferredLocationId);
  const db = getPartnerDb();
  return db.transaction(async (tx) => {
    const current = await tx.get<Row>(
      "SELECT * FROM partner_member_preaching_profiles WHERE user_id = ?",
      [actor.user.id],
    );
    const currentVersion = Number(current?.version ?? 0);
    if (currentVersion !== expectedVersion) {
      throw new PartnerError(
        "stale_version",
        "Your preaching details changed. Refresh before saving.",
        409,
      );
    }
    if (preferredLocationId !== null) {
      const location = await tx.get<Row>(
        "SELECT id FROM locations WHERE id = ? AND active = TRUE",
        [preferredLocationId],
      );
      if (!location) {
        throw new PartnerError("invalid_location", "Choose an active preaching location.");
      }
    }
    const payload = {
      homeLocation: cleanText(raw.homeLocation, "Home location", 500),
      workLocation: cleanText(raw.workLocation, "Work location", 500),
      workHours: cleanText(raw.workHours, "Work hours", 500),
      workSchedule: cleanText(raw.workSchedule, "Work schedule", 2000),
    };
    const encrypted = encryptMinistryPayload(
      payload,
      `member-preaching-profile:${actor.user.id}`,
    );
    const updatedAt = new Date().toISOString();
    const nextVersion = currentVersion + 1;
    if (current) {
      const updated = await tx.run(
        `UPDATE partner_member_preaching_profiles
            SET preferred_location_id = ?, encrypted_payload = ?,
                encryption_iv = ?, encryption_auth_tag = ?,
                encryption_key_version = ?, version = ?, updated_at = ?
          WHERE user_id = ? AND version = ?`,
        [
          preferredLocationId,
          encrypted.ciphertext,
          encrypted.iv,
          encrypted.authTag,
          encrypted.keyVersion,
          nextVersion,
          updatedAt,
          actor.user.id,
          currentVersion,
        ],
      );
      if (updated.changes !== 1) {
        throw new PartnerError(
          "stale_version",
          "Your preaching details changed. Refresh before saving.",
          409,
        );
      }
    } else {
      await tx.run(
        `INSERT INTO partner_member_preaching_profiles
          (user_id, preferred_location_id, encrypted_payload, encryption_iv,
           encryption_auth_tag, encryption_key_version, version, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, 1, ?)`,
        [
          actor.user.id,
          preferredLocationId,
          encrypted.ciphertext,
          encrypted.iv,
          encrypted.authTag,
          encrypted.keyVersion,
          updatedAt,
        ],
      );
    }
    await tx.run(
      `INSERT INTO partner_audit_events
        (id, actor_user_id, age_group_id, action, resource_type, resource_id,
         before_json, after_json, created_at)
       VALUES (?, ?, ?, 'member_preaching_profile.update',
               'member_preaching_profile', ?, NULL, ?, ?)`,
      [
        newId("aud"),
        actor.user.id,
        actor.capabilities.activeRosterPlacement?.ageGroupId ?? null,
        actor.user.id,
        JSON.stringify({
          version: nextVersion,
          preferredLocationSet: preferredLocationId !== null,
          homeLocationSet: Boolean(payload.homeLocation),
          workLocationSet: Boolean(payload.workLocation),
          workScheduleSet: Boolean(payload.workSchedule || payload.workHours),
        }),
        updatedAt,
      ],
    );
    return {
      profile: {
        preferredLocationId,
        ...payload,
        version: nextVersion,
      },
    };
  });
}
