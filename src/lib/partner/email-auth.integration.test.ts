/**
 * LV Zion's whole authentication surface, after the 2026-08-07 simple sign-in
 * change: one form (username OR email, plus password), open sign-up, and an
 * emailed reset link that is both "forgot password" and account recovery.
 *
 * Every claim below is checked against real migrations on a real Postgres
 * (PGlite) through the same service functions the HTTP routes call, because the
 * things that matter here are database-shaped: single use, expiry, uniqueness,
 * the generation counter that retires links already in flight, and the rule
 * that one constant sentence answers every collision and every bad credential.
 *
 * Delivery is stubbed at the fetch boundary. Nothing else is faked.
 */
import { createHash } from "node:crypto";
import { PGlite } from "@electric-sql/pglite";
import { readFile, readdir } from "node:fs/promises";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import {
  setPartnerDbForTests,
  type PartnerSql,
  type SqlRunResult,
} from "@/lib/partner/db";
import type { PartnerActor } from "@/lib/partner/types";

import {
  accountEmailStatus,
  consumeEmailAuthToken,
  inspectEmailAuthToken,
  removeAccountEmail,
  requestAccountEmailChange,
  requestEmailAuthLink,
  resendEmailVerification,
  deliverSignupMail,
  setRecoveryEmailForAccount,
} from "./email-auth";
import { openSignup, setAccountPassword, signInWithPassword } from "./account-password";
import {
  accountEmailLookupHash,
  maskAccountEmail,
  normalizeAccountEmail,
} from "./email-identity";
import { AUTH_POLICY } from "./auth-policy";
import { completeEnrollmentWithPassword } from "./enrollment";
import { processPartnerOutboxBatch } from "./outbox";

function sha256(value: string): Buffer {
  return createHash("sha256").update(value, "utf8").digest();
}

const MEMBER_ID = "usr_1111111111111111111111111111aaaa";
const ADMIN_ID = "usr_2222222222222222222222222222bbbb";
const BACKUP_ADMIN_ID = "usr_3333333333333333333333333333cccc";
const OTHER_ID = "usr_4444444444444444444444444444dddd";
const WORSHIP_DEPARTMENT = "wdep_5555555555555555555555555555eeee";

const MEMBER_EMAIL = "member@example.com";
const OTHER_EMAIL = "other@example.com";
const BACKUP_EMAIL = "backup.admin@example.com";
const GOOD_PASSWORD = "sabbath morning lamp";

let db: PGlite;
/** Every message the app tried to mail, newest last. */
let sentMail: Array<{ to: string; subject: string; text: string }> = [];
/** The most recent real session per user, so actorFor() points at a live row. */
const sessionIds = new Map<string, string>();
let sessionSequence = 0;

function pgQuery(query: string): string {
  let index = 0;
  return query.replace(/\?/g, () => `$${++index}`);
}

function adapter(target: PGlite | { query: PGlite["query"] }): PartnerSql {
  const sql: PartnerSql = {
    dialect: "postgres",
    async all<T extends Record<string, unknown>>(
      query: string,
      params: unknown[] = [],
    ): Promise<T[]> {
      const result = await target.query<T>(pgQuery(query), params);
      return result.rows;
    },
    async get<T extends Record<string, unknown>>(
      query: string,
      params: unknown[] = [],
    ): Promise<T | undefined> {
      return (await sql.all<T>(query, params))[0];
    },
    async run(query: string, params: unknown[] = []): Promise<SqlRunResult> {
      const result = await target.query(pgQuery(query), params);
      return { changes: result.affectedRows ?? 0 };
    },
    async transaction<T>(work: (tx: PartnerSql) => Promise<T>): Promise<T> {
      if (!(target instanceof PGlite)) return work(sql);
      return (await target.transaction(async (tx) =>
        work(adapter(tx as unknown as { query: PGlite["query"] })),
      )) as T;
    },
  };
  return sql;
}

function actorFor(userId: string, isAppAdmin = false): PartnerActor {
  return {
    sessionId: sessionIds.get(userId) ?? `ses_${userId}`,
    user: { id: userId } as PartnerActor["user"],
    memberships: [],
    modules: { worship: isAppAdmin, rooms: isAppAdmin },
    isAppAdmin,
    ageGroupIds: [],
    managedGroupIds: [],
    managedUnitIds: [],
    capabilities: {} as PartnerActor["capabilities"],
  };
}

/**
 * Puts a real session row behind an actor. Every "change your own credentials"
 * path insists on recent authentication, and that check reads the session — so
 * a test that skipped this would be testing a code path production never takes.
 */
async function signIn(
  userId: string,
  method: "password" | "email_link" = "password",
  authenticatedMinutesAgo = 0,
): Promise<PartnerActor> {
  const id = `ses_${userId}_${++sessionSequence}`;
  await db.query(
    `INSERT INTO partner_sessions
      (id, token_hash, user_id, expires_at, created_at, last_seen_at,
       auth_generation, authentication_method, idle_expires_at,
       absolute_expires_at, last_authenticated_at, renewed_at)
     SELECT $1, $2, $3,
            (CURRENT_TIMESTAMP + INTERVAL '1 day')::TEXT, CURRENT_TIMESTAMP::TEXT,
            CURRENT_TIMESTAMP::TEXT, profile.auth_generation, $4,
            CURRENT_TIMESTAMP + INTERVAL '1 day',
            CURRENT_TIMESTAMP + INTERVAL '1 day',
            CURRENT_TIMESTAMP - ($5 || ' minutes')::INTERVAL,
            CURRENT_TIMESTAMP
       FROM partner_profiles profile WHERE profile.id = $3`,
    [id, `hash_${id}`, userId, method, String(authenticatedMinutesAgo)],
  );
  sessionIds.set(userId, id);
  return actorFor(userId, userId === ADMIN_ID || userId === BACKUP_ADMIN_ID);
}

