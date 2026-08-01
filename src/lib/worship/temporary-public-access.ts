import {
  createHmac,
  randomBytes,
  timingSafeEqual,
} from "node:crypto";
import type { NextRequest } from "next/server";

import { activeActorForUser } from "@/lib/partner/service";
import type { PartnerActor } from "@/lib/partner/types";
import { getPartnerDb } from "@/lib/partner/db";
import { PartnerError } from "@/lib/partner/types";
import { isTemporaryPublicWorshipAccessEnabled } from "./flags";

export const TEMPORARY_WORSHIP_ADMIN_COOKIE =
  "__Host-lv_zion_temporary_worship_admin";

const TOKEN_VERSION = "v1";
const TOKEN_TTL_MS = 12 * 60 * 60 * 1000;
const TEMPORARY_WORSHIP_SESSION_ID = "temporary-worship-admin";

type Row = Record<string, unknown>;

function configuredPin(): string {
  const pin = process.env.WORSHIP_TEMPORARY_ADMIN_PIN?.trim() ?? "";
  if (!/^\d{4,12}$/.test(pin)) {
    throw new PartnerError(
      "temporary_access_unavailable",
      "Temporary admin access is not configured.",
      503,
    );
  }
  return pin;
}

function signingSecret(): string {
  const secret = process.env.PARTNER_PIN_PEPPER;
  if (!secret) {
    throw new PartnerError(
      "temporary_access_unavailable",
      "Temporary admin access is not configured.",
      503,
    );
  }
  return secret;
}

function signature(payload: string): string {
  return createHmac("sha256", signingSecret()).update(payload).digest("base64url");
}

function sameValue(left: string, right: string): boolean {
  const leftBytes = Buffer.from(left, "utf8");
  const rightBytes = Buffer.from(right, "utf8");
  return leftBytes.length === rightBytes.length && timingSafeEqual(leftBytes, rightBytes);
}

function temporaryAccessEnabled(): void {
  if (!isTemporaryPublicWorshipAccessEnabled()) {
    throw new PartnerError("not_found", "Resource not found.", 404);
  }
}

function validToken(value: string | undefined): { expiresAt: number } | null {
  if (!value) return null;
  const [version, expiry, nonce, providedSignature] = value.split(".");
  if (
    version !== TOKEN_VERSION ||
    !/^\d{13}$/.test(expiry ?? "") ||
    !/^[A-Za-z0-9_-]{22,}$/.test(nonce ?? "") ||
    !providedSignature
  ) {
    return null;
  }
  const expiresAt = Number(expiry);
  if (!Number.isFinite(expiresAt) || expiresAt <= Date.now()) return null;
  const payload = `${version}.${expiry}.${nonce}`;
  try {
    return sameValue(providedSignature, signature(payload)) ? { expiresAt } : null;
  } catch {
    return null;
  }
}

async function temporaryAdminActor(): Promise<PartnerActor> {
  const db = getPartnerDb();
  if (db.dialect !== "postgres") {
    throw new PartnerError(
      "temporary_access_unavailable",
      "Temporary admin access requires the production database.",
      503,
    );
  }
  const rows = await db.all<Row>(
    `SELECT DISTINCT profile.id
       FROM partner_profiles profile
       JOIN partner_global_role_appointments role
         ON role.user_id = profile.id
        AND role.role = 'app_admin'
        AND role.started_at <= CURRENT_TIMESTAMP
        AND role.ended_at IS NULL
      WHERE profile.active = TRUE
      ORDER BY profile.id
      LIMIT 2`,
  );
  if (rows.length !== 1) {
    throw new PartnerError(
      "temporary_access_unavailable",
      "Temporary admin access needs exactly one active LV Zion administrator.",
      503,
    );
  }
  const actor = await activeActorForUser(db, String(rows[0].id));
  if (!actor?.isAppAdmin) {
    throw new PartnerError(
      "temporary_access_unavailable",
      "Temporary admin access could not load the LV Zion administrator.",
      503,
    );
  }
  return {
    ...actor,
    sessionId: TEMPORARY_WORSHIP_SESSION_ID,
    sessionExpiresAt: new Date(Date.now() + TOKEN_TTL_MS).toISOString(),
    temporaryWorshipAdmin: true,
  };
}

export function issueTemporaryWorshipAdminCookie(input: unknown): {
  value: string;
  expiresAt: Date;
} {
  temporaryAccessEnabled();
  const suppliedPin = typeof input === "string" ? input : "";
  if (!sameValue(suppliedPin, configuredPin())) {
    throw new PartnerError("invalid_credentials", "That admin PIN is not correct.", 401);
  }
  const expiresAt = new Date(Date.now() + TOKEN_TTL_MS);
  const nonce = randomBytes(24).toString("base64url");
  const payload = `${TOKEN_VERSION}.${expiresAt.getTime()}.${nonce}`;
  return { value: `${payload}.${signature(payload)}`, expiresAt };
}

export async function temporaryWorshipAdminActorFromCookie(
  value: string | undefined,
): Promise<PartnerActor | null> {
  if (!isTemporaryPublicWorshipAccessEnabled() || !validToken(value)) return null;
  return temporaryAdminActor();
}

/** Exported for the narrow unit test that guards the cookie against tampering. */
export function isValidTemporaryWorshipAdminCookie(value: string | undefined): boolean {
  return validToken(value) !== null;
}

export async function temporaryWorshipAdminActorForRequest(
  request: NextRequest,
): Promise<PartnerActor | null> {
  return temporaryWorshipAdminActorFromCookie(
    request.cookies.get(TEMPORARY_WORSHIP_ADMIN_COOKIE)?.value,
  );
}

/**
 * Keeps the temporary unlock scoped to Worship while making it take precedence
 * over an older member session on the same device. The caller supplies the
 * ordinary-session lookup, so Partner and Companion routes never invoke this.
 */
export async function resolveWorshipActorWithTemporaryAccess<T>(
  temporaryActor: () => Promise<T | null>,
  ordinaryActor: () => Promise<T | null>,
): Promise<T | null> {
  return await temporaryActor() ?? await ordinaryActor();
}

export function isTemporaryWorshipAdmin(actor: PartnerActor): boolean {
  return actor.temporaryWorshipAdmin === true &&
    actor.sessionId === TEMPORARY_WORSHIP_SESSION_ID;
}
