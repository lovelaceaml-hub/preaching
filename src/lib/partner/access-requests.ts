import { createHash } from "node:crypto";
import { after } from "next/server";

import {
  accessRequestEmailContext,
  accessRequestPayloadContext,
  readAccessRequestAddress,
  readAccessRequestPayload,
} from "./access-request-identity";
import { AUTH_POLICY, AUTH_RESPONSE_POLICY } from "./auth-policy";
import { newId, newOpaqueToken } from "./crypto";
import { getPartnerDb, type PartnerSql } from "./db";
import { publicOrigin, sendTransactionalEmail } from "./email-delivery";
import {
  accountEmailLookupHash,
  encryptAccountEmail,
  maskAccountEmail,
  normalizeAccountEmail,
} from "./email-identity";
import { encryptMinistryPayload } from "./ministry-crypto";
import { PartnerError, type PartnerActor } from "./types";
import { canCoordinateDepartment } from "@/lib/worship/authorization";
import { getWorshipCapabilities } from "@/lib/worship/db";
import {
  createWorshipInvitation,
  revokeWorshipInvitation,
} from "@/lib/worship/invitations";

type Row = Record<string, unknown>;

/**
 * The front door.
 *
 * Everything else in this app assumes somebody already has something: a
 * passkey, a PIN, an invitation link a coordinator handed them. This is the one
 * entry point for a member of the congregation who has none of it — they type
 * their name, their address, and which department they serve in, and a
 * coordinator decides.
 *
 * Three rules govern the public half, and none of them may be softened:
 *
 *   1. **One answer, always.** Submitting returns the same sentence whether the
 *      address belongs to an administrator, to nobody, or to a request already
 *      waiting in the queue. This screen is open to the internet; any variation
 *      in what it says turns it into a way to test whether a person is an LV
 *      Zion member.
 *
 *   2. **One answer at the same speed.** The work that differs between those
 *      cases — sending mail — happens after the response has gone, so a
 *      stopwatch cannot read out what the words refuse to say. (Section 3 found
 *      exactly this hole in the sign-in link endpoint.)
 *
 *   3. **Nothing is approved to an unproven address.** Approving mails an
 *      invitation link, which is a credential. The person must first click a
 *      confirmation link sent to the address they gave, so the mailbox is
 *      proved before anything of value is put in it.
 */

const ACCESS_REQUEST_SCHEMA_VERSION = 1028;
const CONFIRM_TTL_MS = AUTH_POLICY.emailVerificationTtlMs;
const MAX_NOTE_LENGTH = 400;
const MAX_NAME_LENGTH = 80;
const REVIEWABLE_WINDOW_DAYS = 45;

export const ACCESS_REQUEST_ACKNOWLEDGEMENT =
  "Thank you. If we can set up an account for that address, a confirmation email is on its way — open it to finish your request.";

export const ACCESS_REQUEST_CONFIRM_ERROR =
  "This confirmation link is no longer usable. Ask for access again from the request page.";

function at(): string {
  return new Date().toISOString();
}

function digest(value: string): Buffer {
  return createHash("sha256").update(value, "utf8").digest();
}

/**
 * Migration 028 creates the table this lives in. The app's own startup gate
 * stays where it is on purpose — raising it would take the live site down
 * between the deploy and the migration — so the front door reports itself
 * unavailable rather than throwing "relation does not exist" at a visitor.
 */
let accessRequestSchemaReady = false;

async function requireSchema(): Promise<PartnerSql> {
  const db = getPartnerDb();
  if (db.dialect !== "postgres") {
    throw new PartnerError(
      "access_requests_unavailable",
      "Requesting access requires the LV Zion database.",
      503,
    );
  }
  if (!accessRequestSchemaReady) {
    const applied = await db.get<Row>(
      "SELECT version FROM partner_schema_migrations WHERE version = ?",
      [ACCESS_REQUEST_SCHEMA_VERSION],
    );
    if (!applied) {
      throw new PartnerError(
        "access_requests_unavailable",
        "Requesting access is not available on this site yet.",
        503,
      );
    }
    accessRequestSchemaReady = true;
  }
  return db;
}

