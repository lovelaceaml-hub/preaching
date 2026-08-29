import { createHmac } from "node:crypto";
import { isIP } from "node:net";
import type { NextRequest } from "next/server";
import { AUTH_RATE_LIMITS, type RateLimitRule } from "./auth-policy";
import { newId } from "./crypto";
import { getPartnerDb } from "./db";
import { PartnerError } from "./types";

type Row = Record<string, unknown>;

function canonicalClientAddress(value: string | null): string {
  const candidate = value?.split(",")[0]?.trim() ?? "";
  const version = isIP(candidate);
  if (version === 4) {
    const octets = candidate.split(".").map(Number);
    return octets.length === 4 && octets.every((octet) => octet >= 0 && octet <= 255)
      ? octets.join(".")
      : "unknown";
  }
  if (version !== 6) return "unknown";
  try {
    const hostname = new URL(`http://[${candidate}]/`).hostname;
    const canonical = hostname.startsWith("[") && hostname.endsWith("]")
      ? hostname.slice(1, -1)
      : hostname;
    return isIP(canonical) === 6 ? canonical.toLowerCase() : "unknown";
  } catch {
    return "unknown";
  }
}

function clientAddress(request: NextRequest): string {
  const vercelForwardedFor = request.headers.get("x-vercel-forwarded-for");
  return canonicalClientAddress(
    vercelForwardedFor !== null
      ? vercelForwardedFor
      : request.headers.get("x-forwarded-for"),
  );
}

function bucketKey(
  operation: RateLimitRule["operation"],
  dimension: RateLimitRule["dimension"],
  value: string,
): Buffer {
  const secret = process.env.PARTNER_RATE_LIMIT_KEY || process.env.ADMIN_PASSCODE;
  if (!secret && process.env.NODE_ENV === "production") {
    throw new Error("PARTNER_RATE_LIMIT_KEY is required in production.");
  }
  return createHmac("sha256", secret || "local-partner-rate-limit-key")
    .update(`${operation}:${dimension}:${value}`, "utf8")
    .digest();
}

function auditHash(label: string, value: string): Buffer {
  const secret = process.env.PARTNER_RATE_LIMIT_KEY || process.env.ADMIN_PASSCODE;
  if (!secret && process.env.NODE_ENV === "production") {
    throw new Error("PARTNER_RATE_LIMIT_KEY is required in production.");
  }
  return createHmac("sha256", secret || "local-partner-rate-limit-key")
    .update(`${label}:${value}`, "utf8")
    .digest();
}

export async function recordAuthOutcome(
  request: NextRequest,
  operation: RateLimitRule["operation"],
  outcomeCode: string,
  options: { succeeded: boolean; userId?: string; subject?: string } = { succeeded: false },
): Promise<void> {
  const db = getPartnerDb();
  const safeOutcome = /^[a-z0-9_]{1,80}$/.test(outcomeCode) ? outcomeCode : "unknown";
  console.info("Partner authentication outcome", { operation, outcome: safeOutcome });
  if (db.dialect !== "postgres") return;
  try {
    await db.run(
      `INSERT INTO partner_auth_attempts
        (id, operation, user_id, subject_hash, ip_hash, user_agent_hash, succeeded, outcome_code)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        newId("atm"),
        operation,
        options.userId ?? null,
        options.subject ? auditHash("subject", options.subject) : null,
        auditHash("ip", clientAddress(request)),
        request.headers.get("user-agent")
          ? auditHash("user-agent", request.headers.get("user-agent") as string)
          : null,
        options.succeeded,
        safeOutcome,
      ],
    );
  } catch (error) {
    // Recording the attempt is telemetry about an operation, not the operation.
    // Every caller runs this from a catch block, so a failure here would replace
    // the real answer — a clean 503 or 401 — with an opaque 500. Observed on
    // production: this route's operation is not in the CHECK list until
    // migration 027 lands, and a `23514` turned "email sign-in is unavailable"
    // into "internal error". The outcome still reaches the log above.
    console.warn("partner_auth_outcome_not_recorded", {
      operation,
      outcome: safeOutcome,
      code:
        error && typeof error === "object" && "code" in error &&
        /^[A-Z0-9_]{1,32}$/.test(String(error.code))
          ? String(error.code)
          : "unknown",
    });
  }
}

export async function enforceAuthRateLimit(
  request: NextRequest,
  operation: RateLimitRule["operation"],
  dimensions: Partial<Record<RateLimitRule["dimension"], string>> = {},
): Promise<void> {
  const rules = AUTH_RATE_LIMITS.filter(
    (candidate) =>
      candidate.operation === operation &&
      (candidate.dimension === "ip" || Boolean(dimensions[candidate.dimension])),
  );
  if (rules.length === 0) return;

  const db = getPartnerDb();
  for (const rule of rules) {
    const value = rule.dimension === "ip"
      ? clientAddress(request)
      : dimensions[rule.dimension];
    if (!value) continue;
    const key = bucketKey(operation, rule.dimension, value);
    const nowMs = Date.now();
    const now = new Date(nowMs).toISOString();
    await db.transaction(async (tx) => {
      const expiresAt = new Date(nowMs + rule.windowMs).toISOString();
      await tx.run(
        `INSERT INTO partner_auth_rate_buckets
         (bucket_key, operation, window_started_at, window_expires_at, attempt_count, updated_at)
         VALUES (?, ?, ?, ?, 0, ?)
         ON CONFLICT (bucket_key) DO NOTHING`,
        [key, operation, now, expiresAt, now],
      );
      const select = tx.dialect === "postgres"
        ? "SELECT * FROM partner_auth_rate_buckets WHERE bucket_key = ? FOR UPDATE"
        : "SELECT * FROM partner_auth_rate_buckets WHERE bucket_key = ?";
      const bucket = await tx.get<Row>(select, [key]);
      if (!bucket) throw new Error("Authentication rate-limit bucket was not initialized.");
      if (new Date(String(bucket.window_expires_at)).getTime() <= nowMs) {
        await tx.run(
          `UPDATE partner_auth_rate_buckets
              SET operation = ?, window_started_at = ?, window_expires_at = ?,
                  attempt_count = 1, blocked_until = NULL, updated_at = ?
            WHERE bucket_key = ?`,
          [operation, now, expiresAt, now, key],
        );
        return;
      }

      const blockedUntil = bucket.blocked_until
        ? new Date(String(bucket.blocked_until)).getTime()
        : 0;
      const attempts = Number(bucket.attempt_count);
      if (blockedUntil > nowMs || attempts >= rule.maxAttempts) {
        await tx.run(
          "UPDATE partner_auth_rate_buckets SET blocked_until = ?, updated_at = ? WHERE bucket_key = ?",
          [String(bucket.window_expires_at), now, key],
        );
        throw new PartnerError(
          "rate_limited",
          "Too many attempts. Wait a few minutes and try again.",
          429,
        );
      }
      await tx.run(
        "UPDATE partner_auth_rate_buckets SET attempt_count = attempt_count + 1, updated_at = ? WHERE bucket_key = ?",
        [now, key],
      );
    });
  }
}
