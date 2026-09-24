import postgres from "postgres";
import { access, mkdir, mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { execFile } from "node:child_process";
import { createServer } from "node:net";
import { randomBytes } from "node:crypto";
import path from "node:path";
import { promisify } from "node:util";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { applyAccountTransfer, previewAccountTransfer } from "./account-transfer";
import { setPartnerDbForTests, type PartnerSql, type SqlRunResult } from "./db";
import type { PartnerActor } from "./types";

type Row = Record<string, unknown>;
type QueryClient = Pick<postgres.Sql, "unsafe"> | postgres.TransactionSql;
type PostgresParameter = postgres.ParameterOrJSON<never>;
const execFileAsync = promisify(execFile);

// pg_ctl and the postmaster it starts need a valid locale in their environment,
// or PostgreSQL on macOS aborts with "postmaster became multithreaded during
// startup". The clusters are created with --no-locale, so C matches them.
const POSTGRES_CHILD_ENVIRONMENT: NodeJS.ProcessEnv = { ...process.env, LC_ALL: "C", LANG: "C" };

// The same Homebrew cluster the Section 4A contention harness uses.
const POSTGRES_BINARIES = {
  createdb: "/opt/homebrew/bin/createdb",
  initdb: "/opt/homebrew/bin/initdb",
  pgCtl: "/opt/homebrew/bin/pg_ctl",
  pgIsReady: "/opt/homebrew/bin/pg_isready",
} as const;

type DisposablePostgres = Readonly<{ clusterRoot: string; socketRoot: string; port: number; url: string; databaseName: string }>;

async function binariesPresent(): Promise<boolean> {
  try {
    for (const binary of Object.values(POSTGRES_BINARIES)) await access(binary);
    return true;
  } catch {
    return false;
  }
}

async function loopbackPort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      const port = typeof address === "object" && address ? address.port : 0;
      server.close(() => (port ? resolve(port) : reject(new Error("No loopback port was available."))));
    });
  });
}

async function waitForPostgres(port: number, socketRoot: string): Promise<void> {
  for (let attempt = 0; attempt < 200; attempt += 1) {
    try {
      await execFileAsync(POSTGRES_BINARIES.pgIsReady, ["-h", "127.0.0.1", "-p", String(port)]);
      return;
    } catch {
      await new Promise((resolve) => setImmediate(resolve));
    }
  }
  throw new Error(`The disposable PostgreSQL cluster at ${socketRoot} never became ready.`);
}

async function startDisposablePostgres(): Promise<DisposablePostgres> {
  const marker = `lv_zion_${randomBytes(16).toString("hex")}`;
  const clusterRoot = await mkdtemp(path.join("/private/tmp", `${marker}-cluster-`));
  const socketRoot = path.join(clusterRoot, "socket");
  const databaseName = marker;
  try {
    // initdb runs inside the guard so a failure there also removes the
    // temporary directory mkdtemp just created.
    await execFileAsync(POSTGRES_BINARIES.initdb, ["--no-locale", "--encoding=UTF8", "--auth=trust", "-D", clusterRoot]);
    await mkdir(socketRoot);
    const port = await loopbackPort();
    await execFileAsync(POSTGRES_BINARIES.pgCtl, [
      "-D", clusterRoot,
      "-o", `-h 127.0.0.1 -k ${socketRoot} -p ${port}`,
      "-l", path.join(clusterRoot, "postgres.log"),
      "-w", "start",
    ], { env: POSTGRES_CHILD_ENVIRONMENT });
    await waitForPostgres(port, socketRoot);
    await execFileAsync(POSTGRES_BINARIES.createdb, ["-h", "127.0.0.1", "-p", String(port), databaseName]);
    const url = `postgresql://127.0.0.1:${port}/${databaseName}`;
    if (new URL(url).hostname !== "127.0.0.1" || !databaseName.startsWith("lv_zion_")) {
      throw new Error("The disposable PostgreSQL URL failed its loopback and marker checks.");
    }
    return { clusterRoot, socketRoot, port, url, databaseName };
  } catch (error) {
    // Remove whatever was created before the failure propagates.
    await stopDisposablePostgres({ clusterRoot, socketRoot, port: 0, url: "", databaseName });
    throw error;
  }
}

