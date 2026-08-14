import postgres from "postgres";

const SERVERLESS_CONNECT_TIMEOUT_SECONDS = 5;
const SERVERLESS_IDLE_TIMEOUT_SECONDS = 20;
const SERVERLESS_MAX_LIFETIME_SECONDS = 5 * 60;
const SERVERLESS_KEEP_ALIVE_SECONDS = 20;

/**
 * The client-side deadlines that bound every database call. The driver has no
 * per-query timeout of its own and the pooler ignores the server-side ones, so
 * these are the only limits that actually fire. See the comment on
 * `createServerlessPostgresClient`.
 */
export const DATABASE_QUERY_DEADLINE_MS = 10_000;
export const DATABASE_TRANSACTION_DEADLINE_MS = 30_000;
export const DATABASE_SLOW_QUERY_MS = 2_500;

/** Error code carried by a call that blew through its deadline. */
export const DATABASE_DEADLINE_CODE = "DB_DEADLINE_EXCEEDED";

const DATABASE_ERROR_CODES = new Set([
  "08000",
  "08001",
  "08003",
  "08004",
  "08006",
  "08007",
  "08P01",
  "57P01",
  "57P02",
  "57P03",
  "57014",
  "ECONNREFUSED",
  "ECONNRESET",
  "ENETUNREACH",
  "ETIMEDOUT",
  // The driver's own settled-by-shutdown codes: a client torn down by the
  // deadline recovery below rejects everything still queued on it with these.
  "CONNECTION_CLOSED",
  "CONNECTION_DESTROYED",
  "CONNECTION_ENDED",
  DATABASE_DEADLINE_CODE,
]);

export function assertServerlessDatabaseUrl(databaseUrl: string): void {
  if (process.env.VERCEL_ENV !== "production") return;

  let parsed: URL;
  try {
    parsed = new URL(databaseUrl);
  } catch {
    throw new Error("DATABASE_URL is not a valid PostgreSQL connection string.");
  }

  const usesSupabasePooler = parsed.hostname.endsWith(".pooler.supabase.com");
  if (!usesSupabasePooler || parsed.port !== "6543") {
    throw new Error(
      "Production DATABASE_URL must use the Supabase transaction pooler on port 6543.",
    );
  }
}

