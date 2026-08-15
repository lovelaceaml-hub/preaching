import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  DATABASE_DEADLINE_CODE,
  DATABASE_QUERY_DEADLINE_MS,
  DATABASE_TRANSACTION_DEADLINE_MS,
  isDatabaseUnavailable,
} from "@/lib/db/connection";
import { getPartnerDb, setPartnerDbForTests } from "./db";

/**
 * A stand-in for the pooled Postgres client. Every statement except the schema
 * probe is left pending until the test settles it, which is how a stalled
 * connection behaves: the promise simply never comes back on its own. Ending
 * the client mirrors the driver — outstanding work rejects with
 * `CONNECTION_DESTROYED`, anything later with `CONNECTION_ENDED`.
 */
const fakes = vi.hoisted(() => {
  type Pending = {
    query: string;
    resolve: (rows: Record<string, unknown>[]) => void;
    reject: (error: unknown) => void;
  };
  type Fake = {
    pending: Pending[];
    ends: unknown[];
    ended: boolean;
    unsafe: (query: string, params?: unknown[]) => Promise<unknown>;
    begin: (work: (tx: Fake) => Promise<unknown>) => Promise<unknown>;
    end: (options?: unknown) => Promise<void>;
  };

  const created: Fake[] = [];
  let probeApplied = true;

  // The driver hands back an array carrying a `count`; `run()` reads it.
  const result = (rows: Record<string, unknown>[]) =>
    Object.assign([...rows], { count: rows.length });

  const shutdown = (code: string) =>
    Object.assign(new Error(`write ${code} pooler.example:6543`), { code });

  function create(): Fake {
    const fake: Fake = {
      pending: [],
      ends: [],
      ended: false,
      unsafe(query: string) {
        if (fake.ended) return Promise.reject(shutdown("CONNECTION_ENDED"));
        if (query.includes("partner_schema_migrations")) {
          return Promise.resolve(result([{ applied: probeApplied }]));
        }
        return new Promise((resolve, reject) => {
          fake.pending.push({ query, resolve: (rows) => resolve(result(rows)), reject });
        });
      },
      begin(work) {
        return work(fake);
      },
      end(options) {
        fake.ends.push(options);
        fake.ended = true;
        for (const item of fake.pending.splice(0, fake.pending.length)) {
          item.reject(shutdown("CONNECTION_DESTROYED"));
        }
        return Promise.resolve();
      },
    };
    created.push(fake);
    return fake;
  }

  return {
    created,
    create,
    reset() {
      created.length = 0;
      probeApplied = true;
    },
    setProbeApplied(value: boolean) {
      probeApplied = value;
    },
    queries(fake: Fake) {
      return fake.pending.map((item) => item.query);
    },
    settle(fake: Fake, rows: Record<string, unknown>[] = []) {
      const queued = fake.pending.splice(0, fake.pending.length);
      for (const item of queued) item.resolve(rows);
      return queued.length;
    },
  };
});

vi.mock("@/lib/db/connection", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/db/connection")>();
  return { ...actual, createServerlessPostgresClient: () => fakes.create() };
});

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

/** Keeps a rejection handled from the start; a late handler reads as unhandled. */
function outcomeOf<T>(promise: Promise<T>) {
  const seen = vi.fn();
  const settled = promise.then(
    (value: T) => {
      seen(value);
      return value as unknown;
    },
    (error: unknown) => {
      seen(error);
      return error;
    },
  );
  return { seen, settled };
}

beforeEach(() => {
  fakes.reset();
  setPartnerDbForTests(null);
  vi.stubEnv("DATABASE_URL", "postgresql://user:secret@pooler.example:6543/postgres");
});