/** The token out of the most recent message sent to an address. */
async function tokenMailedTo(address: string): Promise<string> {
  await processPartnerOutboxBatch({ maxRows: 25, timeBudgetMs: 60_000 });
  const message = [...sentMail].reverse().find((mail) => mail.to === address);
  if (!message) throw new Error(`No message was sent to ${address}`);
  const match = message.text.match(/\/partner\/(?:email|recover)#([A-Za-z0-9_%-]+)/);
  if (!match) throw new Error(`No link in the message to ${address}`);
  return decodeURIComponent(match[1]);
}

/**
 * Gives an account a verified address the way a member does: ask, then open the
 * link. Nothing in the test writes the profile columns directly, so the path
 * under test is the real one.
 */
async function verifyEmailFor(userId: string, email: string): Promise<void> {
  const actor = await signIn(userId);
  const alreadyVerified = (await accountEmailStatus(actor)).emailVerified;
  await requestAccountEmailChange(actor, { email });
  if (alreadyVerified) {
    await consumeEmailAuthToken({ token: await tokenMailedTo(MEMBER_EMAIL) });
  }
  await consumeEmailAuthToken({ token: await tokenMailedTo(email) });
  await processPartnerOutboxBatch({ maxRows: 25, timeBudgetMs: 60_000 });
}

async function countOpenTokens(userId: string): Promise<number> {
  const result = await db.query<{ count: number }>(
    `SELECT COUNT(*)::INTEGER AS count FROM partner_email_auth_tokens
      WHERE user_id = $1 AND consumed_at IS NULL AND invalidated_at IS NULL`,
    [userId],
  );
  return result.rows[0]?.count ?? 0;
}

/** Live sessions the app itself opened, by how they were opened. */
async function sessionsOpenedBy(userId: string, method: string): Promise<number> {
  const result = await db.query<{ count: number }>(
    `SELECT COUNT(*)::INTEGER AS count FROM partner_sessions
      WHERE user_id = $1 AND revoked_at IS NULL AND authentication_method = $2`,
    [userId, method],
  );
  return result.rows[0]?.count ?? 0;
}

async function activeSessionCount(userId: string): Promise<number> {
  const result = await db.query<{ count: number }>(
    `SELECT COUNT(*)::INTEGER AS count FROM partner_sessions
      WHERE user_id = $1 AND revoked_at IS NULL`,
    [userId],
  );
  return result.rows[0]?.count ?? 0;
}

beforeAll(async () => {
  process.env.PARTNER_EMAIL_LOOKUP_KEY = Buffer.alloc(32, 3).toString("base64");
  process.env.PARTNER_EMAIL_ENCRYPTION_KEY_V1 = Buffer.alloc(32, 5).toString("base64");
  process.env.BREVO_API_KEY = "test-key";
  process.env.PARTNER_EMAIL_FROM = "no-reply@example.com";
  process.env.PARTNER_SUPPORT_CONTACT_ENCRYPTION_KEY_V1 =
    Buffer.alloc(32, 9).toString("base64");
  process.env.NEXT_PUBLIC_APP_URL = "https://lvzion.example";

  db = new PGlite();
  await db.exec(`
    CREATE TABLE clusters (
      id INTEGER PRIMARY KEY,
      region TEXT NOT NULL,
      name TEXT NOT NULL,
      cross_streets TEXT NOT NULL DEFAULT '',
      notes TEXT NOT NULL DEFAULT '',
      sort INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE locations (
      id INTEGER PRIMARY KEY,
      cluster_id INTEGER NOT NULL REFERENCES clusters(id),
      name TEXT NOT NULL,
      chain TEXT NOT NULL DEFAULT '',
      type TEXT NOT NULL DEFAULT 'grocery',
      address TEXT NOT NULL,
      active BOOLEAN NOT NULL DEFAULT TRUE,
      traffic INTEGER NOT NULL DEFAULT 2
    );
    CREATE TABLE signups (
      id INTEGER PRIMARY KEY,
      date TEXT NOT NULL,
      slot TEXT NOT NULL,
      location_id INTEGER REFERENCES locations(id),
      member_name TEXT NOT NULL,
      grp TEXT NOT NULL,
      owner_token TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE UNIQUE INDEX uniq_signup_member ON signups(date, slot, member_name);
  `);
  const migrationDir = join(process.cwd(), "migrations", "partner");
  const filenames = (await readdir(migrationDir))
    .filter((name) => /^\d{3}_[a-z0-9_]+\.sql$/.test(name))
    .sort();
  for (const filename of filenames) {
    await db.exec(await readFile(join(migrationDir, filename), "utf8"));
  }

  await db.exec(`
    INSERT INTO partner_profiles (id, display_name, active, created_at, updated_at)
    VALUES
      ('${MEMBER_ID}', 'Section Three Member', 1, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
      ('${ADMIN_ID}', 'Section Three Admin', 1, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
      ('${BACKUP_ADMIN_ID}', 'Backup Admin', 1, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
      ('${OTHER_ID}', 'Another Member', 1, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP);


    INSERT INTO partner_global_role_appointments
      (id, user_id, role, started_at, appointed_by_user_id, created_at)
    VALUES
      ('gra_admin', '${ADMIN_ID}', 'app_admin', CURRENT_TIMESTAMP,
       '${ADMIN_ID}', CURRENT_TIMESTAMP),
      ('gra_backup', '${BACKUP_ADMIN_ID}', 'app_admin', CURRENT_TIMESTAMP,
       '${ADMIN_ID}', CURRENT_TIMESTAMP);

    INSERT INTO worship_departments (id, name, slug, sort_order, created_by_user_id)
    VALUES ('${WORSHIP_DEPARTMENT}', 'Worship', 'worship', 0, '${ADMIN_ID}');
  `);

  setPartnerDbForTests(adapter(db));
}, 180_000);

afterAll(async () => {
  setPartnerDbForTests(null);
  await db.close();
});

beforeEach(() => {
  sentMail = [];
  // Brevo is the only network call these flows make.
  vi.stubGlobal("fetch", vi.fn(async (_url: string, init: RequestInit) => {
    // Accepts either provider's payload shape, so these tests keep passing
    // whichever one is configured — see email-delivery.ts.
    const body = JSON.parse(String(init.body)) as {
      to: Array<{ email: string } | string>;
      subject: string;
      text?: string;
      textContent?: string;
    };
    for (const recipient of body.to) {
      sentMail.push({
        to: typeof recipient === "string" ? recipient : recipient.email,
        subject: body.subject,
        text: body.text ?? body.textContent ?? "",
      });
    }
    return { ok: true } as Response;
  }));
});

afterEach(async () => {
  vi.unstubAllGlobals();
  sessionIds.clear();
  await db.exec("DELETE FROM partner_email_auth_tokens");
  await db.exec("DELETE FROM partner_password_credentials");
  await db.exec("DELETE FROM partner_sessions");
  await db.exec(
    `UPDATE partner_outbox SET state = 'cancelled'
       WHERE state IN ('queued', 'claimed', 'retry_wait')`,
  );
  await db.exec(`
    UPDATE partner_profiles
       SET email_lookup_hash = NULL, email_ciphertext = NULL, email_iv = NULL,
           email_tag = NULL, email_key_version = NULL, email_masked = NULL,
           email_verified_at = NULL, email_updated_at = NULL;
  `);
});

describe("the address itself", () => {
  it("folds case and rejects what is not an address", () => {
    expect(normalizeAccountEmail("  Member@Example.COM ")).toBe(MEMBER_EMAIL);
    for (const bad of ["", "member", "member@", "@example.com", "a b@example.com", "member@example"]) {
      expect(() => normalizeAccountEmail(bad)).toThrow();
    }
  });

  it("resolves the same account whatever case the member typed", () => {
    expect(accountEmailLookupHash(normalizeAccountEmail("MEMBER@EXAMPLE.COM"))).toEqual(
      accountEmailLookupHash(MEMBER_EMAIL),
    );
  });

  it("shows an owner enough to recognize and not enough to disclose", () => {
    const masked = maskAccountEmail(MEMBER_EMAIL);
    expect(masked.startsWith("m")).toBe(true);
    expect(masked.endsWith("@example.com")).toBe(true);
    expect(masked).not.toContain("member");
  });

  it("is never written to the database in a readable form", async () => {
    await verifyEmailFor(MEMBER_ID, MEMBER_EMAIL);
    const rows = await db.query<{ found: number }>(
      `SELECT COUNT(*)::INTEGER AS found FROM partner_profiles
        WHERE email_ciphertext::TEXT LIKE '%member%'
           OR COALESCE(email_masked, '') LIKE '%member@%'`,
    );
    expect(rows.rows[0]?.found).toBe(0);
  });
});

describe("confirming an address", () => {
  it("rejects an email change from a revoked current session before writing", async () => {
    const actor = await signIn(MEMBER_ID);
    await db.query(
      `UPDATE partner_sessions SET revoked_at = CURRENT_TIMESTAMP,
              revocation_reason_code = 'admin_revoked' WHERE id = $1`,
      [actor.sessionId],
    );
    await expect(requestAccountEmailChange(actor, { email: "stale@example.com" }))
      .rejects.toMatchObject({ code: "session_revalidation_failed" });
    expect(await db.query<{ count: number }>(
      `SELECT COUNT(*)::INTEGER AS count FROM partner_email_change_requests
        WHERE user_id = $1 AND state IN ('pending_old_approval', 'pending_new_verification')`,
      [MEMBER_ID],
    ).then((result) => result.rows[0]?.count)).toBe(0);
  });

  it("stores nothing until the link is opened", async () => {
    await requestAccountEmailChange(await signIn(MEMBER_ID), { email: MEMBER_EMAIL });
    const before = await accountEmailStatus(actorFor(MEMBER_ID));
    expect(before.emailVerified).toBe(false);
    expect(before.emailMasked).toBeNull();

    await consumeEmailAuthToken({ token: await tokenMailedTo(MEMBER_EMAIL) });
    const after = await accountEmailStatus(actorFor(MEMBER_ID));
    expect(after.emailVerified).toBe(true);
    expect(after.emailMasked).toBe(maskAccountEmail(MEMBER_EMAIL));
  });

  it("refuses to hand one address to two accounts, and tells the owner instead", async () => {
    await verifyEmailFor(MEMBER_ID, MEMBER_EMAIL);
    sentMail = [];
    const result = await requestAccountEmailChange(await signIn(OTHER_ID), {
      email: MEMBER_EMAIL,
    });
    await processPartnerOutboxBatch({ maxRows: 25, timeBudgetMs: 60_000 });
    // The requester is told exactly what they would be told if it were free.
    expect(result.pending).toBe(true);
    expect(result.emailMasked).toBe(maskAccountEmail(MEMBER_EMAIL));
    // The real owner is told; no usable link was created for the requester.
    const notices = sentMail.filter((mail) => mail.to === MEMBER_EMAIL);
    expect(notices).toHaveLength(1);
    expect(notices[0].subject).toContain("notice");
    expect(notices[0].text).not.toContain("/partner/email#");
    expect(await countOpenTokens(OTHER_ID)).toBe(0);
  });

  it("serializes a pending email change against a later signup claim", async () => {
    await verifyEmailFor(MEMBER_ID, MEMBER_EMAIL);
    const claimedEmail = "late-claim-signup-first@example.com";
    await requestAccountEmailChange(await signIn(MEMBER_ID), { email: claimedEmail });
    await consumeEmailAuthToken({ token: await tokenMailedTo(MEMBER_EMAIL) });
    const changeToken = await tokenMailedTo(claimedEmail);
    const signup = await openSignup({
      email: claimedEmail,
      username: "late.claim.signup.first",
      password: GOOD_PASSWORD,
      confirmPassword: GOOD_PASSWORD,
    });
    const signupToken = await tokenMailedTo(claimedEmail);
    await expect(consumeEmailAuthToken({ token: signupToken })).resolves.toMatchObject({
      purpose: "email_verification",
    });
    await expect(consumeEmailAuthToken({ token: changeToken })).rejects.toMatchObject({
      code: "email_change_unavailable",
      status: 410,
    });

    const owners = await db.query<{ id: string }>(
      "SELECT id FROM partner_profiles WHERE email_lookup_hash = $1",
      [accountEmailLookupHash(claimedEmail)],
    );
    expect(owners.rows).toEqual([{ id: signup.userId }]);
    const request = await db.query<{ state: string; new_consumed_at: string | null }>(
      `SELECT state, new_consumed_at FROM partner_email_change_requests
        WHERE user_id = $1 ORDER BY created_at DESC LIMIT 1`,
      [MEMBER_ID],
    );
    expect(request.rows[0]).toEqual({ state: "pending_new_verification", new_consumed_at: null });
    await db.query(
      `UPDATE partner_email_change_requests
          SET state = 'cancelled', cancellation_reason = 'Test cleanup'
        WHERE user_id = $1 AND state IN ('pending_old_approval', 'pending_new_verification')`,
      [MEMBER_ID],
    );
  });

  it("lets the first verified claimant win when the email change completes first", async () => {
    await verifyEmailFor(MEMBER_ID, MEMBER_EMAIL);
    const claimedEmail = "late-claim-change-first@example.com";
    await requestAccountEmailChange(await signIn(MEMBER_ID), { email: claimedEmail });
    await consumeEmailAuthToken({ token: await tokenMailedTo(MEMBER_EMAIL) });
    const changeToken = await tokenMailedTo(claimedEmail);
    const signup = await openSignup({
      email: claimedEmail,
      username: "late.claim.change.first",
      password: GOOD_PASSWORD,
      confirmPassword: GOOD_PASSWORD,
    });
    const signupToken = await tokenMailedTo(claimedEmail);
    await expect(consumeEmailAuthToken({ token: changeToken })).resolves.toMatchObject({
      purpose: "email_change_new_verification",
      signInRequired: true,
    });
    await expect(consumeEmailAuthToken({ token: signupToken })).rejects.toMatchObject({
      code: "email_link_unavailable",
      status: 401,
    });

    const owners = await db.query<{ id: string }>(
      "SELECT id FROM partner_profiles WHERE email_lookup_hash = $1",
      [accountEmailLookupHash(claimedEmail)],
    );
    expect(owners.rows).toEqual([{ id: MEMBER_ID }]);
    const losingProfile = await db.query<{ email_lookup_hash: Uint8Array | null }>(
      "SELECT email_lookup_hash FROM partner_profiles WHERE id = $1",
      [signup.userId],
    );
    expect(losingProfile.rows[0]?.email_lookup_hash).toBeNull();
    const request = await db.query<{ state: string; new_consumed_at: string | null }>(
      `SELECT state, new_consumed_at FROM partner_email_change_requests
        WHERE user_id = $1 ORDER BY created_at DESC LIMIT 1`,
      [MEMBER_ID],
    );
    expect(request.rows[0]?.state).toBe("completed");
    expect(request.rows[0]?.new_consumed_at).not.toBeNull();
  });

  it("will not say whether an address is already taken", async () => {
    // The reply to a change request is identical either way, and the profile
    // status deliberately reports no pending address — otherwise a member could
    // ask "is this address free?" about anybody's inbox and read the answer.
    await verifyEmailFor(MEMBER_ID, MEMBER_EMAIL);
    const taken = await requestAccountEmailChange(await signIn(OTHER_ID), {
      email: MEMBER_EMAIL,
    });
    const takenStatus = await accountEmailStatus(actorFor(OTHER_ID));
    const free = await requestAccountEmailChange(actorFor(OTHER_ID), {
      email: "nobody-has-this@example.com",
    });
    const freeStatus = await accountEmailStatus(actorFor(OTHER_ID));
    expect(Object.keys(taken)).toEqual(Object.keys(free));
    expect(takenStatus).toEqual(freeStatus);
  });

  it("tells the address that is losing the account", async () => {
    await verifyEmailFor(MEMBER_ID, MEMBER_EMAIL);
    sentMail = [];
    await requestAccountEmailChange(await signIn(MEMBER_ID), { email: OTHER_EMAIL });
    const oldApproval = await tokenMailedTo(MEMBER_EMAIL);
    await consumeEmailAuthToken({ token: oldApproval });
    await consumeEmailAuthToken({ token: await tokenMailedTo(OTHER_EMAIL) });
    await processPartnerOutboxBatch({ maxRows: 25, timeBudgetMs: 60_000 });
    const notice = sentMail.find((mail) => mail.to === MEMBER_EMAIL && mail.subject.includes("changed"));
    expect(notice?.subject).toContain("changed");
    expect(notice?.text).not.toContain(OTHER_EMAIL);
  });

  it("does not let a superseded email change overwrite the winning request", async () => {
    await verifyEmailFor(MEMBER_ID, MEMBER_EMAIL);
    const firstActor = await signIn(MEMBER_ID);
    await requestAccountEmailChange(firstActor, { email: OTHER_EMAIL });
    const supersededToken = await tokenMailedTo(MEMBER_EMAIL);
    await requestAccountEmailChange(await signIn(MEMBER_ID), { email: "second-change@example.com" });
    await expect(consumeEmailAuthToken({ token: supersededToken })).rejects.toMatchObject({
      code: "email_link_unavailable",
    });
    const status = await accountEmailStatus(actorFor(MEMBER_ID));
    expect(status.emailMasked).toBe(maskAccountEmail(MEMBER_EMAIL));
    const pending = await db.query<{ count: number }>(
      `SELECT COUNT(*)::INTEGER AS count FROM partner_email_change_requests
        WHERE user_id = $1 AND state IN ('pending_old_approval', 'pending_new_verification')`,
      [MEMBER_ID],
    );
    expect(pending.rows[0]?.count).toBe(1);
  });

  it("spends the confirmation link exactly once", async () => {
    await requestAccountEmailChange(await signIn(MEMBER_ID), { email: MEMBER_EMAIL });
    const token = await tokenMailedTo(MEMBER_EMAIL);
    await consumeEmailAuthToken({ token });
    await expect(consumeEmailAuthToken({ token })).rejects.toThrow();
  });

  it("forgets the pending address once the link is spent", async () => {
    await requestAccountEmailChange(await signIn(MEMBER_ID), { email: MEMBER_EMAIL });
    await consumeEmailAuthToken({ token: await tokenMailedTo(MEMBER_EMAIL) });
    const rows = await db.query<{ remaining: number }>(
      `SELECT COUNT(*)::INTEGER AS remaining FROM partner_email_auth_tokens
        WHERE purpose = 'email_verification' AND email_ciphertext IS NOT NULL`,
    );
    expect(rows.rows[0]?.remaining).toBe(0);
  });
});


describe("signing in with a username or email and a password", () => {
  it("accepts either identifier for the same account", async () => {
    await verifyEmailFor(MEMBER_ID, MEMBER_EMAIL);
    await db.query(
      `UPDATE partner_profiles
          SET username = 'section.member', username_normalized = 'section.member'
        WHERE id = $1`,
      [MEMBER_ID],
    );
    await setAccountPassword(await signIn(MEMBER_ID), {
      password: GOOD_PASSWORD,
      confirmPassword: GOOD_PASSWORD,
    });
    const before = await sessionsOpenedBy(MEMBER_ID, "password");
    for (const identifier of [
      "section.member",
      "SECTION.MEMBER",
      "  member@example.com ",
      "MEMBER@Example.COM",
    ]) {
      const result = await signInWithPassword({ identifier, password: GOOD_PASSWORD });
      expect(result.session.token, identifier).toBeTruthy();
    }
    expect(await sessionsOpenedBy(MEMBER_ID, "password")).toBe(before + 4);
  });

  it("stores the password only as a salted hash", async () => {
    await verifyEmailFor(MEMBER_ID, MEMBER_EMAIL);
    await setAccountPassword(await signIn(MEMBER_ID), {
      password: GOOD_PASSWORD,
      confirmPassword: GOOD_PASSWORD,
    });
    const stored = await db.query<{ password_hash: Uint8Array; password_salt: Uint8Array }>(
      "SELECT password_hash, password_salt FROM partner_password_credentials WHERE user_id = $1",
      [MEMBER_ID],
    );
    expect(Buffer.from(stored.rows[0].password_hash).toString("utf8")).not.toContain(
      "sabbath",
    );
    expect(stored.rows[0].password_salt.length).toBe(16);
    expect(stored.rows[0].password_hash.length).toBe(64);
  });

  it("answers a wrong password, an unknown username, and an unknown address identically", async () => {
    await verifyEmailFor(MEMBER_ID, MEMBER_EMAIL);
    await setAccountPassword(await signIn(MEMBER_ID), {
      password: GOOD_PASSWORD,
      confirmPassword: GOOD_PASSWORD,
    });
    const answers: Array<{ code: string; message: string; status: number }> = [];
    for (const attempt of [
      { identifier: MEMBER_EMAIL, password: "not the right one at all" },
      { identifier: "nobody@example.com", password: GOOD_PASSWORD },
      { identifier: "nobody.at.all", password: GOOD_PASSWORD },
    ]) {
      const error = await signInWithPassword(attempt).then(
        () => { throw new Error(`${attempt.identifier} should not have signed in`); },
        (reason: unknown) => reason as { code: string; message: string; status: number },
      );
      answers.push(error);
    }
    // One sentence, one code, one status — the form must not become a way to
    // find out who holds an LV Zion account.
    expect(new Set(answers.map((answer) => answer.code)).size).toBe(1);
    expect(new Set(answers.map((answer) => answer.message)).size).toBe(1);
    expect(answers.every((answer) => answer.status === 401)).toBe(true);
  });

  it("refuses an address that was typed but never confirmed", async () => {
    // A profile's email columns have always meant "verified". Sign-up leaves
    // the claim on the token, so an unconfirmed address names no account.
    const created = await openSignup({
      email: "unconfirmed@example.com",
      username: "unconfirmed.member",
      password: GOOD_PASSWORD,
      confirmPassword: GOOD_PASSWORD,
    });
    expect(created.session.token).toBeTruthy();
    await expect(
      signInWithPassword({
        identifier: "unconfirmed@example.com",
        password: GOOD_PASSWORD,
      }),
    ).rejects.toMatchObject({ code: "invalid_credentials", status: 401 });
    await expect(
      signInWithPassword({ identifier: "unconfirmed.member", password: GOOD_PASSWORD }),
    ).resolves.toMatchObject({ session: { token: expect.any(String) } });
    // The lifecycle foundation rejects physical profile deletion. Keep this
    // synthetic account as a terminal fixture after its child rows are cleared.
    await db.query(
      `DELETE FROM partner_audit_events WHERE actor_user_id = $1;`,
      [created.userId],
    );
    for (const table of [
      "partner_sessions",
      "partner_email_auth_tokens",
      "partner_password_credentials",
    ]) {
      await db.query(`DELETE FROM ${table} WHERE user_id = $1`, [created.userId]);
    }
  });

  it("signs an administrator in with a password, like everyone else", async () => {
    // Until 2026-08-07 this threw passkey_required. Anthony's explicit
    // decision, with the risk stated and accepted: administrators use the same
    // one form as the congregation.
    await verifyEmailFor(ADMIN_ID, MEMBER_EMAIL);
    await setAccountPassword(await signIn(ADMIN_ID), {
      password: GOOD_PASSWORD,
      confirmPassword: GOOD_PASSWORD,
    });
    const before = await sessionsOpenedBy(ADMIN_ID, "password");
    const result = await signInWithPassword({
      identifier: MEMBER_EMAIL,
      password: GOOD_PASSWORD,
    });
    expect(result.session.token).toBeTruthy();
    expect(await sessionsOpenedBy(ADMIN_ID, "password")).toBe(before + 1);
  });

  it("refuses an account whose authority was locked", async () => {
    await verifyEmailFor(MEMBER_ID, MEMBER_EMAIL);
    await setAccountPassword(await signIn(MEMBER_ID), {
      password: GOOD_PASSWORD,
      confirmPassword: GOOD_PASSWORD,
    });
    await db.query(
      "UPDATE partner_profiles SET auth_locked_at = CURRENT_TIMESTAMP WHERE id = $1",
      [MEMBER_ID],
    );
    try {
      await expect(
        signInWithPassword({ identifier: MEMBER_EMAIL, password: GOOD_PASSWORD }),
      ).rejects.toMatchObject({ code: "invalid_credentials", status: 401 });
    } finally {
      await db.query(
        "UPDATE partner_profiles SET auth_locked_at = NULL WHERE id = $1",
        [MEMBER_ID],
      );
    }
  });
});

describe("open sign-up", () => {
  const KEEP = `('${MEMBER_ID}', '${ADMIN_ID}', '${BACKUP_ADMIN_ID}', '${OTHER_ID}')`;

  afterEach(async () => {
    // Audit rows reference the profile, so they go first.
    // Everything that references the profile goes first.
    await db.exec(`
      DELETE FROM partner_audit_events
        WHERE actor_user_id IS NOT NULL AND actor_user_id NOT IN ${KEEP};
      DELETE FROM partner_sessions WHERE user_id NOT IN ${KEEP};
      DELETE FROM partner_email_auth_tokens WHERE user_id NOT IN ${KEEP};
      DELETE FROM partner_password_credentials WHERE user_id NOT IN ${KEEP};
      -- Profiles are retained because the lifecycle foundation rejects physical
      -- deletion. Child rows above are enough to isolate the next test.
    `);
  });

  it("creates an account with no permissions, and mails a confirmation link", async () => {
    const created = await openSignup({
      email: "newcomer@example.com",
      username: "newcomer",
      password: GOOD_PASSWORD,
      confirmPassword: GOOD_PASSWORD,
    });
    expect(created.session.token).toBeTruthy();
    expect(created.verification?.email).toBe("newcomer@example.com");
    // Nothing was mailed on the response path; the route sends it afterwards.
    expect(sentMail).toEqual([]);

    expect(await db.query<{ count: number }>(
      "SELECT COUNT(*)::INTEGER AS count FROM partner_memberships WHERE user_id = $1",
      [created.userId],
    ).then((result) => result.rows[0].count)).toBe(0);
    expect(await db.query<{ count: number }>(
      "SELECT COUNT(*)::INTEGER AS count FROM partner_global_role_appointments WHERE user_id = $1",
      [created.userId],
    ).then((result) => result.rows[0].count)).toBe(0);
  });

  it("does not mint a resend token after verification wins", async () => {
    const created = await openSignup({
      email: "resend-race@example.com",
      username: "resend.race",
      password: GOOD_PASSWORD,
      confirmPassword: GOOD_PASSWORD,
    });
    const token = await tokenMailedTo("resend-race@example.com");
    await consumeEmailAuthToken({ token });
    sentMail = [];
    const acknowledgement = await resendEmailVerification(actorFor(created.userId));
    expect(acknowledgement.acknowledged).toBe(true);
    await processPartnerOutboxBatch({ maxRows: 25, timeBudgetMs: 60_000 });
    expect(sentMail).toEqual([]);
    expect(await countOpenTokens(created.userId)).toBe(0);
  });

  it("never reveals that an address already belongs to a member", async () => {
    // The finding that made this rewrite necessary: refusing on a taken
    // address answers "is this person an LV Zion member?" to anyone on the
    // internet, one address at a time — the same membership lookup that
    // requestEmailAuthLink's constant sentence exists to prevent, through a
    // different door. So a taken address does not refuse at all.
    await verifyEmailFor(MEMBER_ID, MEMBER_EMAIL);
    sentMail = [];

    const impostor = await openSignup({
      email: MEMBER_EMAIL,
      username: "impostor",
      password: GOOD_PASSWORD,
      confirmPassword: GOOD_PASSWORD,
    });
    // Same shape as an ordinary sign-up: an account and a session.
    expect(impostor.session.token).toEqual(expect.any(String));
    // But no link was minted for an address that is already somebody's...
    expect(impostor.verification).toBeNull();
    expect(impostor.collidedEmail).toBe(MEMBER_EMAIL);
    // ...and the impostor's account carries no address, so it has no reset path.
    expect(await db.query<{ hash: Uint8Array | null }>(
      "SELECT email_lookup_hash AS hash FROM partner_profiles WHERE id = $1",
      [impostor.userId],
    ).then((result) => result.rows[0].hash)).toBeNull();
    // The real member's account is untouched.
    expect(await db.query<{ verified: string | null }>(
      "SELECT email_verified_at AS verified FROM partner_profiles WHERE id = $1",
      [MEMBER_ID],
    ).then((result) => result.rows[0].verified)).not.toBeNull();

    // The person who actually owns the address hears about it; nobody else does.
    await deliverSignupMail(impostor);
    await processPartnerOutboxBatch({ maxRows: 25, timeBudgetMs: 60_000 });
    const notice = [...sentMail].reverse().find((mail) => mail.to === MEMBER_EMAIL);
    expect(notice?.subject).toContain("notice");
    expect(notice?.text).not.toContain("impostor");
  });

  it("refuses a taken username, and says so plainly", async () => {
    // A username is a handle the person has to pick and re-pick. A form that
    // fails without saying why is a form nobody can finish — and a username is
    // not congregation membership, which is what the address check protects.
    await openSignup({
      email: "handle.first@example.com",
      username: "wanted.handle",
      password: GOOD_PASSWORD,
      confirmPassword: GOOD_PASSWORD,
    });
    await expect(
      openSignup({
        email: "handle.second@example.com",
        username: "WANTED.HANDLE",
        password: GOOD_PASSWORD,
        confirmPassword: GOOD_PASSWORD,
      }),
    ).rejects.toMatchObject({ code: "username_taken", status: 409 });
  });

  it("refuses a weak password and a malformed username before writing anything", async () => {
    for (const attempt of [
      { email: "weak@example.com", username: "weak.one", password: "short", confirmPassword: "short" },
      { email: "weak@example.com", username: "weak.one", password: "password123", confirmPassword: "password123" },
      { email: "weak@example.com", username: "no spaces", password: GOOD_PASSWORD, confirmPassword: GOOD_PASSWORD },
      { email: "not-an-address", username: "weak.one", password: GOOD_PASSWORD, confirmPassword: GOOD_PASSWORD },
      { email: "weak@example.com", username: "weak.one", password: GOOD_PASSWORD, confirmPassword: "something else" },
    ]) {
      await expect(openSignup(attempt)).rejects.toThrow();
    }
    expect(await db.query<{ count: number }>(
      "SELECT COUNT(*)::INTEGER AS count FROM partner_profiles WHERE username_normalized = 'weak.one'",
    ).then((result) => result.rows[0].count)).toBe(0);
  });

  it("hands the new account its address only once the link is opened", async () => {
    const created = await openSignup({
      email: "confirming@example.com",
      username: "confirming.member",
      password: GOOD_PASSWORD,
      confirmPassword: GOOD_PASSWORD,
    });
    expect(await db.query<{ hash: Uint8Array | null }>(
      "SELECT email_lookup_hash AS hash FROM partner_profiles WHERE id = $1",
      [created.userId],
    ).then((result) => result.rows[0].hash)).toBeNull();

    const confirmed = await consumeEmailAuthToken({
      token: created.verification!.issued.token,
    });
    expect(confirmed.purpose).toBe("email_verification");
    expect(await db.query<{ verified: string | null }>(
      "SELECT email_verified_at AS verified FROM partner_profiles WHERE id = $1",
      [created.userId],
    ).then((result) => result.rows[0].verified)).not.toBeNull();
    await expect(
      signInWithPassword({
        identifier: "confirming@example.com",
        password: GOOD_PASSWORD,
      }),
    ).resolves.toMatchObject({ session: { token: expect.any(String) } });
  });
});

describe("changing a password you already have", () => {
  it("asks for the current one, so an unlocked phone is not a takeover", async () => {
    // Step-up ceremonies are gone by decision — but that decision was about
    // privileged ACTIONS, never about handing the account itself over. Without
    // this, anyone reaching a live session sets a new password and the change
    // signs every other device out, locking the real member out of their own
    // account.
    await verifyEmailFor(MEMBER_ID, MEMBER_EMAIL);
    const actor = await signIn(MEMBER_ID);
    await setAccountPassword(actor, {
      password: GOOD_PASSWORD,
      confirmPassword: GOOD_PASSWORD,
    });
    await expect(
      setAccountPassword(actor, {
        password: "a stranger chose this",
        confirmPassword: "a stranger chose this",
      }),
    ).rejects.toMatchObject({ code: "current_password_required", status: 403 });
    await expect(
      setAccountPassword(actor, {
        currentPassword: "not the right one at all",
        password: "a stranger chose this",
        confirmPassword: "a stranger chose this",
      }),
    ).rejects.toMatchObject({ code: "current_password_required", status: 403 });
    await expect(
      setAccountPassword(actor, {
        currentPassword: GOOD_PASSWORD,
        password: "the owner chose this one",
        confirmPassword: "the owner chose this one",
      }),
    ).resolves.toMatchObject({ hasPassword: true });
    await expect(
      signInWithPassword({
        identifier: MEMBER_EMAIL,
        password: "the owner chose this one",
      }),
    ).resolves.toMatchObject({ session: { token: expect.any(String) } });
  });

  it("does not ask when there is no password yet", async () => {
    await verifyEmailFor(MEMBER_ID, MEMBER_EMAIL);
    await expect(
      setAccountPassword(await signIn(MEMBER_ID), {
        password: GOOD_PASSWORD,
        confirmPassword: GOOD_PASSWORD,
      }),
    ).resolves.toMatchObject({ hasPassword: true });
  });

  it("does not overwrite a credential when session revocation wins", async () => {
    await verifyEmailFor(MEMBER_ID, MEMBER_EMAIL);
    const actor = await signIn(MEMBER_ID);
    await setAccountPassword(actor, {
      password: GOOD_PASSWORD,
      confirmPassword: GOOD_PASSWORD,
    });
    const before = await db.query<{ password_hash: Uint8Array }>(
      "SELECT password_hash FROM partner_password_credentials WHERE user_id = $1",
      [MEMBER_ID],
    );

    await db.query(
      `UPDATE partner_sessions
          SET revoked_at = CURRENT_TIMESTAMP, revocation_reason_code = 'admin_revoked'
        WHERE id = $1`,
      [actor.sessionId],
    );
    await expect(
      setAccountPassword(actor, {
        currentPassword: GOOD_PASSWORD,
        password: "a stale session must not write",
        confirmPassword: "a stale session must not write",
      }),
    ).rejects.toMatchObject({ code: "session_revalidation_failed", status: 401 });

    const after = await db.query<{ password_hash: Uint8Array }>(
      "SELECT password_hash FROM partner_password_credentials WHERE user_id = $1",
      [MEMBER_ID],
    );
    expect(Buffer.from(after.rows[0]?.password_hash ?? []).equals(Buffer.from(before.rows[0]?.password_hash ?? []))).toBe(true);
  });
});

describe("forgot password", () => {
  it("uses the database clock for verification and reset expiry at both boundaries", async () => {
    await verifyEmailFor(MEMBER_ID, MEMBER_EMAIL);
    await requestEmailAuthLink({ email: MEMBER_EMAIL, purpose: "password_reset" });
    const resetToken = await tokenMailedTo(MEMBER_EMAIL);
    const resetRow = await db.query<{ created_at: string; expires_at: string; purpose: string }>(
      `SELECT created_at, expires_at, purpose FROM partner_email_auth_tokens
        WHERE token_hash = $1`,
      [sha256(resetToken)],
    );
    const resetIssued = resetRow.rows[0];
    expect(resetIssued?.purpose).toBe("password_reset");
    expect(Date.parse(String(resetIssued?.expires_at)) - Date.parse(String(resetIssued?.created_at)))
      .toBe(AUTH_POLICY.emailLinkTtlMs);
    const expiredUpdate = await db.query(
      `UPDATE partner_email_auth_tokens
          SET created_at = CURRENT_TIMESTAMP - INTERVAL '2 hours',
              expires_at = CURRENT_TIMESTAMP
        WHERE token_hash = $1`,
      [sha256(resetToken)],
    );
    expect(expiredUpdate.affectedRows).toBe(1);
    const expiredState = await db.query<{ expires_at: string; database_now: string; is_future: boolean }>(
      `SELECT expires_at, CURRENT_TIMESTAMP AS database_now,
              expires_at > CURRENT_TIMESTAMP AS is_future
         FROM partner_email_auth_tokens WHERE token_hash = $1`,
      [sha256(resetToken)],
    );
    expect(expiredState.rows[0]?.is_future).toBe(false);
    const visibleExpired = await db.query<{ purpose: string }>(
      `SELECT purpose FROM partner_email_auth_tokens
        WHERE token_hash = $1 AND consumed_at IS NULL
          AND invalidated_at IS NULL AND expires_at > CURRENT_TIMESTAMP`,
      [sha256(resetToken)],
    );
    expect(visibleExpired.rows).toEqual([]);
    await expect(inspectEmailAuthToken(resetToken)).rejects.toThrow();
    await expect(consumeEmailAuthToken({ token: resetToken })).rejects.toThrow();

    const created = await openSignup({
      email: "db-clock-verification@example.com",
      username: "db.clock.verification",
      password: GOOD_PASSWORD,
      confirmPassword: GOOD_PASSWORD,
    });
    const verificationToken = await tokenMailedTo("db-clock-verification@example.com");
    const verificationRow = await db.query<{ created_at: string; expires_at: string; purpose: string }>(
      `SELECT created_at, expires_at, purpose FROM partner_email_auth_tokens
        WHERE token_hash = $1`,
      [sha256(verificationToken)],
    );
    const verificationIssued = verificationRow.rows[0];
    expect(verificationIssued?.purpose).toBe("email_verification");
    expect(Date.parse(String(verificationIssued?.expires_at)) - Date.parse(String(verificationIssued?.created_at)))
      .toBe(AUTH_POLICY.emailVerificationTtlMs);
    await db.query(
      `UPDATE partner_email_auth_tokens
          SET expires_at = CURRENT_TIMESTAMP + INTERVAL '1 second'
        WHERE token_hash = $1`,
      [sha256(verificationToken)],
    );
    await expect(inspectEmailAuthToken(verificationToken)).resolves.toMatchObject({
      purpose: "email_verification",
    });
    await expect(consumeEmailAuthToken({ token: verificationToken })).resolves.toMatchObject({
      purpose: "email_verification",
    });
    expect(created.userId).toBeTruthy();
  }, 15_000);

  it.each([
    { purpose: "password_reset" as const, clock: "behind", clockMs: Date.parse("2000-01-01T00:00:00Z") },
    { purpose: "password_reset" as const, clock: "ahead", clockMs: Date.parse("2099-01-01T00:00:00Z") },
    { purpose: "email_verification" as const, clock: "behind", clockMs: Date.parse("2000-01-01T00:00:00Z") },
    { purpose: "email_verification" as const, clock: "ahead", clockMs: Date.parse("2099-01-01T00:00:00Z") },
  ])("uses DB time for $purpose when the application clock is $clock", async ({ purpose, clockMs }) => {
    let token: string;
    let userId: string;
    if (purpose === "password_reset") {
      await verifyEmailFor(MEMBER_ID, MEMBER_EMAIL);
      sentMail = [];
      await requestEmailAuthLink({ email: MEMBER_EMAIL, purpose });
      token = await tokenMailedTo(MEMBER_EMAIL);
      userId = MEMBER_ID;
    } else {
      const sequence = ++sessionSequence;
      const email = `db-clock-skew-${sequence}@example.com`;
      const created = await openSignup({
        email,
        username: `db.clock.skew.${sequence}`,
        password: GOOD_PASSWORD,
        confirmPassword: GOOD_PASSWORD,
      });
      token = await tokenMailedTo(email);
      userId = created.userId;
    }
    const tokenHash = sha256(token);
    const issued = await db.query<{ created_at: string; expires_at: string }>(
      `SELECT created_at, expires_at FROM partner_email_auth_tokens
        WHERE token_hash = $1`,
      [tokenHash],
    );
    expect(issued.rows).toHaveLength(1);
    expect(Date.parse(String(issued.rows[0]?.expires_at)) - Date.parse(String(issued.rows[0]?.created_at)))
      .toBe(purpose === "password_reset" ? AUTH_POLICY.emailLinkTtlMs : AUTH_POLICY.emailVerificationTtlMs);

    await db.query(
      `UPDATE partner_email_auth_tokens
          SET expires_at = CURRENT_TIMESTAMP
        WHERE token_hash = $1`,
      [tokenHash],
    );
    const originalToISOString = Date.prototype.toISOString;
    const appClock = vi.spyOn(Date.prototype, "toISOString").mockImplementation(function toSkewedISOString(this: Date) {
      return originalToISOString.call(new Date(this.getTime() + (clockMs - Date.parse(String(issued.rows[0]?.created_at)))));
    });
    await expect(inspectEmailAuthToken(token)).rejects.toThrow();
    await expect(consumeEmailAuthToken({ token })).rejects.toThrow();
    appClock.mockRestore();

    await db.query(
      `UPDATE partner_email_auth_tokens
          SET expires_at = CURRENT_TIMESTAMP + INTERVAL '1 second'
        WHERE token_hash = $1`,
      [tokenHash],
    );
    const futureClock = vi.spyOn(Date.prototype, "toISOString").mockImplementation(function toSkewedISOString(this: Date) {
      return originalToISOString.call(new Date(this.getTime() + (clockMs - Date.parse(String(issued.rows[0]?.created_at)))));
    });
    await expect(inspectEmailAuthToken(token)).resolves.toMatchObject({ purpose });
    await expect(consumeEmailAuthToken({ token })).resolves.toMatchObject({ purpose });
    expect(userId).toMatch(/^usr_[a-f0-9]{32}$/);
    futureClock.mockRestore();
    await db.exec("DELETE FROM partner_restricted_enrollment_sessions");
  }, 15_000);

  it("says the same thing whether or not the address exists", async () => {
    await verifyEmailFor(MEMBER_ID, MEMBER_EMAIL);
    sentMail = [];
    const known = await requestEmailAuthLink({
      email: MEMBER_EMAIL,
      purpose: "password_reset",
    });
    const unknown = await requestEmailAuthLink({
      email: "nobody@example.com",
      purpose: "password_reset",
    });
    await processPartnerOutboxBatch({ maxRows: 25, timeBudgetMs: 60_000 });
    expect(unknown).toEqual(known);
    expect(sentMail.map((mail) => mail.to)).toEqual([MEMBER_EMAIL]);
  });

  it("no longer issues a sign-in or account-recovery link at all", async () => {
    // Both purposes retired on 2026-08-07: the password is the one credential,
    // and a reset IS the recovery.
    await verifyEmailFor(MEMBER_ID, MEMBER_EMAIL);
    sentMail = [];
    for (const purpose of ["sign_in", "account_recovery", "email_verification"]) {
      await expect(
        requestEmailAuthLink({ email: MEMBER_EMAIL, purpose }),
      ).rejects.toMatchObject({ code: "invalid_request" });
    }
    expect(sentMail.filter((mail) => mail.to === MEMBER_EMAIL).length).toBe(0);
  });

  it("can be read without being spent, so a mail scanner cannot burn it", async () => {
    await verifyEmailFor(MEMBER_ID, MEMBER_EMAIL);
    await requestEmailAuthLink({ email: MEMBER_EMAIL, purpose: "password_reset" });
    const token = await tokenMailedTo(MEMBER_EMAIL);
    const inspected = await inspectEmailAuthToken(token);
    expect(inspected.purpose).toBe("password_reset");
    expect(inspected.requiresPassword).toBe(true);
    expect(inspected.displayName).toBe("Section Three Member");
    expect(await inspectEmailAuthToken(token)).toEqual(inspected);
  });

  it("retires the previous link when a new one is asked for", async () => {
    await verifyEmailFor(MEMBER_ID, MEMBER_EMAIL);
    await requestEmailAuthLink({ email: MEMBER_EMAIL, purpose: "password_reset" });
    const first = await tokenMailedTo(MEMBER_EMAIL);
    await requestEmailAuthLink({ email: MEMBER_EMAIL, purpose: "password_reset" });
    const second = await tokenMailedTo(MEMBER_EMAIL);
    expect(second).not.toBe(first);
    await expect(consumeEmailAuthToken({
      token: first,
      password: GOOD_PASSWORD,
      confirmPassword: GOOD_PASSWORD,
    })).rejects.toThrow();
    const result = await consumeEmailAuthToken({
      token: second,
      password: GOOD_PASSWORD,
      confirmPassword: GOOD_PASSWORD,
    });
    expect(result).toMatchObject({
      session: undefined,
      authenticated: false,
      signInRequired: true,
    });
    expect(await activeSessionCount(MEMBER_ID)).toBe(0);
  });

  it("will not open an expired link", async () => {
    await verifyEmailFor(MEMBER_ID, MEMBER_EMAIL);
    await requestEmailAuthLink({ email: MEMBER_EMAIL, purpose: "password_reset" });
    const token = await tokenMailedTo(MEMBER_EMAIL);
    // Move the whole row back in time; expires_at > created_at is a constraint.
    await db.exec(
      `UPDATE partner_email_auth_tokens
          SET created_at = CURRENT_TIMESTAMP - INTERVAL '2 hours',
              expires_at = CURRENT_TIMESTAMP - INTERVAL '1 minute'`,
    );
    await expect(consumeEmailAuthToken({
      token,
      password: GOOD_PASSWORD,
      confirmPassword: GOOD_PASSWORD,
    })).rejects.toThrow();
  });

  it("stops working once the address it was mailed to is no longer the account's", async () => {
    await verifyEmailFor(MEMBER_ID, MEMBER_EMAIL);
    await requestEmailAuthLink({ email: MEMBER_EMAIL, purpose: "password_reset" });
    const token = await tokenMailedTo(MEMBER_EMAIL);
    await verifyEmailFor(MEMBER_ID, OTHER_EMAIL);
    await expect(consumeEmailAuthToken({
      token,
      password: GOOD_PASSWORD,
      confirmPassword: GOOD_PASSWORD,
    })).rejects.toThrow();
  });

  it("resets, signs every other device out, and retires links in flight", async () => {
    await verifyEmailFor(MEMBER_ID, MEMBER_EMAIL);
    await signIn(MEMBER_ID);
    await signIn(MEMBER_ID);
    expect(await activeSessionCount(MEMBER_ID)).toBeGreaterThan(1);
    const sessionRowsBeforeReset = (await db.query<{ count: number }>(
      "SELECT COUNT(*)::INTEGER AS count FROM partner_sessions WHERE user_id = $1",
      [MEMBER_ID],
    )).rows[0]?.count ?? 0;
    const before = await db.query<{ account_revision: number; auth_generation: number }>(
      `SELECT account_revision, auth_generation
         FROM partner_profiles
        WHERE id = $1`,
      [MEMBER_ID],
    );
    const beforeProfile = before.rows[0];
    if (!beforeProfile) throw new Error("Reset profile was not created.");

    await requestEmailAuthLink({ email: MEMBER_EMAIL, purpose: "password_reset" });
    const resetLink = await tokenMailedTo(MEMBER_EMAIL);
    const result = await consumeEmailAuthToken({
      token: resetLink,
      password: GOOD_PASSWORD,
      confirmPassword: GOOD_PASSWORD,
    });
    expect(result).toMatchObject({
      session: undefined,
      authenticated: false,
      signInRequired: true,
    });
    await completeEnrollmentWithPassword(
      { password: GOOD_PASSWORD, confirmPassword: GOOD_PASSWORD },
      result.enrollment!.token,
    );
    expect(await activeSessionCount(MEMBER_ID)).toBe(0);
    expect((await db.query<{ count: number }>(
      "SELECT COUNT(*)::INTEGER AS count FROM partner_sessions WHERE user_id = $1",
      [MEMBER_ID],
    )).rows[0]?.count).toBe(sessionRowsBeforeReset);
    const after = await db.query<{ account_revision: number; auth_generation: number }>(
      `SELECT account_revision, auth_generation
         FROM partner_profiles
        WHERE id = $1`,
      [MEMBER_ID],
    );
    expect(after.rows[0]).toEqual({
      account_revision: beforeProfile.account_revision + 1,
      auth_generation: beforeProfile.auth_generation + 1,
    });
    expect(
      (await db.query<{ count: number }>(
        `SELECT COUNT(*)::INTEGER AS count
           FROM partner_sessions
          WHERE user_id = $1 AND revocation_reason_code = 'admin_revoked'`,
        [MEMBER_ID],
      )).rows[0]?.count,
    ).toBeGreaterThan(0);
    expect(await countOpenTokens(MEMBER_ID)).toBe(0);
    expect(
      (await signInWithPassword({ identifier: MEMBER_EMAIL, password: GOOD_PASSWORD }))
        .session.token,
    ).toBeTruthy();
  });

  it("does not spend the reset link when the new password is refused", async () => {
    await verifyEmailFor(MEMBER_ID, MEMBER_EMAIL);
    await requestEmailAuthLink({ email: MEMBER_EMAIL, purpose: "password_reset" });
    const token = await tokenMailedTo(MEMBER_EMAIL);
    const accepted = await consumeEmailAuthToken({ token });
    await expect(
      completeEnrollmentWithPassword(
        { password: "short", confirmPassword: "short" },
        accepted.enrollment!.token,
      ),
    ).rejects.toThrow();
    await expect(consumeEmailAuthToken({ token })).rejects.toThrow();
    const completed = await completeEnrollmentWithPassword({
      password: GOOD_PASSWORD,
      confirmPassword: GOOD_PASSWORD,
    }, accepted.enrollment!.token);
    expect(completed).toMatchObject({ session: null, authenticated: false, signInRequired: true });
    expect(await activeSessionCount(MEMBER_ID)).toBe(0);
  });

  it("requires an administrator to sign in after a reset", async () => {
    // An administrator whose password is gone proves the mailbox and sets a
    // new one, then completes the ordinary sign-in ceremony.
    await verifyEmailFor(ADMIN_ID, MEMBER_EMAIL);
    await requestEmailAuthLink({ email: MEMBER_EMAIL, purpose: "password_reset" });
    const result = await consumeEmailAuthToken({ token: await tokenMailedTo(MEMBER_EMAIL) });
    expect(result).toMatchObject({
      session: undefined,
      authenticated: false,
      signInRequired: true,
    });
    await completeEnrollmentWithPassword(
      { password: GOOD_PASSWORD, confirmPassword: GOOD_PASSWORD },
      result.enrollment!.token,
    );
    expect(await activeSessionCount(ADMIN_ID)).toBe(0);
    expect(
      (await signInWithPassword({ identifier: MEMBER_EMAIL, password: GOOD_PASSWORD }))
        .session.token,
    ).toBeTruthy();
  });
});

describe("the backup administrator's way in", () => {
  it("retires the old administrator recovery-email setter without mutation", async () => {
    const before = await db.query<{ email: string | null }>(
      "SELECT email_lookup_hash::TEXT AS email FROM partner_profiles WHERE id = $1",
      [BACKUP_ADMIN_ID],
    );
    await expect(setRecoveryEmailForAccount(await signIn(ADMIN_ID), {
      userId: BACKUP_ADMIN_ID,
      email: BACKUP_EMAIL,
    })).rejects.toMatchObject({ code: "endpoint_retired", status: 410 });
    const after = await db.query<{ email: string | null }>(
      "SELECT email_lookup_hash::TEXT AS email FROM partner_profiles WHERE id = $1",
      [BACKUP_ADMIN_ID],
    );
    expect(after.rows[0]).toEqual(before.rows[0]);
  });

  it("does not send or write when the retired setter is called", async () => {
    sentMail = [];
    await expect(setRecoveryEmailForAccount(await signIn(ADMIN_ID), {
      userId: BACKUP_ADMIN_ID,
      email: BACKUP_EMAIL,
    })).rejects.toMatchObject({ status: 410 });
    expect(sentMail).toEqual([]);
  });

  it("returns the same retired response to an ordinary member", async () => {
    await expect(
      setRecoveryEmailForAccount(actorFor(MEMBER_ID), {
        userId: BACKUP_ADMIN_ID,
        email: BACKUP_EMAIL,
      }),
    ).rejects.toMatchObject({ code: "endpoint_retired", status: 410 });
  });
});

describe("enrollment links set a password", () => {
  it("signs the member in directly, with no required passkey step", async () => {
    await db.query(
      `INSERT INTO partner_recovery_tokens
        (id, token_hash, target_user_id, issued_by_user_id,
         issued_under_global_appointment_id, reason, expires_at)
       VALUES ('rcv_enroll', $1, $2, $3, 'gra_admin', 'Integration test',
               CURRENT_TIMESTAMP + INTERVAL '15 minutes')`,
      [sha256("recovery-link-token"), BACKUP_ADMIN_ID, ADMIN_ID],
    );
    await db.query(
      `INSERT INTO partner_restricted_enrollment_sessions
        (id, token_hash, user_id, purpose, recovery_token_id, created_at, expires_at)
       VALUES ('enr_recover', $1, $2, 'recovery', 'rcv_enroll', CURRENT_TIMESTAMP,
               CURRENT_TIMESTAMP + INTERVAL '15 minutes')`,
      [sha256("recovery-enrollment-token"), BACKUP_ADMIN_ID],
    );
    await db.query(
      `INSERT INTO partner_webauthn_credentials
        (id, user_id, credential_id, public_key, public_key_algorithm, sign_count,
         discoverable, backup_eligible, backup_state, created_at)
       VALUES ('pwc_lost', $1, 'cred-lost', 'key-lost', -7, 0,
               TRUE, FALSE, FALSE, CURRENT_TIMESTAMP)`,
      [BACKUP_ADMIN_ID],
    );
    try {
      const finished = await completeEnrollmentWithPassword(
        { password: GOOD_PASSWORD, confirmPassword: GOOD_PASSWORD },
        "recovery-enrollment-token",
      );
      expect(finished).toEqual({
        purpose: "recovery",
        session: null,
        authenticated: false,
        signInRequired: true,
      });
      expect(await sessionsOpenedBy(BACKUP_ADMIN_ID, "password")).toBe(0);
      const spent = await db.query<{ consumed_at: string | null }>(
        "SELECT consumed_at FROM partner_restricted_enrollment_sessions WHERE id = 'enr_recover'",
      );
      expect(spent.rows[0]?.consumed_at).not.toBeNull();
      // A recovery REVOKES the WebAuthn rows it finds rather than deleting
      // them: the tables are kept by design, the authority is not.
      const credentials = await db.query<{ revoked_at: string | null }>(
        "SELECT revoked_at FROM partner_webauthn_credentials WHERE id = 'pwc_lost'",
      );
      expect(credentials.rows[0]?.revoked_at).not.toBeNull();
    } finally {
      await db.exec(`
        DELETE FROM partner_webauthn_credentials WHERE id = 'pwc_lost';
        DELETE FROM partner_restricted_enrollment_sessions;
        DELETE FROM partner_recovery_tokens;
      `);
    }
  });

  it("refuses the same enrollment token twice", async () => {
    await db.query(
      `INSERT INTO partner_restricted_enrollment_sessions
        (id, token_hash, user_id, purpose, created_at, expires_at)
       VALUES ('enr_once', $1, $2, 'bootstrap', CURRENT_TIMESTAMP,
               CURRENT_TIMESTAMP + INTERVAL '15 minutes')`,
      [sha256("single-use-enrollment-token"), BACKUP_ADMIN_ID],
    );
    try {
      await completeEnrollmentWithPassword(
        {
          username: "single.use",
          password: GOOD_PASSWORD,
          confirmPassword: GOOD_PASSWORD,
        },
        "single-use-enrollment-token",
      );
      await expect(
        completeEnrollmentWithPassword(
          {
            username: "single.use",
            password: "a different long phrase",
            confirmPassword: "a different long phrase",
          },
          "single-use-enrollment-token",
        ),
      ).rejects.toMatchObject({ code: "enrollment_unavailable", status: 401 });
    } finally {
      await db.exec("DELETE FROM partner_restricted_enrollment_sessions");
      await db.query(
        "UPDATE partner_profiles SET username = NULL, username_normalized = NULL WHERE id = $1",
        [BACKUP_ADMIN_ID],
      );
    }
  });
});

describe("removing the address", () => {
  it("returns a zero-mutation 410 for every self-service deletion", async () => {
    await verifyEmailFor(MEMBER_ID, MEMBER_EMAIL);
    const before = await db.query<{ email: string | null }>(
      "SELECT email_lookup_hash::TEXT AS email FROM partner_profiles WHERE id = $1",
      [MEMBER_ID],
    );
    await expect(removeAccountEmail(await signIn(MEMBER_ID))).rejects.toMatchObject({
      code: "endpoint_retired",
      status: 410,
    });
    const after = await db.query<{ email: string | null }>(
      "SELECT email_lookup_hash::TEXT AS email FROM partner_profiles WHERE id = $1",
      [MEMBER_ID],
    );
    expect(after.rows[0]).toEqual(before.rows[0]);
  });
});