/**
 * Nothing on the server side can stop a query on this client. The app has to.
 *
 * The pool is capped at a single connection against Supabase's transaction
 * pooler (port 6543), and three separate facts — all verified against
 * postgres.js 3.4.9 and Supabase's own documentation on August 14, 2026 —
 * mean a stalled query here has no natural end:
 *
 * 1. `statement_timeout` and `idle_in_transaction_session_timeout` are startup
 *    parameters. Supavisor in transaction mode does not apply them, so the 8s
 *    and 10s values this client used to send were dead weight and never once
 *    fired. They have been removed; only `application_name` still goes in the
 *    startup block.
 * 2. The driver has no client-side per-query timeout at all. `connect_timeout`
 *    covers only the handshake up to the first ReadyForQuery and is cleared
 *    (connection.js:552) *before* the internal `fetch_types` catalog round trip
 *    runs, so even that first query is already unbounded. A silently dead
 *    socket is noticed by TCP keepalive at roughly twelve minutes — long past
 *    the platform's 300-second request limit.
 * 3. Pipelined queries through Supavisor's transaction mode can lose their
 *    response entirely (porsager/postgres#970), leaving a promise that never
 *    settles. With `prepare: false` only parameterless statements pipeline,
 *    but the client is a process-wide singleton, so two concurrent requests on
 *    one warm instance are enough to pipeline.
 *
 * Measured on July 31, 2026: the signed-in Worship page fanned out six reads
 * with `Promise.all` and hung for 300 seconds against completely empty tables,
 * while the every-five-minute notification job on the same database began
 * failing with `57014 canceling statement due to statement timeout`. Both
 * cleared when the reads were made sequential. On August 14, 2026 six renders
 * of `/`, `/worship` and `/rooms` hung for the full 300 seconds in a single
 * three-minute burst with no fan-out anywhere in the code: one cold client
 * froze after `database_connection_configured`, and five warm requests queued
 * silently behind it.
 *
 * So the wrapper in `src/lib/partner/db.ts` bounds all of it in the app:
 *
 * - **Serialize.** A process-wide mutex lets one operation — a single query or
 *   a whole transaction — touch the client at a time, so nothing pipelines and
 *   nothing races the one connection. Sequential reads cost milliseconds here.
 * - **Deadline.** Every operation carries a hard client-side limit
 *   (`DATABASE_QUERY_DEADLINE_MS` / `DATABASE_TRANSACTION_DEADLINE_MS`) charged
 *   from the moment the caller asked, so lock wait, connect and execution all
 *   come out of the same budget. An operation that spent its whole budget
 *   waiting in line is refused the moment the lock reaches it, rather than
 *   starting a fresh clock.
 * - **Poison and recreate.** A deadline that trips while a statement is in
 *   flight means the connection is not trustworthy, so the client is ended with
 *   `{ timeout: 0 }` — the only call that force-settles promises stuck on it —
 *   and the singleton is dropped so the next request builds a fresh one. A
 *   queue-wait expiry sent nothing and so keeps the client.
 *   `isDatabaseUnavailable` recognizes both the deadline code and the driver's
 *   shutdown codes, so a trip lands on the same graceful "temporarily
 *   unavailable" path as any other outage.
 *
 * One honest cost of timing out and killing the connection: a deadline that
 * trips during COMMIT reports failure for a write the database may have
 * committed anyway. That is inherent to any timeout-and-kill scheme; the
 * idempotency layer around mutations is what keeps a retry from doubling it.
 *
 * Still: never issue database reads concurrently on this client. The mutex
 * turns a `Promise.all` of reads into a queue rather than a stall, but each
 * read then spends its own deadline waiting in line.
 */
export function createServerlessPostgresClient(databaseUrl: string) {
  assertServerlessDatabaseUrl(databaseUrl);
  if (process.env.VERCEL) {
    const parsed = new URL(databaseUrl);
    console.info("database_connection_configured", {
      provider: parsed.hostname.endsWith(".pooler.supabase.com") ? "supabase_pooler" : "postgres",
      host: parsed.hostname,
      port: parsed.port || "5432",
      vercelRegion: process.env.VERCEL_REGION ?? "unknown",
      transactionPooling: parsed.port === "6543",
    });
  }
  return postgres(databaseUrl, {
    max: 1,
    prepare: false,
    connect_timeout: SERVERLESS_CONNECT_TIMEOUT_SECONDS,
    idle_timeout: SERVERLESS_IDLE_TIMEOUT_SECONDS,
    max_lifetime: SERVERLESS_MAX_LIFETIME_SECONDS,
    keep_alive: SERVERLESS_KEEP_ALIVE_SECONDS,
    connection: {
      application_name: "lv-preaching-vercel",
    },
  });
}

export function isDatabaseUnavailable(error: unknown): boolean {
  let current: unknown = error;
  for (let depth = 0; current && depth < 4; depth += 1) {
    if (typeof current === "object") {
      const code = "code" in current ? String(current.code) : "";
      if (DATABASE_ERROR_CODES.has(code)) return true;
      const name = "name" in current ? String(current.name) : "";
      const message = "message" in current ? String(current.message).toLowerCase() : "";
      if (
        name === "PostgresError" &&
        (message.includes("timeout") ||
          message.includes("connection") ||
          message.includes("terminating"))
      ) {
        return true;
      }
      if (
        message.includes("connect timeout") ||
        message.includes("connection timeout") ||
        message.includes("connection terminated") ||
        message.includes("database_url must use the supabase transaction pooler")
      ) {
        return true;
      }
      current = "cause" in current ? current.cause : null;
    } else {
      current = null;
    }
  }
  return false;
}