afterEach(() => {
  setPartnerDbForTests(null);
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

describe("pooled Postgres client guards", () => {
  it("runs one operation at a time on the shared connection", async () => {
    const db = getPartnerDb();
    const first = db.all("SELECT 1");
    const second = db.all("SELECT 2");
    const fake = fakes.created[0];

    await tick();
    expect(fakes.queries(fake)).toEqual(["SELECT 1"]);

    fakes.settle(fake);
    await tick();
    expect(fakes.queries(fake)).toEqual(["SELECT 2"]);

    fakes.settle(fake);
    await expect(first).resolves.toHaveLength(0);
    await expect(second).resolves.toHaveLength(0);
  });

  it("holds the lock for the whole transaction", async () => {
    const db = getPartnerDb();
    const work = db.transaction(async (tx) => {
      await tx.all("SELECT inside");
    });
    const queued = db.all("SELECT after");
    const fake = fakes.created[0];

    await tick();
    expect(fakes.queries(fake)).toEqual(["SELECT inside"]);

    fakes.settle(fake);
    await work;
    await tick();
    expect(fakes.queries(fake)).toEqual(["SELECT after"]);

    fakes.settle(fake);
    await expect(queued).resolves.toHaveLength(0);
  });

  it("does not give a statement inside a transaction a deadline of its own", async () => {
    vi.useFakeTimers();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const db = getPartnerDb();
    const work = db.transaction(async (tx) => {
      const rows = await tx.all("SELECT inside");
      await tx.run("UPDATE inside SET x = 1");
      return rows.length;
    });
    const { seen } = outcomeOf(work);

    await vi.advanceTimersByTimeAsync(1);
    const fake = fakes.created[0];
    expect(fakes.queries(fake)).toEqual(["SELECT inside"]);

    // Well past the single-query deadline, still well inside the transaction's:
    // the inner statement answers to the transaction's clock alone.
    await vi.advanceTimersByTimeAsync(DATABASE_QUERY_DEADLINE_MS + 5_000);
    expect(seen).not.toHaveBeenCalled();
    expect(warn).not.toHaveBeenCalled();
    expect(fake.ends).toEqual([]);

    fakes.settle(fake, [{ x: 1 }]);
    await vi.advanceTimersByTimeAsync(1);
    expect(fakes.queries(fake)).toEqual(["UPDATE inside SET x = 1"]);

    fakes.settle(fake);
    await expect(work).resolves.toBe(1);
  });

  it("still holds the transaction itself to its own deadline", async () => {
    vi.useFakeTimers();
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const db = getPartnerDb();
    const { settled } = outcomeOf(
      db.transaction(async (tx) => {
        await tx.all("SELECT wedged");
      }),
    );

    await vi.advanceTimersByTimeAsync(DATABASE_TRANSACTION_DEADLINE_MS + 1);

    expect(await settled).toMatchObject({ code: DATABASE_DEADLINE_CODE });
    expect(fakes.created[0].ends).toEqual([{ timeout: 0 }]);
  });

  it("lets one transaction raise its own deadline past the default", async () => {
    vi.useFakeTimers();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const db = getPartnerDb();
    const { seen, settled } = outcomeOf(
      db.transaction(
        async (tx) => {
          await tx.all("SELECT long snapshot");
          return "committed";
        },
        { deadlineMs: DATABASE_TRANSACTION_DEADLINE_MS + 20_000 },
      ),
    );

    // Well past the default: without the override this would already have
    // tripped and taken the shared client down with it.
    await vi.advanceTimersByTimeAsync(DATABASE_TRANSACTION_DEADLINE_MS + 5_000);
    expect(seen).not.toHaveBeenCalled();
    expect(warn).not.toHaveBeenCalled();
    expect(fakes.created[0].ends).toEqual([]);

    fakes.settle(fakes.created[0]);
    await vi.advanceTimersByTimeAsync(1);
    expect(await settled).toBe("committed");
  });

  it("still trips a transaction at the deadline it was given", async () => {
    vi.useFakeTimers();
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const db = getPartnerDb();
    const { settled } = outcomeOf(
      db.transaction(
        async (tx) => {
          await tx.all("SELECT wedged snapshot");
        },
        { deadlineMs: DATABASE_TRANSACTION_DEADLINE_MS + 20_000 },
      ),
    );

    // Not at the default deadline the override replaced …
    await vi.advanceTimersByTimeAsync(DATABASE_TRANSACTION_DEADLINE_MS + 1);
    expect(fakes.created[0].ends).toEqual([]);

    // … but at the one it was actually given, with the same teardown.
    await vi.advanceTimersByTimeAsync(20_000);
    expect(await settled).toMatchObject({ code: DATABASE_DEADLINE_CODE });
    expect(fakes.created[0].ends).toEqual([{ timeout: 0 }]);
  });

  it("fails a stalled query at the deadline, tears the client down, and drops the singleton", async () => {
    vi.useFakeTimers();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const db = getPartnerDb();
    const { settled } = outcomeOf(db.all("SELECT stalled"));

    await vi.advanceTimersByTimeAsync(1);
    const fake = fakes.created[0];
    expect(fakes.queries(fake)).toEqual(["SELECT stalled"]);

    await vi.advanceTimersByTimeAsync(DATABASE_QUERY_DEADLINE_MS);
    const error = await settled;

    expect(error).toMatchObject({ code: DATABASE_DEADLINE_CODE });
    expect(isDatabaseUnavailable(error)).toBe(true);
    expect(fake.ends).toEqual([{ timeout: 0 }]);
    expect(warn).toHaveBeenCalledWith(
      "database_deadline_exceeded",
      expect.objectContaining({ statement: "SELECT stalled", phase: "in_flight" }),
    );
    expect(warn).toHaveBeenCalledWith(
      "database_client_recreated",
      expect.objectContaining({ reason: "deadline_exceeded" }),
    );

    expect(getPartnerDb()).not.toBe(db);
    expect(fakes.created).toHaveLength(2);

    // Work that still holds the old handle fails fast rather than hanging.
    const late = await outcomeOf(db.all("SELECT late")).settled;
    expect(late).toMatchObject({ code: "CONNECTION_ENDED" });
    expect(isDatabaseUnavailable(late)).toBe(true);
  });

  it("fails work already queued when the client is torn down, instead of leaving it hanging", async () => {
    vi.useFakeTimers();
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const db = getPartnerDb();
    const wedged = outcomeOf(
      db.transaction(async (tx) => {
        await tx.all("SELECT wedged");
      }),
    );

    // Queued late enough to still have deadline budget of its own when the
    // wedged transaction finally trips and takes the client with it.
    await vi.advanceTimersByTimeAsync(DATABASE_TRANSACTION_DEADLINE_MS - 1_000);
    const queued = outcomeOf(db.all("SELECT queued"));
    await vi.advanceTimersByTimeAsync(2_000);

    expect(await wedged.settled).toMatchObject({ code: DATABASE_DEADLINE_CODE });
    const queuedError = await queued.settled;
    expect(queuedError).toMatchObject({ code: "CONNECTION_ENDED" });
    expect(isDatabaseUnavailable(queuedError)).toBe(true);
  });

  it("charges time spent waiting in the queue against the deadline", async () => {
    vi.useFakeTimers();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const db = getPartnerDb();
    const blocker = outcomeOf(
      db.transaction(async (tx) => {
        await tx.all("SELECT blocker");
        return "committed";
      }),
    );
    const queued = outcomeOf(db.all("SELECT queued"));

    // The blocker holds the lock for six seconds, so the query behind it has
    // four of its ten left — not a fresh ten — once it reaches the front.
    await vi.advanceTimersByTimeAsync(6_000);
    const fake = fakes.created[0];
    fakes.settle(fake);
    await vi.advanceTimersByTimeAsync(1);
    expect(await blocker.settled).toBe("committed");
    expect(fakes.queries(fake)).toEqual(["SELECT queued"]);

    await vi.advanceTimersByTimeAsync(3_000);
    expect(queued.seen).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(1_001);
    expect(await queued.settled).toMatchObject({ code: DATABASE_DEADLINE_CODE });
    expect(warn).toHaveBeenCalledWith(
      "database_deadline_exceeded",
      expect.objectContaining({ statement: "SELECT queued", phase: "in_flight" }),
    );
  });

  it("refuses an operation that waited out its whole deadline without tearing down a healthy client", async () => {
    vi.useFakeTimers();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const db = getPartnerDb();
    const blocker = outcomeOf(
      db.transaction(async (tx) => {
        await tx.all("SELECT blocker");
        return "committed";
      }),
    );
    const queued = outcomeOf(db.all("SELECT queued"));

    await vi.advanceTimersByTimeAsync(DATABASE_QUERY_DEADLINE_MS + 1_000);
    const fake = fakes.created[0];
    fakes.settle(fake);
    await vi.advanceTimersByTimeAsync(1);

    expect(await blocker.settled).toBe("committed");
    expect(await queued.settled).toMatchObject({ code: DATABASE_DEADLINE_CODE });
    expect(warn).toHaveBeenCalledWith(
      "database_deadline_exceeded",
      expect.objectContaining({ statement: "SELECT queued", phase: "queued" }),
    );
    // Nothing was sent on its behalf, so the connection is still good.
    expect(warn).not.toHaveBeenCalledWith("database_client_recreated", expect.anything());
    expect(fake.ends).toEqual([]);
    expect(getPartnerDb()).toBe(db);
  });

  it("retries the schema check after it fails instead of memoizing the failure", async () => {
    fakes.setProbeApplied(false);
    const db = getPartnerDb();
    await expect(db.all("SELECT 1")).rejects.toThrow(/schema version/i);

    fakes.setProbeApplied(true);
    const retry = db.all("SELECT 1");
    const fake = fakes.created[0];

    await tick();
    expect(fakes.queries(fake)).toEqual(["SELECT 1"]);

    fakes.settle(fake, [{ ok: 1 }]);
    await expect(retry).resolves.toHaveLength(1);
    // A failed probe is not a stuck connection: the same client is kept.
    expect(fakes.created).toHaveLength(1);
    expect(fake.ends).toEqual([]);
  });
});