async function stopDisposablePostgres(target: DisposablePostgres | undefined): Promise<void> {
  if (!target) return;
  try {
    await execFileAsync(POSTGRES_BINARIES.pgCtl, ["-D", target.clusterRoot, "-m", "immediate", "-w", "stop"]);
  } catch {
    // A cluster that never started has nothing to stop; the directory still goes.
  } finally {
    await rm(target.clusterRoot, { recursive: true, force: true });
  }
}

/**
 * Deterministic barrier: spin on the server's own lock-wait view until the
 * second backend is actually blocked. No sleeps, and no fixed durations.
 */
async function waitForBlockedBackend(observer: postgres.Sql): Promise<void> {
  for (let attempt = 0; attempt < 20_000; attempt += 1) {
    const rows = await observer.unsafe<Row[]>(
      "SELECT COUNT(*)::INT AS waiting FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'",
    );
    if (Number(rows[0]?.waiting ?? 0) >= 1) return;
    await new Promise((resolve) => setImmediate(resolve));
  }
  throw new Error("The second apply never reached a lock wait.");
}

function numbered(query: string): string {
  let index = 0;
  return query.replace(/\?/g, () => `$${++index}`);
}

class LocalPostgresPartnerSql implements PartnerSql {
  readonly dialect = "postgres" as const;

  constructor(
    private readonly client: QueryClient,
    private readonly root?: postgres.Sql,
    private readonly afterRun?: (query: string, client: QueryClient) => Promise<void>,
  ) {}

  async all<T extends Row>(query: string, params: unknown[] = []): Promise<T[]> {
    return (await this.client.unsafe<T[]>(numbered(query), params as PostgresParameter[])) as T[];
  }

  async get<T extends Row>(query: string, params: unknown[] = []): Promise<T | undefined> {
    return (await this.all<T>(query, params))[0];
  }

  async run(query: string, params: unknown[] = []): Promise<SqlRunResult> {
    const result = await this.client.unsafe(numbered(query), params as PostgresParameter[]);
    if (this.afterRun) await this.afterRun(query, this.client);
    return { changes: Number(result.count ?? 0) };
  }

  async transaction<T>(work: (tx: PartnerSql) => Promise<T>): Promise<T> {
    if (!this.root) throw new Error("Nested local PostgreSQL transactions are unsupported.");
    return (await this.root.begin(async (connection) => work(
      new LocalPostgresPartnerSql(connection, undefined, this.afterRun),
    ))) as T;
  }
}

// Every identifier below is fictional test data.
const ADMIN = "usr_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const SOURCE = "usr_bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";
const FIRST_DESTINATION = "usr_cccccccccccccccccccccccccccccccc";
const SECOND_DESTINATION = "usr_dddddddddddddddddddddddddddddddd";
// A second, untouched source so the race test starts from a clean account.
const RACE_SOURCE = "usr_eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee";
const ADMIN_SESSION = "ses_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";

const actor: PartnerActor = {
  sessionId: ADMIN_SESSION,
  user: { id: ADMIN, displayName: "Transfer Admin", username: "transferadmin", memberTitle: null, language: "en", active: true },
  memberships: [],
  modules: { worship: false, rooms: false },
  isAppAdmin: true,
  ageGroupIds: [],
  managedGroupIds: [],
  managedUnitIds: [],
  capabilities: {} as PartnerActor["capabilities"],
};

const available = await binariesPresent();
const describeIfPostgres = available ? describe.sequential : describe.skip;

if (!available) {
  console.warn("Skipping account transfer contention: PostgreSQL 16 binaries were not found under /opt/homebrew/bin.");
}

