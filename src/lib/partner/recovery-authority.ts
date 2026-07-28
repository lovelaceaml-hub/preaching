import type { PartnerSql } from "./db";
import { PartnerError } from "./types";

type Row = Record<string, unknown>;

async function lockUserAuthority(db: PartnerSql, userId: string): Promise<void> {
  if (db.dialect === "postgres") {
    await db.run(
      "SELECT pg_advisory_xact_lock(hashtext(?))",
      [`partner-user-authority:${userId}`],
    );
  }
}

export async function requireRecoveryAuthority(
  db: PartnerSql,
  recoveryTokenId: string,
): Promise<Row> {
  const recovery = await db.get<Row>(
    `SELECT * FROM partner_recovery_tokens WHERE id = ? FOR UPDATE`,
    [recoveryTokenId],
  );
  if (!recovery) {
    throw new PartnerError("recovery_unavailable", "This recovery link is unavailable.", 404);
  }
  const userIds = [
    String(recovery.issued_by_user_id),
    String(recovery.target_user_id),
  ].sort();
  for (const userId of userIds) await lockUserAuthority(db, userId);

  const profiles = await db.get<Row>(
    `SELECT
       EXISTS (
         SELECT 1 FROM partner_profiles
          WHERE id = ? AND active = 1
       ) AS issuer_active,
       EXISTS (
         SELECT 1 FROM partner_profiles
          WHERE id = ? AND active = 1
       ) AS target_active`,
    [recovery.issued_by_user_id, recovery.target_user_id],
  );
  if (!profiles?.issuer_active || !profiles.target_active) {
    throw new PartnerError("recovery_unavailable", "This recovery link is unavailable.", 404);
  }

  const protectedTarget = await db.get<Row>(
    `SELECT
       EXISTS (
         SELECT 1 FROM partner_global_role_appointments
          WHERE user_id = ? AND ended_at IS NULL
       ) OR EXISTS (
         SELECT 1 FROM partner_scoped_role_appointments
          WHERE user_id = ? AND role = 'group_leader' AND ended_at IS NULL
       ) AS protected`,
    [recovery.target_user_id, recovery.target_user_id],
  );

  if (recovery.issued_under_global_appointment_id) {
    const authority = await db.get<Row>(
      `SELECT id FROM partner_global_role_appointments
        WHERE id = ? AND user_id = ? AND role = 'app_admin' AND ended_at IS NULL
        FOR UPDATE`,
      [recovery.issued_under_global_appointment_id, recovery.issued_by_user_id],
    );
    if (
      !authority ||
      (protectedTarget?.protected && recovery.target_user_id === recovery.issued_by_user_id)
    ) {
      throw new PartnerError("recovery_unavailable", "This recovery link is unavailable.", 404);
    }
    return recovery;
  }

  const authority = await db.get<Row>(
    `SELECT appointment.id, appointment.group_id
       FROM partner_scoped_role_appointments appointment
      WHERE appointment.id = ? AND appointment.user_id = ?
        AND appointment.role = 'group_leader' AND appointment.ended_at IS NULL
      FOR UPDATE`,
    [recovery.issued_under_scoped_appointment_id, recovery.issued_by_user_id],
  );
  const placement = await db.get<Row>(
    `SELECT group_id FROM partner_roster_placements
      WHERE user_id = ? AND ended_at IS NULL
      FOR UPDATE`,
    [recovery.target_user_id],
  );
  if (
    !authority ||
    !placement ||
    authority.group_id !== placement.group_id ||
    protectedTarget?.protected
  ) {
    throw new PartnerError("recovery_unavailable", "This recovery link is unavailable.", 404);
  }
  return recovery;
}
