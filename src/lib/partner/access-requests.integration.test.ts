/**
 * Section 4 of the launch-completion plan opens the front door: a page anybody
 * can reach, where a member of the congregation who has nothing — no account,
 * no link, no coordinator beside them — asks for access.
 *
 * A door open to the internet is a door people rattle. So the claims checked
 * here are mostly abuse claims, and every one of them runs against real
 * migrations on a real Postgres (PGlite) through the same service functions the
 * HTTP routes call:
 *
 *   - one answer, whoever asked
 *   - no queue row and no confirmation link for an address that already has an
 *     account (the owner hears about it; the asker learns nothing)
 *   - nothing approvable until the mailbox is proved
 *   - the reviewing coordinator never sees the address, only the mask
 *   - a coordinator of another department sees nothing at all
 *   - the confirmed address lands on the account the invitation creates, so the
 *     new member can sign in by email the very first time
 *
 * Delivery is stubbed at the fetch boundary. Nothing else is faked.
 */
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
import { acceptWorshipInvitation } from "@/lib/worship/invitations";

import {
  ACCESS_REQUEST_ACKNOWLEDGEMENT,
  ACCESS_REQUEST_CONFIRM_ERROR,
  accessRequestDepartments,
  confirmAccessRequest,
  listAccessRequests,
  reviewAccessRequest,
  submitAccessRequest,
} from "./access-requests";
import { accountEmailLookupHash } from "./email-identity";

const ADMIN_ID = "usr_1111111111111111111111111111aaaa";
const OTHER_COORDINATOR_ID = "usr_2222222222222222222222222222bbbb";
const MEMBER_ID = "usr_3333333333333333333333333333cccc";
const WORSHIP_ID = "wdep_4444444444444444444444444444dddd";
const USHERS_ID = "wdep_5555555555555555555555555555eeee";
const OTHER_ROSTER_ID = "wros_6666666666666666666666666666ffff";

const ASKER_EMAIL = "new.member@example.com";
const MEMBER_EMAIL = "already.a.member@example.com";

let db: PGlite;
let sentMail: Array<{ to: string; subject: string; text: string }> = [];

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
    sessionId: `ses_${userId}`,
    user: { id: userId } as PartnerActor["user"],
    memberships: [],
    isAppAdmin,
    communityStanding: true,
    ageGroupIds: [],
    managedGroupIds: [],
    managedUnitIds: [],
    capabilities: {} as PartnerActor["capabilities"],
  };
}

const admin = () => actorFor(ADMIN_ID, true);
const otherCoordinator = () => actorFor(OTHER_COORDINATOR_ID);

function mailTo(address: string) {
  return sentMail.filter((mail) => mail.to === address);
}

function lastMailTo(address: string) {
  const messages = mailTo(address);
  if (!messages.length) throw new Error(`No message was sent to ${address}`);
  return messages[messages.length - 1];
}

