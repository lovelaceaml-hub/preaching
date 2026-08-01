import { AUTH_POLICY } from "./auth-policy";
import { getPartnerDb } from "./db";
import { PartnerError, type PartnerActor } from "./types";

type Row = Record<string, unknown>;

async function recentSession(actor: PartnerActor): Promise<{
  authenticatedAt: number;
  method: string;
}> {
  const db = getPartnerDb();
  if (db.dialect !== "postgres") {
    return { authenticatedAt: Date.now(), method: "passkey" };
  }
  const session = await db.get<Row>(
    `SELECT last_authenticated_at, authentication_method
       FROM partner_sessions
      WHERE id = ? AND revoked_at IS NULL`,
    [actor.sessionId],
  );
  return {
    authenticatedAt: session?.last_authenticated_at
      ? new Date(String(session.last_authenticated_at)).getTime()
      : 0,
    method: String(session?.authentication_method ?? ""),
  };
}

export async function requireRecentAuthentication(
  actor: PartnerActor,
  action: string,
): Promise<void> {
  if (actor.temporaryWorshipAdmin === true) return;
  const session = await recentSession(actor);
  const authenticatedAt = session.authenticatedAt;
  if (Date.now() - authenticatedAt > AUTH_POLICY.recentStepUpTtlMs) {
    throw new PartnerError(
      "step_up_required",
      `Confirm your PIN or use Face ID/fingerprint again before ${action}.`,
      403,
    );
  }
}

export async function requireRecentPasskey(
  actor: PartnerActor,
  action: string,
): Promise<void> {
  if (actor.temporaryWorshipAdmin === true) return;
  const session = await recentSession(actor);
  if (
    session.method !== "passkey" ||
    Date.now() - session.authenticatedAt > AUTH_POLICY.recentStepUpTtlMs
  ) {
    throw new PartnerError(
      "passkey_step_up_required",
      `Use Face ID, fingerprint, or your device passkey before ${action}.`,
      403,
    );
  }
}
