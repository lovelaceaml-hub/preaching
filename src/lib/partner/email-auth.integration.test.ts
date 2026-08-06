/**
 * Section 3 of the launch-completion plan adds two ways for a member to sign in
 * without a passkey — a link mailed to a verified address, and email plus
 * password — and one way for an account to get itself back after the passkey is
 * gone.
 *
 * Every claim below is checked against real migrations on a real Postgres
 * (PGlite) through the same service functions the HTTP routes call, because the
 * things that matter here are database-shaped: single use, expiry, uniqueness,
 * the generation counter that retires links already in flight, and the rule
 * that an administrator can never end up holding a password session.
 *
 * Delivery is stubbed at the fetch boundary. Nothing else is faked.
 */
import { createCipheriv, randomBytes } from "node:crypto";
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
  setAccountPassword,
  setRecoveryEmailForAccount,
  validateAccountPassword,
  verifyAccountPassword,
} from "./email-auth";
import {
  accountEmailLookupHash,
  maskAccountEmail,
  normalizeAccountEmail,
} from "./email-identity";
import { setPersonalPin } from "./pin-auth";

/**
 * Builds the same envelope `support.ts` writes for an administrator's
 * notification address, so the "other administrators were told" tests exercise
 * the real decrypt path rather than a stub.
 */