/**
 * A person's name, and nothing that can pass for a sentence.
 *
 * This value is written by a stranger and then read back out in a message the
 * church's own authenticated sender delivers to a third party's inbox, so the
 * character set is narrowed to what names are actually made of. Without this,
 * eighty characters of "URGENT: call 702-555-0134 to verify your account" ride
 * out under the church's name.
 */
const NAME_PATTERN = /^[\p{L}\p{M}][\p{L}\p{M}'’.\- ]*$/u;

function cleanName(value: unknown): string {
  const name = typeof value === "string" ? value.trim().replace(/\s+/g, " ") : "";
  if (
    name.length < 2 ||
    name.length > MAX_NAME_LENGTH ||
    !NAME_PATTERN.test(name)
  ) {
    throw new PartnerError(
      "invalid_name",
      "Enter the name your church knows you by, using letters only.",
    );
  }
  return name;
}

function cleanNote(value: unknown): string {
  if (value === null || value === undefined) return "";
  const note = typeof value === "string" ? value.trim() : "";
  return note.slice(0, MAX_NOTE_LENGTH);
}

function cleanDepartmentId(value: unknown): string | null {
  if (value === null || value === undefined || value === "") return null;
  const id = String(value).trim();
  if (!/^wdep_[a-f0-9]{32}$/.test(id)) {
    throw new PartnerError("invalid_request", "Choose one of the listed groups.");
  }
  return id;
}

/**
 * The temporary Worship admin — the launch-window PIN in
 * `WORSHIP_TEMPORARY_ADMIN_PIN` — is not allowed anywhere near this queue.
 *
 * That actor is resolved from a short numeric PIN rather than a passkey, and
 * `requireRecentPasskey` returns early for it (reauth.ts), so the step-up on
 * the review route would not in fact apply to it. What sits behind that step-up
 * here is real people's names and free-text notes, plus a button that mints an
 * invitation credential. A short shared PIN is not the right key for either.
 */
function refuseTemporaryAdmin(actor: PartnerActor): void {
  if (actor.temporaryWorshipAdmin === true) {
    throw new PartnerError("not_found", "Resource not found.", 404);
  }
}

function requestId(value: unknown): string {
  if (typeof value !== "string" || !/^aro_[a-f0-9]{32}$/.test(value)) {
    throw new PartnerError("not_found", "Resource not found.", 404);
  }
  return value;
}

/**
 * The groups the public form offers.
 *
 * Department names are what is printed on the LV Zion service programme; the
 * list discloses nothing about who is in them. It is read server-side and
 * passed to the form as props, so no public API has to exist for it.
 */
export async function accessRequestDepartments(): Promise<
  Array<{ id: string; name: string }>
> {
  try {
    const db = await requireSchema();
    const rows = await db.all<Row>(
      `SELECT id, name FROM worship_departments
        WHERE archived_at IS NULL
        ORDER BY sort_order, name, id`,
    );
    return rows.map((row) => ({ id: String(row.id), name: String(row.name) }));
  } catch {
    // The form still works without the list: "I'm not sure" is a valid answer
    // and the reviewer picks the department anyway.
    return [];
  }
}

function confirmUrl(token: string): string {
  return `${publicOrigin()}/partner/request-access/confirm#${encodeURIComponent(token)}`;
}

/**
 * The link is its own element in this array, never spliced into the finished
 * text afterwards. A search-and-replace marker is attacker-reachable: a name of
 * exactly the marker's wording moves the link into the middle of a sentence and
 * glues a full stop to the token, which quietly breaks the confirmation.
 */
function confirmMessage(
  name: string,
  url: string,
): { subject: string; text: string } {
  return {
    subject: "Confirm your LV Zion access request",
    text: [
      `Somebody asked for LV Zion access using this address, as ${name}.`,
      "",
      "If that was you, open this link to confirm the address:",
      url,
      "",
      "Your request then goes to your department coordinator, who decides.",
      "",
      `The link expires in ${Math.round(CONFIRM_TTL_MS / 3_600_000)} hours.`,
      "If it was not you, ignore this message — nothing has been created and no account exists at this address because of it.",
    ].join("\n"),
  };
}

/**
 * Somebody who already has an account asked for a new one.
 *
 * They get mail too, and it is deliberately the *only* branch that differs —
 * inside their own mailbox, which is not a channel the public endpoint can be
 * read through. Telling them "you already have one, here is the way in" is
 * kinder and cheaper than putting a duplicate in the coordinator's queue.
 */
function alreadyMemberMessage(): { subject: string; text: string } {
  return {
    subject: "You already have an LV Zion account",
    text: [
      "Somebody asked for LV Zion access using this address, and it already has an account.",
      "",
      `Sign in here: ${publicOrigin()}/partner/access`,
      "",
      "If you cannot get in — new phone, lost passkey, forgotten password — choose",
      "“I can’t sign in” on that screen and we will email you a way back.",
      "",
      "If this was not you, you can ignore this message. Nothing changed.",
    ].join("\n"),
  };
}

async function deliverAfterResponding(work: () => Promise<void>): Promise<void> {
  // Started once, then handed to `after()` as a running promise: a runtime that
  // refuses the hand-off cannot cause a second send, it just awaits it inline.
  const pending = (async () => {
    try {
      await work();
    } catch {
      // The caller has already been answered. An unsent confirmation simply
      // expires; the person can ask again.
      console.warn("partner_access_request_delivery_failed");
    }
  })();
  try {
    after(pending);
  } catch {
    await pending;
  }
}

/**
 * Files a request. Always answers the same sentence.
 */
export async function submitAccessRequest(input: Row): Promise<{
  acknowledged: true;
  message: string;
}> {
  const acknowledgement = {
    acknowledged: true as const,
    message: ACCESS_REQUEST_ACKNOWLEDGEMENT,
  };
  // Shape errors are checkable in the browser, so refusing them discloses
  // nothing and saves somebody from silently mistyping their own address.
  const name = cleanName(input.name);
  const note = cleanNote(input.note);
  const departmentId = cleanDepartmentId(input.departmentId);
  const email = normalizeAccountEmail(input.email);

  const db = await requireSchema();
  const lookupHash = accountEmailLookupHash(email);

  if (departmentId) {
    const department = await db.get<Row>(
      "SELECT id FROM worship_departments WHERE id = ? AND archived_at IS NULL",
      [departmentId],
    );
    if (!department) {
      throw new PartnerError("invalid_request", "Choose one of the listed groups.");
    }
  }

  const token = newOpaqueToken();
  const now = at();
  const expiresAt = new Date(Date.now() + CONFIRM_TTL_MS).toISOString();

  // A second submission from the same address refreshes the request already
  // waiting rather than stacking another one up. The reply above is identical
  // either way, so which happened is not observable from outside.
  const open = await db.get<Row>(
    `SELECT id FROM partner_access_requests
      WHERE email_lookup_hash = ? AND status = 'pending'`,
    [lookupHash],
  );
  const id = open ? String(open.id) : newId("aro");
  const payload = encryptMinistryPayload(
    { name, notes: note },
    accessRequestPayloadContext(id),
  );
  const address = encryptAccountEmail(email, accessRequestEmailContext(id));

  if (open) {
    // `email_confirmed_at` is cleared, and that is not housekeeping.
    //
    // Anybody who knows a member's address can post here. Without this line a
    // stranger could rewrite an ALREADY-CONFIRMED request in place — new name,
    // new department — and it would sit in a coordinator's queue still badged
    // "address confirmed", ready to mail a real invitation to a member who
    // asked for nothing. New content means the mailbox has to consent again.
    await db.run(
      `UPDATE partner_access_requests
          SET encrypted_payload = ?, encryption_iv = ?, encryption_auth_tag = ?,
              encryption_key_version = ?, email_ciphertext = ?, email_iv = ?,
              email_tag = ?, email_key_version = ?, email_masked = ?,
              requested_department_id = ?, email_confirmed_at = NULL,
              confirm_token_hash = ?, confirm_expires_at = ?, updated_at = ?
        WHERE id = ? AND status = 'pending'`,
      [
        payload.ciphertext,
        payload.iv,
        payload.authTag,
        payload.keyVersion,
        address.ciphertext,
        address.iv,
        address.tag,
        address.keyVersion,
        maskAccountEmail(email),
        departmentId,
        digest(token),
        expiresAt,
        now,
        id,
      ],
    );
  } else {
    try {
      await db.run(
        `INSERT INTO partner_access_requests (
           id, status, encrypted_payload, encryption_iv, encryption_auth_tag,
           encryption_key_version, email_lookup_hash, email_ciphertext, email_iv,
           email_tag, email_key_version, email_masked, requested_department_id,
           confirm_token_hash, confirm_expires_at, created_at, updated_at
         )
         VALUES (?, 'pending', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          id,
          payload.ciphertext,
          payload.iv,
          payload.authTag,
          payload.keyVersion,
          lookupHash,
          address.ciphertext,
          address.iv,
          address.tag,
          address.keyVersion,
          maskAccountEmail(email),
          departmentId,
          digest(token),
          expiresAt,
          now,
          now,
        ],
      );
    } catch {
      // Two submissions for one address landing together: both miss the SELECT
      // above and the loser hits uniq_partner_access_request_open. That must
      // not become a 500, because "one answer, always" is the whole point of
      // this endpoint — a different reply here would be a signal, however
      // small. The winner's row is already waiting; the loser simply stops.
      console.info("partner_access_request_duplicate");
      return acknowledgement;
    }
  }

  await deliverAfterResponding(async () => {
    // "Does this address already have an account?" is asked HERE, after the
    // caller has been answered — never on the response path. Asked earlier it
    // would make the two cases take measurably different amounts of database
    // work, and a stopwatch would read out the membership list that the one
    // constant sentence above exists to hide.
    const existingAccount = await db.get<Row>(
      `SELECT id FROM partner_profiles
        WHERE email_lookup_hash = ?
          AND email_verified_at IS NOT NULL
          AND deleted_at IS NULL`,
      [lookupHash],
    );
    if (existingAccount) {
      // A coordinator can do nothing useful with a duplicate, so the row is
      // withdrawn again and the person is told — inside their own mailbox,
      // which is not a channel the public endpoint can be read through.
      await db.run(
        "DELETE FROM partner_access_requests WHERE id = ? AND status = 'pending'",
        [id],
      );
      const outcome = await sendTransactionalEmail({
        to: email,
        ...alreadyMemberMessage(),
      });
      console.info("partner_access_request_existing_account", { outcome });
      return;
    }
    const outcome = await sendTransactionalEmail({
      to: email,
      ...confirmMessage(name, confirmUrl(token)),
    });
    console.info("partner_access_request_submitted", { outcome });
  });

  return acknowledgement;
}

/**
 * Spends a confirmation link. Every failure says the same thing, so the page
 * cannot be used to tell an expired token from one that never existed.
 */
export async function confirmAccessRequest(input: Row): Promise<{
  confirmed: true;
  departmentName: string | null;
}> {
  const token = typeof input.token === "string" ? input.token : "";
  if (token.length < 20) {
    throw new PartnerError("access_request_unavailable", ACCESS_REQUEST_CONFIRM_ERROR, 404);
  }
  const db = await requireSchema();
  return db.transaction(async (tx) => {
    const row = await tx.get<Row>(
      `SELECT request.id, request.email_confirmed_at, department.name AS department_name
         FROM partner_access_requests request
         LEFT JOIN worship_departments department
           ON department.id = request.requested_department_id
        WHERE request.confirm_token_hash = ?
          AND request.status = 'pending'
          AND request.email_confirmed_at IS NULL
          AND request.confirm_expires_at > ?::TIMESTAMPTZ
        FOR UPDATE OF request`,
      [digest(token), at()],
    );
    if (!row) {
      throw new PartnerError(
        "access_request_unavailable",
        ACCESS_REQUEST_CONFIRM_ERROR,
        404,
      );
    }
    // The trigger clears confirm_token_hash on the way through, so the link is
    // spent by this write and cannot be replayed.
    const confirmed = await tx.run(
      `UPDATE partner_access_requests
          SET email_confirmed_at = ?, updated_at = ?
        WHERE id = ? AND email_confirmed_at IS NULL AND status = 'pending'`,
      [at(), at(), row.id],
    );
    if (confirmed.changes !== 1) {
      throw new PartnerError(
        "access_request_unavailable",
        ACCESS_REQUEST_CONFIRM_ERROR,
        404,
      );
    }
    return {
      confirmed: true as const,
      departmentName: row.department_name ? String(row.department_name) : null,
    };
  });
}

export interface AccessRequestSummary {
  id: string;
  name: string;
  note: string;
  emailMasked: string;
  departmentId: string | null;
  departmentName: string | null;
  emailConfirmed: boolean;
  createdAt: string;
}

/**
 * The reviewer's queue.
 *
 * A coordinator sees the masked address only. They never need the real one:
 * approving mails the invitation itself, so the front door cannot become a way
 * for a department coordinator to collect the congregation's email addresses.
 *
 * Requests naming no department, or naming an archived one, are visible to app
 * administrators only — somebody has to be able to place them.
 *
 * Two rules exist because the queue is fed from the open internet, and a real
 * member's request must never be pushed out of sight by noise:
 *
 *   - **Confirmed first, then newest first.** An ascending order under a LIMIT
 *     is a gift to a flooder: fill the window with junk and the genuine request
 *     that arrived this morning is the one that never renders.
 *   - **A request whose confirmation window lapsed unopened is not shown.** It
 *     cannot be approved anyway — approval requires a proved mailbox — so
 *     leaving it in the list only buries the ones that can.
 */
export async function listAccessRequests(
  actor: PartnerActor,
  departmentIdValue: unknown,
): Promise<{ requests: AccessRequestSummary[] }> {
  refuseTemporaryAdmin(actor);
  const db = await requireSchema();
  const capabilities = await getWorshipCapabilities(actor.user.id);
  const departmentId = cleanDepartmentId(departmentIdValue);
  if (departmentId && !canCoordinateDepartment(capabilities, departmentId)) {
    throw new PartnerError("not_found", "Department not found.", 404);
  }
  if (!departmentId && !capabilities.canManageOrganization) {
    throw new PartnerError("not_found", "Department not found.", 404);
  }
  const since = new Date(
    Date.now() - REVIEWABLE_WINDOW_DAYS * 24 * 60 * 60 * 1000,
  ).toISOString();
  const visible = `request.status = 'pending'
      AND request.created_at >= ?::TIMESTAMPTZ
      AND (
        request.email_confirmed_at IS NOT NULL
        OR request.confirm_expires_at > CURRENT_TIMESTAMP
      )`;
  const ordering = `ORDER BY
      CASE WHEN request.email_confirmed_at IS NULL THEN 1 ELSE 0 END,
      request.created_at DESC
    LIMIT 200`;
  const rows = await db.all<Row>(
    departmentId
      ? `SELECT request.*, department.name AS department_name
           FROM partner_access_requests request
           LEFT JOIN worship_departments department
             ON department.id = request.requested_department_id
          WHERE ${visible}
            AND (
              request.requested_department_id = ?
              ${capabilities.canManageOrganization ? "OR request.requested_department_id IS NULL" : ""}
            )
          ${ordering}`
      : `SELECT request.*, department.name AS department_name
           FROM partner_access_requests request
           LEFT JOIN worship_departments department
             ON department.id = request.requested_department_id
          WHERE ${visible}
          ${ordering}`,
    departmentId ? [since, departmentId] : [since],
  );
  return {
    requests: rows.map((row) => {
      const payload = readAccessRequestPayload(row);
      return {
        id: String(row.id),
        name: payload.name,
        note: payload.note,
        emailMasked: String(row.email_masked),
        departmentId: row.requested_department_id
          ? String(row.requested_department_id)
          : null,
        departmentName: row.department_name ? String(row.department_name) : null,
        emailConfirmed: Boolean(row.email_confirmed_at),
        createdAt: new Date(String(row.created_at)).toISOString(),
      };
    }),
  };
}

function approvedMessage(
  name: string,
  departmentName: string,
  url: string,
): { subject: string; text: string } {
  return {
    subject: "Your LV Zion access is ready",
    text: [
      `${name}, your access to LV Zion has been approved for ${departmentName}.`,
      "",
      "Open this link to finish setting up your account:",
      url,
      "",
      "It works once and expires in seven days.",
      "After that you can sign in with an emailed link or with a password —",
      "the address this arrived at is already on your account.",
    ].join("\n"),
  };
}

function declinedMessage(name: string): { subject: string; text: string } {
  return {
    subject: "About your LV Zion access request",
    text: [
      `${name}, we could not set up an LV Zion account from your request.`,
      "",
      "This is usually something simple — a name we could not match to the",
      "department roster, or a department that handles its own sign-ups.",
      "Speak to your department coordinator and they can invite you directly.",
      "",
      "No account was created. The request itself is kept, encrypted, as the",
      "record of a decision an administrator made — ask them to remove it if you",
      "would rather it were gone.",
    ].join("\n"),
  };
}

/**
 * Approves or declines one request.
 *
 * Approval creates a real worship invitation and mails it. The order matters:
 * the invitation is created first, then the request is flipped with the status
 * still guarded on `pending`. If two coordinators click at once, the loser's
 * invitation is revoked rather than left loose in the wild.
 */
export async function reviewAccessRequest(
  actor: PartnerActor,
  idValue: unknown,
  input: Row,
): Promise<{ id: string; status: "approved" | "declined" }> {
  refuseTemporaryAdmin(actor);
  const id = requestId(idValue);
  const decision =
    input.decision === "approved"
      ? "approved"
      : input.decision === "declined"
        ? "declined"
        : "";
  if (!decision) {
    throw new PartnerError("invalid_review", "Choose approve or decline.");
  }
  const reason =
    typeof input.reason === "string" ? input.reason.trim().slice(0, 500) : "";
  const db = await requireSchema();
  const capabilities = await getWorshipCapabilities(actor.user.id);

  const row = await db.get<Row>(
    "SELECT * FROM partner_access_requests WHERE id = ? AND status = 'pending'",
    [id],
  );
  if (!row) throw new PartnerError("not_found", "Resource not found.", 404);

  // Authority is over the department the reviewer is placing the person INTO,
  // not the one the stranger typed — otherwise anyone could route themselves
  // to a coordinator by naming their department.
  const targetDepartmentId =
    cleanDepartmentId(input.departmentId) ??
    (row.requested_department_id ? String(row.requested_department_id) : null);
  const requestedDepartmentId = row.requested_department_id
    ? String(row.requested_department_id)
    : null;
  const maySeeRequest = requestedDepartmentId
    ? canCoordinateDepartment(capabilities, requestedDepartmentId)
    : capabilities.canManageOrganization;
  if (!maySeeRequest) throw new PartnerError("not_found", "Resource not found.", 404);

  const payload = readAccessRequestPayload(row);
  const name = payload.name || "Member";

  if (decision === "declined") {
    const declined = await db.run(
      `UPDATE partner_access_requests
          SET status = 'declined', reviewed_at = ?, reviewed_by_user_id = ?,
              review_reason = ?, updated_at = ?
        WHERE id = ? AND status = 'pending'`,
      [at(), actor.user.id, reason || null, at(), id],
    );
    if (declined.changes !== 1) {
      throw new PartnerError("stale_review", "This request was already reviewed.", 409);
    }
    const address = readAccessRequestAddress(row);
    if (address) {
      await deliverAfterResponding(async () => {
        await sendTransactionalEmail({ to: address, ...declinedMessage(name) });
      });
    }
    return { id, status: "declined" };
  }

  if (!row.email_confirmed_at) {
    throw new PartnerError(
      "email_not_confirmed",
      "This person has not confirmed their email address yet, so there is nowhere safe to send the invitation.",
      409,
    );
  }
  if (!targetDepartmentId) {
    throw new PartnerError(
      "invalid_review",
      "Choose which department this account joins.",
    );
  }
  if (!canCoordinateDepartment(capabilities, targetDepartmentId)) {
    throw new PartnerError("not_found", "Department not found.", 404);
  }
  const takenByAccount = await db.get<Row>(
    `SELECT id FROM partner_profiles
      WHERE email_lookup_hash = ?
        AND email_verified_at IS NOT NULL
        AND deleted_at IS NULL`,
    [row.email_lookup_hash],
  );
  if (takenByAccount) {
    throw new PartnerError(
      "email_already_registered",
      "That address already belongs to an LV Zion account. Ask them to sign in, or to use “I can’t sign in” for a way back.",
      409,
    );
  }

  const address = readAccessRequestAddress(row);
  if (!address) {
    throw new PartnerError(
      "access_requests_unavailable",
      "This request cannot be read on this deployment.",
      503,
    );
  }

  // createWorshipInvitation re-checks the reviewer's authority over this
  // department and over the coordinator role, and audits the creation.
  const created = await createWorshipInvitation(actor, {
    departmentId: targetDepartmentId,
    role: input.role === "coordinator" ? "coordinator" : "member",
    rosterEntryId: input.rosterEntryId ?? null,
  });

  const approved = await db.run(
    `UPDATE partner_access_requests
        SET status = 'approved', reviewed_at = ?, reviewed_by_user_id = ?,
            review_reason = ?, invitation_id = ?, updated_at = ?
      WHERE id = ? AND status = 'pending'`,
    [at(), actor.user.id, reason || null, created.invitation.id, at(), id],
  );
  if (approved.changes !== 1) {
    await revokeWorshipInvitation(actor, created.invitation.id).catch(() => {});
    throw new PartnerError("stale_review", "This request was already reviewed.", 409);
  }

  const departmentName = await db.get<Row>(
    "SELECT name FROM worship_departments WHERE id = ?",
    [targetDepartmentId],
  );
  const url = `${publicOrigin()}${created.invitation.path}`;
  await deliverAfterResponding(async () => {
    const outcome = await sendTransactionalEmail({
      to: address,
      ...approvedMessage(
        name,
        String(departmentName?.name ?? "LV Zion"),
        url,
      ),
    });
    console.info("partner_access_request_approved", { outcome });
  });

  return { id, status: "approved" };
}

/** Exported for the response-policy test: the reply must be one constant. */
export const ACCESS_REQUEST_RESPONSE_POLICY = Object.freeze({
  acknowledgement: ACCESS_REQUEST_ACKNOWLEDGEMENT,
  confirmError: ACCESS_REQUEST_CONFIRM_ERROR,
  cacheControl: AUTH_RESPONSE_POLICY.cacheControl,
});
