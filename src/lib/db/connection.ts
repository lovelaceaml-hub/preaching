import postgres from "postgres";

const SERVERLESS_CONNECT_TIMEOUT_SECONDS = 5;
const SERVERLESS_IDLE_TIMEOUT_SECONDS = 20;
const SERVERLESS_MAX_LIFETIME_SECONDS = 5 * 60;
const STATEMENT_TIMEOUT_MS = 8_000;
const IDLE_TRANSACTION_TIMEOUT_MS = 10_000;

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
    connection: {
      application_name: "lv-preaching-vercel",
      statement_timeout: STATEMENT_TIMEOUT_MS,
      idle_in_transaction_session_timeout: IDLE_TRANSACTION_TIMEOUT_MS,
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
