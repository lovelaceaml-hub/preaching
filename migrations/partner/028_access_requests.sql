-- LV Zion migration 028 — the front door: public access requests
--
-- Section 4 of the launch-completion plan gives a member of the congregation
-- who has nothing at all — no account, no invitation link, no coordinator
-- standing next to them — a way to ask for access.
--
-- One table. A request holds three things, and each is protected differently:
--
--   1. The person's NAME and their free-text note. AES-256-GCM under the
--      ministry key, with `access-request:<id>` as the associated data, exactly
--      like the group join applications this sits beside. A ciphertext cannot
--      be moved from one request row to another.
--
--   2. The email ADDRESS, under the *account email* keys instead, because this
--      is the same address that will become the account's sign-in address the
--      moment the invitation is accepted. Storing it in that envelope means the
--      confirmed address can be carried straight onto the new profile without
--      ever being re-typed, re-mailed, or held in plaintext anywhere.
--
--   3. A single-use CONFIRMATION token, stored only as its SHA-256. A request
--      is not approvable until the person has proved they can read the mailbox
--      they gave — otherwise approving one would mail an invitation link to an
--      address nobody has shown they own.
--
-- The public endpoint that writes these rows answers with one constant
-- sentence, so nothing here may be inferred from the outside: not whether the
-- address is already a member, not whether the name is on a roster, not whether
-- a request already exists.

BEGIN;

CREATE TABLE IF NOT EXISTS partner_access_requests (
  id TEXT PRIMARY KEY,
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'approved', 'declined')),

  -- Name + note, ministry key, AAD `access-request:<id>`.
  encrypted_payload BYTEA NOT NULL,
  encryption_iv BYTEA NOT NULL,
  encryption_auth_tag BYTEA NOT NULL,
  encryption_key_version INTEGER NOT NULL CHECK (encryption_key_version > 0),

  -- Address, account-email keys, AAD `access-request-email:<id>`.
  email_lookup_hash BYTEA NOT NULL,
  email_ciphertext BYTEA NOT NULL,
  email_iv BYTEA NOT NULL,
  email_tag BYTEA NOT NULL,
  email_key_version INTEGER NOT NULL CHECK (email_key_version > 0),
  -- Shown to the reviewing coordinator. The full address never is: approval
  -- mails the invitation itself, so no coordinator ever needs to read it.
  email_masked TEXT NOT NULL,
  email_confirmed_at TIMESTAMPTZ,

  confirm_token_hash BYTEA UNIQUE,
  confirm_expires_at TIMESTAMPTZ,

  -- Which part of LV Zion the person said they belong to. Nullable and
  -- ON DELETE SET NULL: a department can be archived out from under a request
  -- without destroying the request, and the reviewer re-picks the department
  -- anyway before approving.
  requested_department_id TEXT
    REFERENCES worship_departments(id) ON DELETE SET NULL,

  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  reviewed_at TIMESTAMPTZ,
  reviewed_by_user_id TEXT REFERENCES partner_profiles(id) ON DELETE SET NULL,
  review_reason TEXT,
  invitation_id TEXT REFERENCES worship_invitations(id) ON DELETE SET NULL,
  -- Set when the invitation was accepted and the address moved onto a profile.
  completed_at TIMESTAMPTZ,

  CHECK (octet_length(email_lookup_hash) = 32),
  CHECK (octet_length(email_iv) = 12),
  CHECK (octet_length(email_tag) = 16),
  CHECK (octet_length(encryption_iv) = 12),
  CHECK (octet_length(encryption_auth_tag) = 16),
  CHECK (confirm_token_hash IS NULL OR octet_length(confirm_token_hash) = 32),
  CHECK (status = 'pending' OR reviewed_at IS NOT NULL),
  -- The rule the whole flow rests on: nothing is approved to an address that
  -- has not been proved. Enforced in the service too; kept here so no future
  -- code path can quietly bypass it.
  CHECK (status <> 'approved' OR email_confirmed_at IS NOT NULL),
  CHECK (status <> 'approved' OR invitation_id IS NOT NULL)
);

-- One open request per address. A second submission from the same address
-- refreshes the one already waiting instead of stacking up in the queue — and
-- because the public reply is a constant either way, the difference is not
-- observable from outside.
CREATE UNIQUE INDEX IF NOT EXISTS uniq_partner_access_request_open
  ON partner_access_requests(email_lookup_hash)
  WHERE status = 'pending';

CREATE INDEX IF NOT EXISTS idx_partner_access_request_queue
  ON partner_access_requests(requested_department_id, status, created_at);

-- A spent or expired confirmation token stops being a token. The address stays
-- (approval still needs to mail it), but the thing that could be replayed goes.
CREATE OR REPLACE FUNCTION public.partner_clear_spent_access_request_token()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF NEW.email_confirmed_at IS NOT NULL OR NEW.status <> 'pending' THEN
    NEW.confirm_token_hash := NULL;
    NEW.confirm_expires_at := NULL;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_partner_access_request_token
  ON partner_access_requests;

CREATE TRIGGER trg_partner_access_request_token
  BEFORE INSERT OR UPDATE ON partner_access_requests
  FOR EACH ROW
  EXECUTE FUNCTION public.partner_clear_spent_access_request_token();

-- The public endpoint records its own attempts, so the operation has to be in
-- the attempt table's list. `join_application` is already there (migration 002
-- onward); this widens nothing.

ALTER TABLE partner_access_requests ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE partner_access_requests FROM PUBLIC;
REVOKE ALL ON FUNCTION public.partner_clear_spent_access_request_token() FROM PUBLIC;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON TABLE partner_access_requests FROM anon;
    REVOKE ALL ON FUNCTION public.partner_clear_spent_access_request_token() FROM anon;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    REVOKE ALL ON TABLE partner_access_requests FROM authenticated;
    REVOKE ALL ON FUNCTION public.partner_clear_spent_access_request_token() FROM authenticated;
  END IF;
END;
$$;

INSERT INTO partner_schema_migrations(version, applied_at)
VALUES (1028, CURRENT_TIMESTAMP::TEXT)
ON CONFLICT (version) DO NOTHING;

COMMIT;