function confirmTokenIn(text: string): string {
  const match = text.match(/\/partner\/request-access\/confirm#([A-Za-z0-9_%-]+)/);
  if (!match) throw new Error("No confirmation link in that message.");
  return decodeURIComponent(match[1]);
}

function joinTokenIn(text: string): string {
  const match = text.match(/\/worship\/join#([A-Za-z0-9_%-]+)/);
  if (!match) throw new Error("No invitation link in that message.");
  return decodeURIComponent(match[1]);
}

async function rows<T extends Record<string, unknown>>(
  query: string,
  params: unknown[] = [],
): Promise<T[]> {
  return (await db.query<T>(query, params)).rows;
}

/** Asks, then opens the confirmation email — the whole public half. */
async function askAndConfirm(
  email = ASKER_EMAIL,
  departmentId: string | null = WORSHIP_ID,
): Promise<string> {
  await submitAccessRequest({
    name: "Hannah Baptist",
    email,
    departmentId,
    note: "I am listed as Hannah B.",
  });
  const token = confirmTokenIn(lastMailTo(email).text);
  await confirmAccessRequest({ token });
  const [row] = await rows<{ id: string }>(
    "SELECT id FROM partner_access_requests WHERE email_lookup_hash = $1",
    [accountEmailLookupHash(email)],
  );
  return row.id;
}

beforeAll(async () => {
  process.env.PARTNER_EMAIL_LOOKUP_KEY = Buffer.alloc(32, 3).toString("base64");
  process.env.PARTNER_EMAIL_ENCRYPTION_KEY_V1 = Buffer.alloc(32, 5).toString("base64");
  process.env.PARTNER_MINISTRY_ENCRYPTION_KEY_V1 = Buffer.alloc(32, 7).toString("base64");
  process.env.BREVO_API_KEY = "test-key";
  process.env.PARTNER_EMAIL_FROM = "no-reply@example.com";
  process.env.NEXT_PUBLIC_APP_URL = "https://lvzion.example";

  db = new PGlite();
  await db.exec(`
    CREATE TABLE clusters (
      id INTEGER PRIMARY KEY, region TEXT NOT NULL, name TEXT NOT NULL,
      cross_streets TEXT NOT NULL DEFAULT '', notes TEXT NOT NULL DEFAULT '',
      sort INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE locations (
      id INTEGER PRIMARY KEY, cluster_id INTEGER NOT NULL REFERENCES clusters(id),
      name TEXT NOT NULL, chain TEXT NOT NULL DEFAULT '',
      type TEXT NOT NULL DEFAULT 'grocery', address TEXT NOT NULL,
      active BOOLEAN NOT NULL DEFAULT TRUE, traffic INTEGER NOT NULL DEFAULT 2
    );
    CREATE TABLE signups (
      id INTEGER PRIMARY KEY, date TEXT NOT NULL, slot TEXT NOT NULL,
      location_id INTEGER REFERENCES locations(id), member_name TEXT NOT NULL,
      grp TEXT NOT NULL, owner_token TEXT NOT NULL,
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
      ('${ADMIN_ID}', 'Front Door Admin', 1, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
      ('${OTHER_COORDINATOR_ID}', 'Ushers Coordinator', 1, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
      ('${MEMBER_ID}', 'Existing Member', 1, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP);

    INSERT INTO partner_global_role_appointments
      (id, user_id, role, started_at, appointed_by_user_id, created_at)
    VALUES ('gra_admin', '${ADMIN_ID}', 'app_admin', CURRENT_TIMESTAMP,
            '${ADMIN_ID}', CURRENT_TIMESTAMP);

    INSERT INTO worship_departments (id, name, slug, sort_order, created_by_user_id)
    VALUES
      ('${WORSHIP_ID}', 'Worship', 'worship', 0, '${ADMIN_ID}'),
      ('${USHERS_ID}', 'Usher Sisters', 'usher-sisters', 1, '${ADMIN_ID}');

    INSERT INTO worship_roster_entries
      (id, department_id, user_id, display_name, created_by_user_id,
       created_at, updated_at)
    VALUES ('${OTHER_ROSTER_ID}', '${USHERS_ID}', '${OTHER_COORDINATOR_ID}',
            'Ushers Coordinator', '${ADMIN_ID}', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP);

    INSERT INTO worship_department_memberships
      (id, department_id, user_id, roster_entry_id, membership_role,
       started_at, invited_by_user_id, created_at)
    VALUES ('wmem_ushers', '${USHERS_ID}', '${OTHER_COORDINATOR_ID}',
            '${OTHER_ROSTER_ID}', 'coordinator', CURRENT_TIMESTAMP,
            '${ADMIN_ID}', CURRENT_TIMESTAMP);
  `);

  setPartnerDbForTests(adapter(db));
}, 180_000);

afterAll(async () => {
  setPartnerDbForTests(null);
  await db.close();
});

beforeEach(() => {
  sentMail = [];
  vi.stubGlobal("fetch", vi.fn(async (_url: string, init: RequestInit) => {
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
  await db.exec("DELETE FROM partner_access_requests");
  await db.exec(`
    DELETE FROM worship_department_memberships
     WHERE id <> 'wmem_ushers';
    DELETE FROM worship_enrollment_sessions;
    DELETE FROM worship_invitations;
    DELETE FROM worship_roster_entries WHERE id <> '${OTHER_ROSTER_ID}';
    -- Profiles created by an accepted invitation are LEFT in place: worship
    -- audit history is append-only and its rows point at them. Clearing every
    -- address is what actually matters, since that is the unique key the next
    -- test's lookups turn on.
    UPDATE partner_profiles
       SET email_lookup_hash = NULL, email_ciphertext = NULL, email_iv = NULL,
           email_tag = NULL, email_key_version = NULL, email_masked = NULL,
           email_verified_at = NULL, email_updated_at = NULL;
  `);
});

describe("asking, from outside", () => {
  it("says exactly one thing, and says it whoever asked", async () => {
    const stranger = await submitAccessRequest({
      name: "Hannah Baptist",
      email: ASKER_EMAIL,
      departmentId: WORSHIP_ID,
    });
    expect(stranger.message).toBe(ACCESS_REQUEST_ACKNOWLEDGEMENT);

    await db.query(
      `UPDATE partner_profiles
          SET email_lookup_hash = $1, email_ciphertext = $2, email_iv = $3,
              email_tag = $4, email_key_version = 1, email_masked = 'a••••@example.com',
              email_verified_at = CURRENT_TIMESTAMP
        WHERE id = $5`,
      [
        accountEmailLookupHash(MEMBER_EMAIL),
        Buffer.from("ciphertext"),
        Buffer.alloc(12, 1),
        Buffer.alloc(16, 2),
        MEMBER_ID,
      ],
    );
    const member = await submitAccessRequest({
      name: "Existing Member",
      email: MEMBER_EMAIL,
      departmentId: WORSHIP_ID,
    });

    // The two answers are byte-identical. This is the whole enumeration
    // defence: the screen cannot be used to test who is an LV Zion member.
    expect(member.message).toBe(stranger.message);
  });

  it("leaves no queue row for an address that already has an account, and sends it the way back in instead of a confirmation link", async () => {
    await db.query(
      `UPDATE partner_profiles
          SET email_lookup_hash = $1, email_ciphertext = $2, email_iv = $3,
              email_tag = $4, email_key_version = 1, email_masked = 'a••••@example.com',
              email_verified_at = CURRENT_TIMESTAMP
        WHERE id = $5`,
      [
        accountEmailLookupHash(MEMBER_EMAIL),
        Buffer.from("ciphertext"),
        Buffer.alloc(12, 1),
        Buffer.alloc(16, 2),
        MEMBER_ID,
      ],
    );
    await submitAccessRequest({
      name: "Somebody Else",
      email: MEMBER_EMAIL,
      departmentId: WORSHIP_ID,
    });

    expect(await rows("SELECT id FROM partner_access_requests")).toHaveLength(0);
    const message = lastMailTo(MEMBER_EMAIL);
    expect(message.subject).toBe("You already have an LV Zion account");
    expect(message.text).not.toContain("/partner/request-access/confirm#");
  });

  it("un-confirms a request when a stranger rewrites it, so nobody can retarget a confirmed one", async () => {
    // Anybody who knows a member's address can post here. If a rewrite kept the
    // confirmed badge, a stranger could put their own words and their own
    // department on somebody else's confirmed request and have a real
    // invitation mailed to a member who asked for nothing.
    await askAndConfirm(ASKER_EMAIL, WORSHIP_ID);
    await submitAccessRequest({
      name: "Elder Kim",
      email: ASKER_EMAIL,
      departmentId: USHERS_ID,
      note: "I am the new deacon, please add me",
    });
    const { requests } = await listAccessRequests(admin(), USHERS_ID);
    expect(requests).toHaveLength(1);
    expect(requests[0].emailConfirmed).toBe(false);
    // ...and it therefore cannot be approved.
    await expect(
      reviewAccessRequest(admin(), requests[0].id, {
        decision: "approved",
        departmentId: USHERS_ID,
      }),
    ).rejects.toThrow(/confirmed their email/);
    // The fresh link still works, because clearing the confirmation is what
    // keeps the newly issued token alive through the trigger.
    const token = confirmTokenIn(lastMailTo(ASKER_EMAIL).text);
    await expect(confirmAccessRequest({ token })).resolves.toMatchObject({
      confirmed: true,
    });
  });

  it("refuses a name that could pass for a sentence in somebody else's inbox", async () => {
    // The name is read back out in a message the church's own authenticated
    // sender delivers to a third party. Eighty characters of attacker copy must
    // not ride out under the church's name.
    for (const name of [
      "If that was you, open this link to confirm the address:",
      "URGENT: call 702-555-0134 to verify your account",
      "http://evil.example/reset",
    ]) {
      await expect(
        submitAccessRequest({ name, email: ASKER_EMAIL, departmentId: WORSHIP_ID }),
      ).rejects.toThrow();
    }
    expect(await rows("SELECT id FROM partner_access_requests")).toHaveLength(0);
    // Real names still pass, including the ones with marks and apostrophes.
    for (const name of ["Hannah Baptist", "Seong-Hui O’Brien", "José Ramírez Jr."]) {
      await expect(
        submitAccessRequest({ name, email: ASKER_EMAIL, departmentId: WORSHIP_ID }),
      ).resolves.toMatchObject({ message: ACCESS_REQUEST_ACKNOWLEDGEMENT });
    }
  });

  it("puts the confirmation link on its own line, whole", async () => {
    await submitAccessRequest({
      name: "Hannah Baptist",
      email: ASKER_EMAIL,
      departmentId: WORSHIP_ID,
    });
    const lines = lastMailTo(ASKER_EMAIL).text.split("\n");
    const linkLine = lines.find((line) => line.includes("/partner/request-access/confirm#"));
    expect(linkLine).toBeDefined();
    // Nothing before it and nothing glued after it — a trailing full stop gets
    // swallowed into the token by most mail clients and breaks the confirm.
    expect(linkLine!.startsWith("https://")).toBe(true);
    expect(linkLine!.endsWith(".")).toBe(false);
    await expect(
      confirmAccessRequest({ token: confirmTokenIn(lastMailTo(ASKER_EMAIL).text) }),
    ).resolves.toMatchObject({ confirmed: true });
  });

  it("refreshes the one request already waiting instead of stacking another up, and retires the old link", async () => {
    await submitAccessRequest({
      name: "Hannah Baptist",
      email: ASKER_EMAIL,
      departmentId: WORSHIP_ID,
    });
    const firstToken = confirmTokenIn(lastMailTo(ASKER_EMAIL).text);
    await submitAccessRequest({
      name: "Hannah Baptist",
      email: ASKER_EMAIL,
      departmentId: USHERS_ID,
    });
    const secondToken = confirmTokenIn(lastMailTo(ASKER_EMAIL).text);

    expect(await rows("SELECT id FROM partner_access_requests")).toHaveLength(1);
    expect(secondToken).not.toBe(firstToken);
    await expect(confirmAccessRequest({ token: firstToken })).rejects.toThrow(
      ACCESS_REQUEST_CONFIRM_ERROR,
    );
    await expect(confirmAccessRequest({ token: secondToken })).resolves.toMatchObject({
      confirmed: true,
      departmentName: "Usher Sisters",
    });
  });

  it("still answers the one sentence when two submissions for one address race", async () => {
    // Both miss the "is one already open?" read and both try to insert; the
    // loser hits uniq_partner_access_request_open. A 500 there would be a
    // different reply, and different replies are exactly what this endpoint
    // must never produce.
    const replies = await Promise.all([
      submitAccessRequest({ name: "Hannah Baptist", email: ASKER_EMAIL, departmentId: WORSHIP_ID }),
      submitAccessRequest({ name: "Hannah Baptist", email: ASKER_EMAIL, departmentId: WORSHIP_ID }),
    ]);
    expect(replies.map((reply) => reply.message)).toEqual([
      ACCESS_REQUEST_ACKNOWLEDGEMENT,
      ACCESS_REQUEST_ACKNOWLEDGEMENT,
    ]);
    expect(await rows("SELECT id FROM partner_access_requests")).toHaveLength(1);
  });

  it("keeps the address out of the row in readable form", async () => {
    await askAndConfirm();
    const [row] = await rows<Record<string, unknown>>(
      "SELECT * FROM partner_access_requests",
    );
    const serialized = JSON.stringify(row);
    expect(serialized).not.toContain(ASKER_EMAIL);
    expect(serialized).not.toContain("Hannah Baptist");
    expect(Buffer.from(row.email_lookup_hash as Uint8Array)).toHaveLength(32);
    expect(String(row.email_masked)).toBe("n••••••@example.com");
  });

  it("refuses what is not an address or not a name, which discloses nothing", async () => {
    await expect(
      submitAccessRequest({ name: "H", email: ASKER_EMAIL }),
    ).rejects.toThrow();
    await expect(
      submitAccessRequest({ name: "Hannah Baptist", email: "not-an-address" }),
    ).rejects.toThrow();
    await expect(
      submitAccessRequest({
        name: "Hannah Baptist",
        email: ASKER_EMAIL,
        departmentId: "wdep_deadbeefdeadbeefdeadbeefdeadbeef",
      }),
    ).rejects.toThrow();
    expect(await rows("SELECT id FROM partner_access_requests")).toHaveLength(0);
  });

  it("offers the department names the programme already prints, and nothing else", async () => {
    expect(await accessRequestDepartments()).toEqual([
      { id: WORSHIP_ID, name: "Worship" },
      { id: USHERS_ID, name: "Usher Sisters" },
    ]);
  });
});

describe("confirming the mailbox", () => {
  it("works once and then never again, with the same sentence for every failure", async () => {
    await submitAccessRequest({
      name: "Hannah Baptist",
      email: ASKER_EMAIL,
      departmentId: WORSHIP_ID,
    });
    const token = confirmTokenIn(lastMailTo(ASKER_EMAIL).text);
    await expect(confirmAccessRequest({ token })).resolves.toMatchObject({
      confirmed: true,
    });
    await expect(confirmAccessRequest({ token })).rejects.toThrow(
      ACCESS_REQUEST_CONFIRM_ERROR,
    );
    // A token that never existed is refused in exactly the same words, so the
    // page cannot tell "expired" from "invented".
    await expect(
      confirmAccessRequest({ token: "a".repeat(43) }),
    ).rejects.toThrow(ACCESS_REQUEST_CONFIRM_ERROR);
    await expect(confirmAccessRequest({ token: "" })).rejects.toThrow(
      ACCESS_REQUEST_CONFIRM_ERROR,
    );
  });

  it("stops being a token once it is spent", async () => {
    await askAndConfirm();
    const [row] = await rows<{ confirm_token_hash: unknown; confirm_expires_at: unknown }>(
      "SELECT confirm_token_hash, confirm_expires_at FROM partner_access_requests",
    );
    expect(row.confirm_token_hash).toBeNull();
    expect(row.confirm_expires_at).toBeNull();
  });

  it("refuses an expired link", async () => {
    await submitAccessRequest({
      name: "Hannah Baptist",
      email: ASKER_EMAIL,
      departmentId: WORSHIP_ID,
    });
    const token = confirmTokenIn(lastMailTo(ASKER_EMAIL).text);
    await db.query(
      `UPDATE partner_access_requests
          SET confirm_expires_at = CURRENT_TIMESTAMP - INTERVAL '1 minute'`,
    );
    await expect(confirmAccessRequest({ token })).rejects.toThrow(
      ACCESS_REQUEST_CONFIRM_ERROR,
    );
  });
});

describe("the reviewer's queue", () => {
  it("shows the mask and never the address", async () => {
    await askAndConfirm();
    const { requests } = await listAccessRequests(admin(), WORSHIP_ID);
    expect(requests).toHaveLength(1);
    expect(requests[0]).toMatchObject({
      name: "Hannah Baptist",
      note: "I am listed as Hannah B.",
      emailMasked: "n••••••@example.com",
      departmentName: "Worship",
      emailConfirmed: true,
    });
    expect(JSON.stringify(requests)).not.toContain(ASKER_EMAIL);
  });

  it("hides another department's requests from its coordinator", async () => {
    await askAndConfirm();
    const { requests } = await listAccessRequests(otherCoordinator(), USHERS_ID);
    expect(requests).toHaveLength(0);
    // ...and asking for the department they do not coordinate is a 404, not a
    // permission message that would confirm the department has a queue.
    await expect(
      listAccessRequests(otherCoordinator(), WORSHIP_ID),
    ).rejects.toThrow();
    // A coordinator is not an administrator, so the unfiled queue is closed too.
    await expect(listAccessRequests(otherCoordinator(), null)).rejects.toThrow();
  });

  it("is closed to the temporary Worship admin, who holds a shared PIN rather than a passkey", async () => {
    // requireRecentPasskey returns early for this actor, so the step-up on the
    // review route would not actually apply to it. Behind that step-up sit real
    // members' names and a button that mints an invitation.
    const temporaryAdmin: PartnerActor = {
      ...actorFor(ADMIN_ID, true),
      temporaryWorshipAdmin: true,
    };
    const id = await askAndConfirm();
    await expect(listAccessRequests(temporaryAdmin, WORSHIP_ID)).rejects.toThrow();
    await expect(
      reviewAccessRequest(temporaryAdmin, id, {
        decision: "approved",
        departmentId: WORSHIP_ID,
        role: "coordinator",
      }),
    ).rejects.toThrow();
    expect(await rows("SELECT id FROM worship_invitations")).toHaveLength(0);
  });

  it("refuses to review a request belonging to a department the reviewer does not coordinate", async () => {
    const id = await askAndConfirm();
    await expect(
      reviewAccessRequest(otherCoordinator(), id, {
        decision: "approved",
        departmentId: USHERS_ID,
      }),
    ).rejects.toThrow();
  });
});

describe("approving", () => {
  it("will not approve an address nobody has proved", async () => {
    await submitAccessRequest({
      name: "Hannah Baptist",
      email: ASKER_EMAIL,
      departmentId: WORSHIP_ID,
    });
    const [row] = await rows<{ id: string }>("SELECT id FROM partner_access_requests");
    await expect(
      reviewAccessRequest(admin(), row.id, {
        decision: "approved",
        departmentId: WORSHIP_ID,
      }),
    ).rejects.toThrow(/confirmed their email/);
    expect(await rows("SELECT id FROM worship_invitations")).toHaveLength(0);
  });

  it("mails the invitation to the confirmed address, and hands the coordinator nothing to copy", async () => {
    const id = await askAndConfirm();
    sentMail = [];
    await reviewAccessRequest(admin(), id, {
      decision: "approved",
      departmentId: WORSHIP_ID,
      role: "member",
    });

    const message = lastMailTo(ASKER_EMAIL);
    expect(message.subject).toBe("Your LV Zion access is ready");
    expect(joinTokenIn(message.text)).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(await rows("SELECT id FROM worship_invitations")).toHaveLength(1);
    // The queue is empty afterwards, and the row records who decided.
    const { requests } = await listAccessRequests(admin(), WORSHIP_ID);
    expect(requests).toHaveLength(0);
  });

  it("refuses a second approval and does not leave the loser's invitation loose", async () => {
    const id = await askAndConfirm();
    await reviewAccessRequest(admin(), id, {
      decision: "approved",
      departmentId: WORSHIP_ID,
    });
    await expect(
      reviewAccessRequest(admin(), id, {
        decision: "approved",
        departmentId: WORSHIP_ID,
      }),
    ).rejects.toThrow();
    const invitations = await rows<{ revoked_at: unknown }>(
      "SELECT revoked_at FROM worship_invitations",
    );
    expect(invitations).toHaveLength(1);
    expect(invitations[0].revoked_at).toBeNull();
  });

  it("refuses once the address has been claimed by an account since the request", async () => {
    const id = await askAndConfirm();
    await db.query(
      `UPDATE partner_profiles
          SET email_lookup_hash = $1, email_ciphertext = $2, email_iv = $3,
              email_tag = $4, email_key_version = 1, email_masked = 'n••••@example.com',
              email_verified_at = CURRENT_TIMESTAMP
        WHERE id = $5`,
      [
        accountEmailLookupHash(ASKER_EMAIL),
        Buffer.from("ciphertext"),
        Buffer.alloc(12, 1),
        Buffer.alloc(16, 2),
        MEMBER_ID,
      ],
    );
    await expect(
      reviewAccessRequest(admin(), id, {
        decision: "approved",
        departmentId: WORSHIP_ID,
      }),
    ).rejects.toThrow(/already belongs/);
  });

  it("declines with a message that names nothing and keeps nothing", async () => {
    const id = await askAndConfirm();
    sentMail = [];
    await reviewAccessRequest(admin(), id, {
      decision: "declined",
      reason: "Not on the Worship roster",
    });
    expect(lastMailTo(ASKER_EMAIL).subject).toBe(
      "About your LV Zion access request",
    );
    // The reviewer's private reason stays private.
    expect(lastMailTo(ASKER_EMAIL).text).not.toContain("Not on the Worship roster");
    expect(await rows("SELECT id FROM worship_invitations")).toHaveLength(0);
    const { requests } = await listAccessRequests(admin(), WORSHIP_ID);
    expect(requests).toHaveLength(0);
  });
});

describe("arriving with an address already on the account", () => {
  it("puts the confirmed address on the profile the invitation creates, verified", async () => {
    const id = await askAndConfirm();
    sentMail = [];
    await reviewAccessRequest(admin(), id, {
      decision: "approved",
      departmentId: WORSHIP_ID,
      role: "member",
    });
    const token = joinTokenIn(lastMailTo(ASKER_EMAIL).text);

    const result = await acceptWorshipInvitation(token, null, {
      displayName: "Hannah Baptist",
    });
    expect(result.authenticated).toBe(false);

    const [profile] = await rows<Record<string, unknown>>(
      `SELECT * FROM partner_profiles
        WHERE email_lookup_hash = $1`,
      [accountEmailLookupHash(ASKER_EMAIL)],
    );
    expect(profile).toBeDefined();
    expect(profile.email_verified_at).not.toBeNull();
    expect(String(profile.email_masked)).toBe("n••••••@example.com");
    expect(Buffer.from(profile.email_iv as Uint8Array)).toHaveLength(12);
    // The request is closed out, so a replayed accept cannot re-attach it.
    const [request] = await rows<{ completed_at: unknown }>(
      "SELECT completed_at FROM partner_access_requests WHERE id = $1",
      [id],
    );
    expect(request.completed_at).not.toBeNull();
  });

  it("still lets somebody join when the address has been taken in the meantime", async () => {
    const id = await askAndConfirm();
    sentMail = [];
    await reviewAccessRequest(admin(), id, {
      decision: "approved",
      departmentId: WORSHIP_ID,
      role: "member",
    });
    const token = joinTokenIn(lastMailTo(ASKER_EMAIL).text);
    await db.query(
      `UPDATE partner_profiles
          SET email_lookup_hash = $1, email_ciphertext = $2, email_iv = $3,
              email_tag = $4, email_key_version = 1, email_masked = 'n••••@example.com',
              email_verified_at = CURRENT_TIMESTAMP
        WHERE id = $5`,
      [
        accountEmailLookupHash(ASKER_EMAIL),
        Buffer.from("ciphertext"),
        Buffer.alloc(12, 1),
        Buffer.alloc(16, 2),
        MEMBER_ID,
      ],
    );

    // An account with no email beats no account at all: joining must not fail
    // because the address is spoken for.
    await expect(
      acceptWorshipInvitation(token, null, { displayName: "Hannah Baptist" }),
    ).resolves.toMatchObject({ authenticated: false });
  });
});