describeIfPostgres("Section 4B real PostgreSQL transfer contention", () => {
  let disposable: DisposablePostgres | undefined;
  let applyConnection: postgres.Sql;
  let writerConnection: postgres.Sql;
  let observer: postgres.Sql;
  const previousFlag = process.env.LV_ZION_ACCOUNT_TRANSFER_ENABLED;

  beforeAll(async () => {
    disposable = await startDisposablePostgres();
    applyConnection = postgres(disposable.url, { max: 1, prepare: false });
    writerConnection = postgres(disposable.url, { max: 1, prepare: false });
    observer = postgres(disposable.url, { max: 1, prepare: false });
    await observer.unsafe(`
      DO $$ BEGIN CREATE ROLE service_role; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
      DO $$ BEGIN CREATE ROLE anon; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
      DO $$ BEGIN CREATE ROLE authenticated; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
    `);
    const legacyDirectory = path.join(process.cwd(), "migrations", "legacy");
    for (const file of (await readdir(legacyDirectory)).filter((name) => /^\d{3}_[a-z0-9_]+\.sql$/.test(name)).sort()) {
      await observer.unsafe(await readFile(path.join(legacyDirectory, file), "utf8"));
    }
    const migrationDirectory = path.join(process.cwd(), "migrations", "partner");
    for (const file of (await readdir(migrationDirectory)).filter((name) => /^\d{3}_[a-z0-9_]+\.sql$/.test(name)).sort()) {
      await observer.unsafe(await readFile(path.join(migrationDirectory, file), "utf8"));
    }
    await observer.unsafe(`
      INSERT INTO partner_profiles(id, display_name, created_at, updated_at)
      VALUES
        ('${ADMIN}', 'Transfer Admin', CURRENT_TIMESTAMP::TEXT, CURRENT_TIMESTAMP::TEXT),
        ('${SOURCE}', 'Source Member', CURRENT_TIMESTAMP::TEXT, CURRENT_TIMESTAMP::TEXT),
        ('${RACE_SOURCE}', 'Race Source Member', CURRENT_TIMESTAMP::TEXT, CURRENT_TIMESTAMP::TEXT),
        ('${FIRST_DESTINATION}', 'First Destination', CURRENT_TIMESTAMP::TEXT, CURRENT_TIMESTAMP::TEXT),
        ('${SECOND_DESTINATION}', 'Second Destination', CURRENT_TIMESTAMP::TEXT, CURRENT_TIMESTAMP::TEXT);
      INSERT INTO partner_global_role_appointments(id, user_id, role, started_at, appointment_reason)
      VALUES ('gra_contention_admin', '${ADMIN}', 'app_admin', CURRENT_TIMESTAMP, 'Contention administrator');
      INSERT INTO partner_password_credentials(user_id, password_salt, password_hash, algorithm, created_at, updated_at)
      VALUES
        ('${ADMIN}', decode(repeat('00', 16), 'hex'), decode(repeat('11', 64), 'hex'), 'scrypt-v1', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
        ('${FIRST_DESTINATION}', decode(repeat('00', 16), 'hex'), decode(repeat('11', 64), 'hex'), 'scrypt-v1', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
        ('${SECOND_DESTINATION}', decode(repeat('00', 16), 'hex'), decode(repeat('11', 64), 'hex'), 'scrypt-v1', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP);
      INSERT INTO partner_sessions(
        id, token_hash, user_id, expires_at, created_at, last_seen_at,
        profile_lifecycle_version, auth_generation, authentication_method,
        idle_expires_at, absolute_expires_at, last_authenticated_at
      )
      SELECT '${ADMIN_SESSION}', decode(repeat('51', 32), 'hex'), id,
             '2099-01-01T00:00:00Z', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP,
             lifecycle_version, auth_generation, 'passkey',
             '2099-01-01T00:00:00Z', '2099-01-02T00:00:00Z', CURRENT_TIMESTAMP
        FROM partner_profiles WHERE id = '${ADMIN}';
    `);
    process.env.LV_ZION_ACCOUNT_TRANSFER_ENABLED = "true";
  }, 300_000);

  afterAll(async () => {
    setPartnerDbForTests(null);
    if (previousFlag === undefined) delete process.env.LV_ZION_ACCOUNT_TRANSFER_ENABLED;
    else process.env.LV_ZION_ACCOUNT_TRANSFER_ENABLED = previousFlag;
    await Promise.all([applyConnection?.end(), writerConnection?.end(), observer?.end()].filter(Boolean));
    await stopDisposablePostgres(disposable);
  }, 300_000);

  it("blocks a second connection writing to a frozen source and leaves no orphan grant", async () => {
    setPartnerDbForTests(new LocalPostgresPartnerSql(applyConnection, applyConnection));
    const preview = await previewAccountTransfer(
      actor,
      { sourceUserId: SOURCE, destinationUserId: FIRST_DESTINATION, reason: "frozen source contention" },
      "contention-freeze-preview",
    );
    const previewBody = preview.body as { transferId: string; transferRevision: number; canApply: boolean };
    expect(previewBody.canApply).toBe(true);

    let writerSettled = false;
    let writerError: Error | undefined;
    let writerStarted: (() => void) | undefined;
    const writerReady = new Promise<void>((resolve) => { writerStarted = resolve; });
    setPartnerDbForTests(new LocalPostgresPartnerSql(applyConnection, applyConnection, async (query) => {
      if (!query.includes("freeze_transfer_source")) return;
      // Deterministic barrier: the freeze is committed to this transaction's
      // snapshot, and the second connection starts only now. No sleeps.
      void writerConnection.unsafe(
        "INSERT INTO partner_module_grants(id, user_id, module, granted_by_user_id) VALUES ($1, $2, 'rooms', $3)",
        ["mg_contention_orphan", SOURCE, ADMIN],
      ).then(() => { writerSettled = true; }).catch((error: Error) => { writerSettled = true; writerError = error; });
      writerStarted?.();
    }));
    const applied = await applyAccountTransfer(
      actor,
      { transferId: previewBody.transferId, transferRevision: previewBody.transferRevision },
      "contention-freeze-apply",
    );
    expect(applied.body).toMatchObject({ state: "applied" });
    await writerReady;
    // The apply transaction has committed, so the waiting writer now resolves.
    while (!writerSettled) await new Promise((resolve) => setImmediate(resolve));
    expect(writerError).toBeDefined();
    expect(String(writerError?.message)).toMatch(/frozen/i);
    const orphans = await observer.unsafe<Row[]>("SELECT id FROM partner_module_grants WHERE user_id = $1", [SOURCE]);
    expect(orphans).toHaveLength(0);
    setPartnerDbForTests(null);
  }, 300_000);

  it("lets only one of two racing applies for the same source commit", async () => {
    setPartnerDbForTests(new LocalPostgresPartnerSql(applyConnection, applyConnection));
    const first = await previewAccountTransfer(
      actor,
      { sourceUserId: RACE_SOURCE, destinationUserId: FIRST_DESTINATION, reason: "first racing transfer" },
      "contention-race-preview-one",
    );
    const second = await previewAccountTransfer(
      actor,
      { sourceUserId: RACE_SOURCE, destinationUserId: SECOND_DESTINATION, reason: "second racing transfer" },
      "contention-race-preview-two",
    );
    const firstBody = first.body as { transferId: string; transferRevision: number };
    const secondBody = second.body as { transferId: string; transferRevision: number };

    let secondApply: Promise<{ ok: boolean; error?: Error }> | undefined;
    // The first apply pauses at its own freeze statement, still holding the
    // source locks. The second apply starts there and is only released when the
    // first commits, so both are genuinely inside apply at the same instant.
    setPartnerDbForTests(new LocalPostgresPartnerSql(applyConnection, applyConnection, async (query) => {
      if (!query.includes("freeze_transfer_source") || secondApply) return;
      setPartnerDbForTests(new LocalPostgresPartnerSql(writerConnection, writerConnection));
      secondApply = applyAccountTransfer(
        actor,
        { transferId: secondBody.transferId, transferRevision: secondBody.transferRevision },
        "contention-race-apply-two",
      ).then(() => ({ ok: true }), (error: Error) => ({ ok: false, error }));
      await waitForBlockedBackend(observer);
    }));

    const firstResult = await applyAccountTransfer(
      actor,
      { transferId: firstBody.transferId, transferRevision: firstBody.transferRevision },
      "contention-race-apply-one",
    ).then(() => ({ ok: true as const, error: undefined }), (error: Error) => ({ ok: false as const, error }));
    const secondResult = await (secondApply ?? Promise.resolve({ ok: false, error: new Error("The second apply never started.") }));
    setPartnerDbForTests(null);

    expect(firstResult.ok).toBe(true);
    expect(secondResult.ok).toBe(false);
    expect((secondResult.error as { status?: number } | undefined)?.status).toBe(409);
    expect(["transfer_blocked", "stale_transfer"]).toContain((secondResult.error as { code?: string } | undefined)?.code);

    const applied = await observer.unsafe<Row[]>(
      "SELECT id FROM partner_account_transfers WHERE source_user_id = $1 AND state = 'applied'",
      [RACE_SOURCE],
    );
    expect(applied).toHaveLength(1);
    const profile = await observer.unsafe<Row[]>(
      "SELECT active, lifecycle_state, transfer_in_progress FROM partner_profiles WHERE id = $1",
      [RACE_SOURCE],
    );
    expect(profile[0]).toMatchObject({ active: 0, lifecycle_state: "deactivated", transfer_in_progress: true });
    const orphans = await observer.unsafe<Row[]>("SELECT id FROM partner_module_grants WHERE user_id = $1", [RACE_SOURCE]);
    expect(orphans).toHaveLength(0);
  }, 300_000);
});
