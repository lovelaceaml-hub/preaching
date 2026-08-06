import type { PartnerSql } from "./db";

type Row = Record<string, unknown>;

/**
 * Accounts that may not hold a session opened by a shared secret.
 *
 * Administrators, Worship coordinators, and every role the app already calls
 * protected sign in with a passkey, full stop. PIN sign-in has enforced this
 * for administrators and coordinators since the pilot; magic links and
 * passwords are the same kind of credential, so they answer to the same rule —
 * and they must answer to the *same test*, which is why it lives here instead
 * of being written out a third time.
 *
 * The set is deliberately PROTECTED_RECOVERY_ROLES, not just `app_admin`. An
 * overseer or a group leader can read and change other members' details, and a
 * mailbox is a weaker thing to hold than a device. Anything that cannot be
 * recovered by another leader must not be reachable by a link in an inbox.
 *
 * The way back in for one of these accounts is account recovery, which produces
 * a restricted enrollment session (set a PIN, add a passkey), not a session.
 */
export async function requiresPasskeySignIn(
  db: PartnerSql,
  userId: string,
): Promise<boolean> {
  const privileged = db.dialect === "postgres"
    ? await db.get<Row>(
      `SELECT (
         EXISTS (
           SELECT 1 FROM partner_global_role_appointments appointment
            WHERE appointment.user_id = ?
              AND appointment.role IN ('app_admin', 'overseer', 'assistant_overseer')
              AND appointment.ended_at IS NULL
         )
         OR EXISTS (
           SELECT 1 FROM partner_scoped_role_appointments appointment
            WHERE appointment.user_id = ?
              AND appointment.role = 'group_leader'
              AND appointment.ended_at IS NULL
         )
         OR EXISTS (
           SELECT 1 FROM partner_memberships membership
            WHERE membership.user_id = ?
              AND membership.role IN ('app_admin', 'group_leader')
              AND membership.active = 1
         )
         OR EXISTS (
           SELECT 1 FROM worship_department_memberships membership
            WHERE membership.user_id = ?
              AND membership.membership_role = 'coordinator'
              AND membership.ended_at IS NULL
         )
       ) AS required`,
      [userId, userId, userId, userId],
    )
    : await db.get<Row>(
      `SELECT EXISTS (
         SELECT 1 FROM partner_memberships membership
          WHERE membership.user_id = ?
            AND membership.role IN ('app_admin', 'group_leader')
            AND membership.active = 1
       ) AS required`,
      [userId],
    );
  return (
    privileged?.required === true ||
    privileged?.required === 1 ||
    privileged?.required === "1"
  );
}
