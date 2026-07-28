import { AUTH_POLICY } from "./auth-policy";
import { getPartnerDb } from "./db";
import { PartnerError, type PartnerActor } from "./types";

type Row = Record<string, unknown>;

export async function requireRecentPasskey(actor: PartnerActor, action: string): Promise<void> {
  const db = getPartnerDb();
  if (db.dialect !== "postgres") return;
  const session = await db.get<Row>(
    `SELECT last_authenticated_at
       FROM partner_sessions
      WHERE id = ? AND revoked_at IS NULL`,
    [actor.sessionId],
  );
  const authenticatedAt = session?.last_authenticated_at
    ? new Date(String(session.last_authenticated_at)).getTime()
    : 0;
  if (Date.now() - authenticatedAt > AUTH_POLICY.recentStepUpTtlMs) {
    throw new PartnerError(
      "step_up_required",
      `Confirm your PIN or use Face ID/fingerprint again before ${action}.`,
      403,
    );
  }
}