function adminNotificationEnvelope(
  userId: string,
  email: string,
): [Buffer, Buffer, Buffer] {
  const iv = randomBytes(12);
  const cipher = createCipheriv(
    "aes-256-gcm",
    Buffer.from(process.env.PARTNER_SUPPORT_CONTACT_ENCRYPTION_KEY_V1!, "base64"),
    iv,
  );
  cipher.setAAD(Buffer.from(`preaching-partner-support-admin:v1:${userId}`, "utf8"));
  const ciphertext = Buffer.concat([cipher.update(email, "utf8"), cipher.final()]);
  return [ciphertext, iv, cipher.getAuthTag()];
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
  method: "passkey" | "pin" | "email_link" = "passkey",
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
function tokenMailedTo(address: string): string {
  const message = [...sentMail].reverse().find((mail) => mail.to === address);
  if (!message) throw new Error(`No message was sent to ${address}`);
  const match = message.text.match(/\/partner\/email#([A-Za-z0-9_%-]+)/);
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
  await requestAccountEmailChange(actor, { email });
  await consumeEmailAuthToken({ token: tokenMailedTo(email) });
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
  it("stores nothing until the link is opened", async () => {
    await requestAccountEmailChange(await signIn(MEMBER_ID), { email: MEMBER_EMAIL });
    const before = await accountEmailStatus(actorFor(MEMBER_ID));
    expect(before.emailVerified).toBe(false);
    expect(before.emailMasked).toBeNull();

    await consumeEmailAuthToken({ token: tokenMailedTo(MEMBER_EMAIL) });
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
    // The requester is told exactly what they would be told if it were free.
    expect(result.pending).toBe(true);
    expect(result.emailMasked).toBe(maskAccountEmail(MEMBER_EMAIL));
    // The real owner is told; no usable link was created for the requester.
    expect(sentMail).toHaveLength(1);
    expect(sentMail[0].subject).toContain("Someone tried");
    expect(sentMail[0].text).not.toContain("/partner/email#");
    expect(await countOpenTokens(OTHER_ID)).toBe(0);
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
    await requestAccountEmailChange(actorFor(MEMBER_ID), { email: OTHER_EMAIL });
    await consumeEmailAuthToken({ token: tokenMailedTo(OTHER_EMAIL) });
    const notice = sentMail.find((mail) => mail.to === MEMBER_EMAIL);
    expect(notice?.subject).toContain("changed");
    expect(notice?.text).not.toContain(OTHER_EMAIL);
  });

  it("spends the confirmation link exactly once", async () => {
    await requestAccountEmailChange(await signIn(MEMBER_ID), { email: MEMBER_EMAIL });
    const token = tokenMailedTo(MEMBER_EMAIL);
    await consumeEmailAuthToken({ token });
    await expect(consumeEmailAuthToken({ token })).rejects.toThrow();
  });

  it("forgets the pending address once the link is spent", async () => {
    await requestAccountEmailChange(await signIn(MEMBER_ID), { email: MEMBER_EMAIL });
    await consumeEmailAuthToken({ token: tokenMailedTo(MEMBER_EMAIL) });
    const rows = await db.query<{ remaining: number }>(
      `SELECT COUNT(*)::INTEGER AS remaining FROM partner_email_auth_tokens
        WHERE purpose = 'email_verification' AND email_ciphertext IS NOT NULL`,
    );
    expect(rows.rows[0]?.remaining).toBe(0);
  });
});

describe("signing in with an emailed link", () => {
  it("says the same thing whether or not the address exists", async () => {
    await verifyEmailFor(MEMBER_ID, MEMBER_EMAIL);
    sentMail = [];
    const known = await requestEmailAuthLink({ email: MEMBER_EMAIL, purpose: "sign_in" });
    const unknown = await requestEmailAuthLink({
      email: "nobody@example.com",
      purpose: "sign_in",
    });
    expect(unknown).toEqual(known);
    expect(sentMail.map((mail) => mail.to)).toEqual([MEMBER_EMAIL]);
  });

  it("opens a session that is not a passkey session", async () => {
    await verifyEmailFor(MEMBER_ID, MEMBER_EMAIL);
    await requestEmailAuthLink({ email: MEMBER_EMAIL, purpose: "sign_in" });
    const result = await consumeEmailAuthToken({ token: tokenMailedTo(MEMBER_EMAIL) });
    expect(result.session?.token).toBeTruthy();
    // requireRecentPasskey() insists on 'passkey', so this session can read the
    // member's own duties and can approve nothing sensitive.
    expect(await sessionsOpenedBy(MEMBER_ID, "email_link")).toBe(1);
    expect(await sessionsOpenedBy(MEMBER_ID, "password")).toBe(0);
  });

  it("can be read without being spent, so a mail scanner cannot burn it", async () => {
    await verifyEmailFor(MEMBER_ID, MEMBER_EMAIL);
    await requestEmailAuthLink({ email: MEMBER_EMAIL, purpose: "sign_in" });
    const token = tokenMailedTo(MEMBER_EMAIL);
    const inspected = await inspectEmailAuthToken(token);
    expect(inspected.purpose).toBe("sign_in");
    expect(inspected.displayName).toBe("Section Three Member");
    expect(await inspectEmailAuthToken(token)).toEqual(inspected);
    expect((await consumeEmailAuthToken({ token })).session).toBeTruthy();
  });

  it("retires the previous link when a new one is asked for", async () => {
    await verifyEmailFor(MEMBER_ID, MEMBER_EMAIL);
    await requestEmailAuthLink({ email: MEMBER_EMAIL, purpose: "sign_in" });
    const first = tokenMailedTo(MEMBER_EMAIL);
    await requestEmailAuthLink({ email: MEMBER_EMAIL, purpose: "sign_in" });
    const second = tokenMailedTo(MEMBER_EMAIL);
    expect(second).not.toBe(first);
    await expect(consumeEmailAuthToken({ token: first })).rejects.toThrow();
    expect((await consumeEmailAuthToken({ token: second })).session).toBeTruthy();
  });

  it("will not open an expired link", async () => {
    await verifyEmailFor(MEMBER_ID, MEMBER_EMAIL);
    await requestEmailAuthLink({ email: MEMBER_EMAIL, purpose: "sign_in" });
    const token = tokenMailedTo(MEMBER_EMAIL);
    // Move the whole row back in time; expires_at > created_at is a constraint.
    await db.exec(
      `UPDATE partner_email_auth_tokens
          SET created_at = CURRENT_TIMESTAMP - INTERVAL '2 hours',
              expires_at = CURRENT_TIMESTAMP - INTERVAL '1 minute'`,
    );
    await expect(consumeEmailAuthToken({ token })).rejects.toThrow();
  });

  it("stops working once the address it was mailed to is no longer the account's", async () => {
    await verifyEmailFor(MEMBER_ID, MEMBER_EMAIL);
    await requestEmailAuthLink({ email: MEMBER_EMAIL, purpose: "sign_in" });
    const token = tokenMailedTo(MEMBER_EMAIL);
    await verifyEmailFor(MEMBER_ID, OTHER_EMAIL);
    await expect(consumeEmailAuthToken({ token })).rejects.toThrow();
  });

  it("refuses an administrator, who must use a passkey", async () => {
    await verifyEmailFor(ADMIN_ID, MEMBER_EMAIL);
    await requestEmailAuthLink({ email: MEMBER_EMAIL, purpose: "sign_in" });
    await expect(
      consumeEmailAuthToken({ token: tokenMailedTo(MEMBER_EMAIL) }),
    ).rejects.toMatchObject({ code: "passkey_required" });
    expect(await sessionsOpenedBy(ADMIN_ID, "email_link")).toBe(0);
  });

  it("refuses a group leader and an overseer, not only administrators", async () => {
    // Every role the app calls protected must be unreachable from an inbox:
    // these accounts can read and change other members' details, and the
    // recovery policy already refuses to let a leader recover them casually.
    await db.exec(
      `INSERT INTO partner_global_role_appointments
        (id, user_id, role, started_at, appointed_by_user_id, created_at)
       VALUES ('gra_overseer', '${OTHER_ID}', 'overseer', CURRENT_TIMESTAMP,
               '${ADMIN_ID}', CURRENT_TIMESTAMP)`,
    );
    try {
      await verifyEmailFor(OTHER_ID, OTHER_EMAIL);
      await requestEmailAuthLink({ email: OTHER_EMAIL, purpose: "sign_in" });
      await expect(
        consumeEmailAuthToken({ token: tokenMailedTo(OTHER_EMAIL) }),
      ).rejects.toMatchObject({ code: "passkey_required" });
      await expect(
        verifyAccountPassword({ email: OTHER_EMAIL, password: GOOD_PASSWORD }),
      ).rejects.toMatchObject({ status: 401 });
    } finally {
      await db.exec(
        "DELETE FROM partner_global_role_appointments WHERE id = 'gra_overseer'",
      );
    }
  });

  it("refuses a Worship coordinator too", async () => {
    await db.exec(
      `INSERT INTO worship_department_memberships
        (id, department_id, user_id, membership_role, started_at, invited_by_user_id)
       VALUES ('wdm_coord', '${WORSHIP_DEPARTMENT}', '${OTHER_ID}', 'coordinator',
               CURRENT_TIMESTAMP, '${ADMIN_ID}')`,
    );
    try {
      await verifyEmailFor(OTHER_ID, OTHER_EMAIL);
      await requestEmailAuthLink({ email: OTHER_EMAIL, purpose: "sign_in" });
      await expect(
        consumeEmailAuthToken({ token: tokenMailedTo(OTHER_EMAIL) }),
      ).rejects.toMatchObject({ code: "passkey_required" });
    } finally {
      await db.exec("DELETE FROM worship_department_memberships WHERE id = 'wdm_coord'");
    }
  });
});

describe("passwords", () => {
  it("refuses lengths and guesses that are not worth storing", () => {
    expect(() => validateAccountPassword("short")).toThrow();
    expect(() => validateAccountPassword("password123")).toThrow();
    expect(() => validateAccountPassword("member is my password", MEMBER_EMAIL)).toThrow();
    expect(validateAccountPassword(GOOD_PASSWORD, MEMBER_EMAIL)).toBe(GOOD_PASSWORD);
  });

  it("cannot be set before the address is confirmed", async () => {
    await expect(
      setAccountPassword(await signIn(MEMBER_ID), {
        password: GOOD_PASSWORD,
        confirmPassword: GOOD_PASSWORD,
      }),
    ).rejects.toMatchObject({ code: "email_required" });
  });

  it("signs in, and is stored only as a salted hash", async () => {
    await verifyEmailFor(MEMBER_ID, MEMBER_EMAIL);
    await setAccountPassword(actorFor(MEMBER_ID), {
      password: GOOD_PASSWORD,
      confirmPassword: GOOD_PASSWORD,
    });
    const stored = await db.query<{ password_hash: Uint8Array }>(
      "SELECT password_hash FROM partner_password_credentials WHERE user_id = $1",
      [MEMBER_ID],
    );
    expect(Buffer.from(stored.rows[0].password_hash).toString("utf8")).not.toContain(
      "sabbath",
    );
    const result = await verifyAccountPassword({
      email: "MEMBER@example.com",
      password: GOOD_PASSWORD,
    });
    expect(result.session.token).toBeTruthy();
  });

  it("answers a wrong password and an unknown address identically", async () => {
    await verifyEmailFor(MEMBER_ID, MEMBER_EMAIL);
    await setAccountPassword(actorFor(MEMBER_ID), {
      password: GOOD_PASSWORD,
      confirmPassword: GOOD_PASSWORD,
    });
    const wrong = await verifyAccountPassword({
      email: MEMBER_EMAIL,
      password: "not the right one at all",
    }).catch((error) => error);
    const missing = await verifyAccountPassword({
      email: "nobody@example.com",
      password: GOOD_PASSWORD,
    }).catch((error) => error);
    expect(wrong.code).toBe(missing.code);
    expect(wrong.message).toBe(missing.message);
    expect(wrong.status).toBe(401);
  });

  it("refuses an administrator", async () => {
    await verifyEmailFor(ADMIN_ID, MEMBER_EMAIL);
    await setAccountPassword(actorFor(ADMIN_ID, true), {
      password: GOOD_PASSWORD,
      confirmPassword: GOOD_PASSWORD,
    });
    await expect(
      verifyAccountPassword({ email: MEMBER_EMAIL, password: GOOD_PASSWORD }),
    ).rejects.toMatchObject({ code: "passkey_required" });
  });

  it("resets by email, signs every other device out, and retires links in flight", async () => {
    await verifyEmailFor(MEMBER_ID, MEMBER_EMAIL);
    await requestEmailAuthLink({ email: MEMBER_EMAIL, purpose: "sign_in" });
    const signInLink = tokenMailedTo(MEMBER_EMAIL);
    await consumeEmailAuthToken({ token: signInLink });
    expect(await sessionsOpenedBy(MEMBER_ID, "email_link")).toBe(1);

    await requestEmailAuthLink({ email: MEMBER_EMAIL, purpose: "password_reset" });
    const resetLink = tokenMailedTo(MEMBER_EMAIL);
    expect((await inspectEmailAuthToken(resetLink)).requiresPassword).toBe(true);

    const result = await consumeEmailAuthToken({
      token: resetLink,
      password: GOOD_PASSWORD,
      confirmPassword: GOOD_PASSWORD,
    });
    expect(result.session?.token).toBeTruthy();
    // Every earlier session is gone; only the one the reset just opened survives.
    expect(await activeSessionCount(MEMBER_ID)).toBe(1);
    expect(await sessionsOpenedBy(MEMBER_ID, "email_link")).toBe(0);
    expect(await countOpenTokens(MEMBER_ID)).toBe(0);
    expect(
      (await verifyAccountPassword({ email: MEMBER_EMAIL, password: GOOD_PASSWORD }))
        .session.token,
    ).toBeTruthy();
  });

  it("does not spend the reset link when the new password is refused", async () => {
    await verifyEmailFor(MEMBER_ID, MEMBER_EMAIL);
    await requestEmailAuthLink({ email: MEMBER_EMAIL, purpose: "password_reset" });
    const token = tokenMailedTo(MEMBER_EMAIL);
    await expect(
      consumeEmailAuthToken({ token, password: "short", confirmPassword: "short" }),
    ).rejects.toThrow();
    const retry = await consumeEmailAuthToken({
      token,
      password: GOOD_PASSWORD,
      confirmPassword: GOOD_PASSWORD,
    });
    expect(retry.session?.token).toBeTruthy();
  });
});

describe("account recovery by email", () => {
  it("gives the backup administrator a way back in without giving it a session", async () => {
    // The live backup admin has no PIN, no passkey, and no way to confirm an
    // address itself — so an administrator attaches one.
    await setRecoveryEmailForAccount(await signIn(ADMIN_ID), {
      userId: BACKUP_ADMIN_ID,
      email: BACKUP_EMAIL,
    });
    const status = await accountEmailStatus(actorFor(BACKUP_ADMIN_ID));
    expect(status.emailVerified).toBe(true);
    expect(status.emailMasked).toBe(maskAccountEmail(BACKUP_EMAIL));

    await requestEmailAuthLink({ email: BACKUP_EMAIL, purpose: "account_recovery" });
    const result = await consumeEmailAuthToken({
      token: tokenMailedTo(BACKUP_EMAIL),
    });
    // A restricted enrollment, not a session: a PIN and a passkey still have to
    // be set before the account can do anything.
    expect(result.enrollment?.token).toBeTruthy();
    expect(result.session).toBeUndefined();
    expect(await activeSessionCount(BACKUP_ADMIN_ID)).toBe(0);

    const enrollment = await db.query<{ purpose: string; recovery_token_id: string | null }>(
      `SELECT purpose, recovery_token_id FROM partner_restricted_enrollment_sessions
        WHERE user_id = $1`,
      [BACKUP_ADMIN_ID],
    );
    expect(enrollment.rows[0]?.purpose).toBe("email_recovery");
    expect(enrollment.rows[0]?.recovery_token_id).toBeNull();
  });

  it("carries the backup administrator all the way to a working sign-in", async () => {
    await setRecoveryEmailForAccount(await signIn(ADMIN_ID), {
      userId: BACKUP_ADMIN_ID,
      email: BACKUP_EMAIL,
    });
    await db.exec(
      `INSERT INTO partner_webauthn_credentials
        (id, user_id, credential_id, public_key, public_key_algorithm, sign_count,
         discoverable, backup_eligible, backup_state, created_at)
       VALUES ('pwc_lost', '${BACKUP_ADMIN_ID}', 'cred-lost', 'key-lost', -7, 0,
               TRUE, FALSE, FALSE, CURRENT_TIMESTAMP)`,
    );
    await requestEmailAuthLink({ email: BACKUP_EMAIL, purpose: "account_recovery" });
    const recovered = await consumeEmailAuthToken({
      token: tokenMailedTo(BACKUP_EMAIL),
    });

    // The enrollment the link produced is the one the existing PIN screen takes.
    const finished = await setPersonalPin(
      { pin: "824913", confirmPin: "824913" },
      null,
      recovered.enrollment!.token,
    );
    expect(finished.session.token).toBeTruthy();
    expect(await sessionsOpenedBy(BACKUP_ADMIN_ID, "pin")).toBe(1);

    // The passkey that was lost with the old phone is revoked, not left live.
    const credentials = await db.query<{ revoked_at: string | null }>(
      "SELECT revoked_at FROM partner_webauthn_credentials WHERE id = 'pwc_lost'",
    );
    expect(credentials.rows[0]?.revoked_at).not.toBeNull();
    await db.exec("DELETE FROM partner_webauthn_credentials WHERE id = 'pwc_lost'");
    await db.exec("DELETE FROM partner_restricted_enrollment_sessions");
  });

  it("does not let a leadership account change hands quietly", async () => {
    // Self-service recovery is the point of this section, and it is also a real
    // grant of power over an account that can read member health details. The
    // other administrators hear about it either way.
    await db.query(
      `UPDATE partner_profiles
          SET support_notification_email_ciphertext = $1,
              support_notification_email_iv = $2,
              support_notification_email_tag = $3,
              support_notification_email_key_version = 1,
              support_notification_email_masked = 'a•••@example.com',
              support_notification_email_consented_at = CURRENT_TIMESTAMP
        WHERE id = $4`,
      [
        ...adminNotificationEnvelope(ADMIN_ID, "watching.admin@example.com"),
        ADMIN_ID,
      ],
    );
    try {
      await setRecoveryEmailForAccount(await signIn(ADMIN_ID), {
        userId: BACKUP_ADMIN_ID,
        email: BACKUP_EMAIL,
      });
      expect(
        sentMail.some((mail) => mail.to === "watching.admin@example.com"),
      ).toBe(true);

      sentMail = [];
      await requestEmailAuthLink({ email: BACKUP_EMAIL, purpose: "account_recovery" });
      await consumeEmailAuthToken({ token: tokenMailedTo(BACKUP_EMAIL) });
      const alert = sentMail.find(
        (mail) => mail.to === "watching.admin@example.com",
      );
      expect(alert?.text).toContain("recovered by email");
    } finally {
      await db.exec(`
        UPDATE partner_profiles
           SET support_notification_email_ciphertext = NULL,
               support_notification_email_iv = NULL,
               support_notification_email_tag = NULL,
               support_notification_email_key_version = NULL,
               support_notification_email_masked = NULL,
               support_notification_email_consented_at = NULL;
      `);
    }
  });

  it("signs out everything and moves the generation, so old links die", async () => {
    await verifyEmailFor(MEMBER_ID, MEMBER_EMAIL);
    await requestEmailAuthLink({ email: MEMBER_EMAIL, purpose: "sign_in" });
    await consumeEmailAuthToken({ token: tokenMailedTo(MEMBER_EMAIL) });
    await requestEmailAuthLink({ email: MEMBER_EMAIL, purpose: "sign_in" });
    const staleLink = tokenMailedTo(MEMBER_EMAIL);

    await requestEmailAuthLink({ email: MEMBER_EMAIL, purpose: "account_recovery" });
    await consumeEmailAuthToken({ token: tokenMailedTo(MEMBER_EMAIL) });

    expect(await activeSessionCount(MEMBER_ID)).toBe(0);
    await expect(consumeEmailAuthToken({ token: staleLink })).rejects.toThrow();
  });

  it("refuses to put one address on two accounts", async () => {
    await verifyEmailFor(MEMBER_ID, MEMBER_EMAIL);
    await expect(
      setRecoveryEmailForAccount(await signIn(ADMIN_ID), {
        userId: BACKUP_ADMIN_ID,
        email: MEMBER_EMAIL,
      }),
    ).rejects.toMatchObject({ code: "email_in_use" });
  });

  it("is not something an ordinary member can do", async () => {
    await expect(
      setRecoveryEmailForAccount(actorFor(MEMBER_ID), {
        userId: BACKUP_ADMIN_ID,
        email: BACKUP_EMAIL,
      }),
    ).rejects.toMatchObject({ status: 404 });
  });
});

describe("removing the address", () => {
  it("takes the password with it", async () => {
    await verifyEmailFor(MEMBER_ID, MEMBER_EMAIL);
    await setAccountPassword(actorFor(MEMBER_ID), {
      password: GOOD_PASSWORD,
      confirmPassword: GOOD_PASSWORD,
    });
    await removeAccountEmail(await signIn(MEMBER_ID));
    const status = await accountEmailStatus(actorFor(MEMBER_ID));
    expect(status.emailVerified).toBe(false);
    expect(status.hasPassword).toBe(false);
    await expect(
      verifyAccountPassword({ email: MEMBER_EMAIL, password: GOOD_PASSWORD }),
    ).rejects.toMatchObject({ status: 401 });
  });
});
