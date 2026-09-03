-- LV Zion migration 045: private duplicate-account transfer ledger.
-- Transfer records contain opaque identifiers, policy decisions, and digests.
-- Secret values, credentials, tokens, contact values, and provider responses
-- never enter this schema.

BEGIN;

CREATE TABLE IF NOT EXISTS partner_account_transfers (
  id TEXT PRIMARY KEY,
  source_user_id TEXT NOT NULL REFERENCES partner_profiles(id),
  destination_user_id TEXT NOT NULL REFERENCES partner_profiles(id),
  actor_user_id TEXT NOT NULL REFERENCES partner_profiles(id),
  reason TEXT NOT NULL CHECK (char_length(trim(reason)) BETWEEN 2 AND 500),
  request_fingerprint_hash BYTEA NOT NULL
    CHECK (octet_length(request_fingerprint_hash) = 32),
  preview_revision BIGINT NOT NULL CHECK (preview_revision > 0),
  preview_digest BYTEA NOT NULL CHECK (octet_length(preview_digest) = 32),
  source_account_revision BIGINT NOT NULL CHECK (source_account_revision > 0),
  destination_account_revision BIGINT NOT NULL CHECK (destination_account_revision > 0),
  source_lifecycle_version BIGINT NOT NULL DEFAULT 1 CHECK (source_lifecycle_version > 0),
  destination_lifecycle_version BIGINT NOT NULL DEFAULT 1 CHECK (destination_lifecycle_version > 0),
  source_auth_generation BIGINT NOT NULL DEFAULT 1 CHECK (source_auth_generation > 0),
  destination_auth_generation BIGINT NOT NULL DEFAULT 1 CHECK (destination_auth_generation > 0),
  state TEXT NOT NULL DEFAULT 'previewed'
    CHECK (state IN ('previewed', 'applying', 'applied', 'blocked', 'failed', 'reversed')),
  post_digest BYTEA CHECK (post_digest IS NULL OR octet_length(post_digest) = 32),
  applied_source_account_revision BIGINT
    CHECK (applied_source_account_revision IS NULL OR applied_source_account_revision > 0),
  applied_destination_account_revision BIGINT
    CHECK (applied_destination_account_revision IS NULL OR applied_destination_account_revision > 0),
  applied_source_lifecycle_version BIGINT
    CHECK (applied_source_lifecycle_version IS NULL OR applied_source_lifecycle_version > 0),
  applied_destination_lifecycle_version BIGINT
    CHECK (applied_destination_lifecycle_version IS NULL OR applied_destination_lifecycle_version > 0),
  applied_source_auth_generation BIGINT
    CHECK (applied_source_auth_generation IS NULL OR applied_source_auth_generation > 0),
  applied_destination_auth_generation BIGINT
    CHECK (applied_destination_auth_generation IS NULL OR applied_destination_auth_generation > 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  previewed_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  applied_at TIMESTAMPTZ,
  reversed_at TIMESTAMPTZ,
  CHECK (source_user_id <> destination_user_id),
  CHECK ((state IN ('previewed', 'applying', 'blocked', 'failed') AND applied_at IS NULL)
    OR (state IN ('applied', 'reversed') AND applied_at IS NOT NULL)),
  CHECK ((state = 'reversed' AND reversed_at IS NOT NULL)
    OR (state <> 'reversed' AND reversed_at IS NULL)),
  CHECK ((state IN ('applied', 'reversed') AND post_digest IS NOT NULL)
    OR (state NOT IN ('applied', 'reversed') AND post_digest IS NULL)),
  CHECK ((state IN ('applied', 'reversed')
      AND applied_source_account_revision IS NOT NULL
      AND applied_destination_account_revision IS NOT NULL
      AND applied_source_lifecycle_version IS NOT NULL
      AND applied_destination_lifecycle_version IS NOT NULL
      AND applied_source_auth_generation IS NOT NULL
      AND applied_destination_auth_generation IS NOT NULL)
    OR (state NOT IN ('applied', 'reversed')
      AND applied_source_account_revision IS NULL
      AND applied_destination_account_revision IS NULL
      AND applied_source_lifecycle_version IS NULL
      AND applied_destination_lifecycle_version IS NULL
      AND applied_source_auth_generation IS NULL
      AND applied_destination_auth_generation IS NULL))
);

CREATE UNIQUE INDEX IF NOT EXISTS uniq_partner_transfer_source_active
  ON partner_account_transfers(source_user_id)
  WHERE state IN ('applying', 'applied');
CREATE INDEX IF NOT EXISTS idx_partner_transfer_destination
  ON partner_account_transfers(destination_user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_partner_transfer_actor
  ON partner_account_transfers(actor_user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS partner_account_transfer_items (
  transfer_id TEXT NOT NULL REFERENCES partner_account_transfers(id),
  ordinal INTEGER NOT NULL CHECK (ordinal > 0),
  item_key TEXT NOT NULL
    CHECK (item_key ~ '^[A-Za-z0-9._:/-]{1,200}$'),
  resource_kind TEXT NOT NULL
    CHECK (resource_kind ~ '^[A-Za-z0-9._:/-]{1,120}$'),
  resource_id TEXT NOT NULL
    CHECK (resource_id ~ '^[A-Za-z0-9._:/-]{1,200}$'),
  table_name TEXT NOT NULL CHECK (table_name ~ '^[A-Za-z0-9_]{1,120}$'),
  row_id TEXT NOT NULL CHECK (row_id ~ '^[A-Za-z0-9._:/-]{1,200}$'),
  column_name TEXT NOT NULL CHECK (column_name ~ '^[A-Za-z0-9_]{1,120}$'),
  action TEXT NOT NULL CHECK (action IN (
    'move', 'merge', 'preserve', 'preserve_history', 'revoke', 'reissue', 'cancel', 'end',
    'manual_review', 'tombstone'
  )),
  preview_revision BIGINT NOT NULL CHECK (preview_revision > 0),
  collision_policy TEXT NOT NULL CHECK (char_length(trim(collision_policy)) BETWEEN 2 AND 120),
  history_policy TEXT NOT NULL CHECK (char_length(trim(history_policy)) BETWEEN 2 AND 120),
  lock_policy TEXT NOT NULL CHECK (char_length(trim(lock_policy)) BETWEEN 2 AND 160),
  freeze_policy TEXT NOT NULL CHECK (char_length(trim(freeze_policy)) BETWEEN 2 AND 160),
  reversal_policy TEXT NOT NULL CHECK (char_length(trim(reversal_policy)) BETWEEN 2 AND 160),
  before_digest BYTEA CHECK (before_digest IS NULL OR octet_length(before_digest) = 32),
  after_digest BYTEA CHECK (after_digest IS NULL OR octet_length(after_digest) = 32),
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (transfer_id, item_key),
  UNIQUE (transfer_id, ordinal),
  CHECK (before_digest IS NOT NULL OR action IN (
    'manual_review', 'preserve', 'preserve_history', 'revoke', 'reissue', 'cancel', 'tombstone'
  ))
);

CREATE TABLE IF NOT EXISTS partner_account_transfer_redirects (
  id TEXT PRIMARY KEY,
  transfer_id TEXT NOT NULL REFERENCES partner_account_transfers(id),
  event_sequence INTEGER NOT NULL CHECK (event_sequence > 0),
  event_type TEXT NOT NULL CHECK (event_type IN ('created', 'reversed')),
  source_user_id TEXT NOT NULL REFERENCES partner_profiles(id),
  destination_user_id TEXT NOT NULL REFERENCES partner_profiles(id),
  source_account_revision BIGINT NOT NULL CHECK (source_account_revision > 0),
  destination_account_revision BIGINT NOT NULL CHECK (destination_account_revision > 0),
  previous_event_id TEXT REFERENCES partner_account_transfer_redirects(id),
  event_digest BYTEA NOT NULL CHECK (octet_length(event_digest) = 32),
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (transfer_id, event_sequence),
  CHECK (source_user_id <> destination_user_id),
  CHECK ((event_type = 'created' AND event_sequence = 1 AND previous_event_id IS NULL)
    OR (event_type = 'reversed' AND event_sequence > 1 AND previous_event_id IS NOT NULL))
);

CREATE SCHEMA IF NOT EXISTS partner_internal;

CREATE TABLE IF NOT EXISTS partner_internal.account_transfer_contexts (
  transaction_id TEXT PRIMARY KEY,
  transfer_id TEXT NOT NULL REFERENCES public.partner_account_transfers(id),
  source_user_id TEXT NOT NULL REFERENCES public.partner_profiles(id),
  destination_user_id TEXT NOT NULL REFERENCES public.partner_profiles(id),
  actor_user_id TEXT NOT NULL REFERENCES public.partner_profiles(id),
  phase TEXT NOT NULL CHECK (phase IN ('preview', 'apply', 'reverse')),
  locked_source_account_revision BIGINT NOT NULL CHECK (locked_source_account_revision > 0),
  locked_destination_account_revision BIGINT NOT NULL CHECK (locked_destination_account_revision > 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (transfer_id, phase),
  CHECK (source_user_id <> destination_user_id)
);

CREATE INDEX IF NOT EXISTS idx_partner_transfer_context_transfer
  ON partner_internal.account_transfer_contexts(transfer_id, transaction_id);

CREATE TABLE IF NOT EXISTS partner_internal.account_transfer_journal (
  transaction_id TEXT NOT NULL,
  transfer_id TEXT NOT NULL,
  ordinal INTEGER NOT NULL CHECK (ordinal > 0),
  item_key TEXT NOT NULL CHECK (item_key ~ '^[A-Za-z0-9._:/-]{1,200}$'),
  table_name TEXT NOT NULL CHECK (table_name ~ '^[A-Za-z0-9_]{1,120}$'),
  row_id TEXT NOT NULL CHECK (row_id ~ '^[A-Za-z0-9._:/-]{1,200}$'),
  column_name TEXT NOT NULL CHECK (column_name ~ '^[A-Za-z0-9_]{1,120}$'),
  preview_revision BIGINT NOT NULL CHECK (preview_revision > 0),
  phase TEXT NOT NULL CHECK (phase IN ('apply', 'reverse')),
  action TEXT NOT NULL CHECK (action IN (
    'move', 'merge', 'preserve', 'preserve_history', 'revoke', 'reissue', 'cancel', 'end',
    'manual_review', 'tombstone'
  )),
  before_digest BYTEA CHECK (before_digest IS NULL OR octet_length(before_digest) = 32),
  after_digest BYTEA CHECK (after_digest IS NULL OR octet_length(after_digest) = 32),
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (transaction_id, item_key),
  UNIQUE (transaction_id, ordinal),
  FOREIGN KEY (transfer_id, item_key)
    REFERENCES public.partner_account_transfer_items(transfer_id, item_key),
  FOREIGN KEY (transaction_id)
    REFERENCES partner_internal.account_transfer_contexts(transaction_id),
  CHECK (before_digest IS NOT NULL OR action IN (
    'manual_review', 'preserve', 'preserve_history', 'revoke', 'reissue', 'cancel', 'tombstone'
  ))
);

CREATE TABLE IF NOT EXISTS partner_internal.account_transfer_before_values (
  transfer_id TEXT NOT NULL,
  item_key TEXT NOT NULL,
  value_version INTEGER NOT NULL CHECK (value_version > 0),
  table_name TEXT NOT NULL CHECK (table_name ~ '^[A-Za-z0-9_]{1,120}$'),
  row_id TEXT NOT NULL CHECK (row_id ~ '^[A-Za-z0-9._:/-]{1,200}$'),
  column_name TEXT NOT NULL CHECK (column_name ~ '^[A-Za-z0-9_]{1,120}$'),
  action TEXT NOT NULL CHECK (action IN ('move', 'merge', 'end')),
  preview_revision BIGINT NOT NULL CHECK (preview_revision > 0),
  value_kind TEXT NOT NULL CHECK (value_kind IN ('text', 'integer', 'boolean', 'timestamp', 'null')),
  text_value TEXT,
  integer_value BIGINT,
  boolean_value BOOLEAN,
  timestamp_value TIMESTAMPTZ,
  value_digest BYTEA NOT NULL CHECK (octet_length(value_digest) = 32),
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (transfer_id, item_key, value_version, column_name),
  UNIQUE (transfer_id, item_key, column_name),
  FOREIGN KEY (transfer_id, item_key)
    REFERENCES public.partner_account_transfer_items(transfer_id, item_key),
  CHECK (table_name !~* '(?:password|credential|passkey|webauthn|token|secret|session|pin|push|feed|export|email|phone|contact|cipher|encrypted|payload|body|provider)'),
  CHECK (column_name !~* '(?:password|credential|passkey|webauthn|token|secret|session|pin|push|feed|export|email|phone|contact|cipher|encrypted|payload|body|provider)'),
  CHECK (
    (value_kind = 'text' AND text_value IS NOT NULL AND num_nonnulls(integer_value, boolean_value, timestamp_value) = 0)
    OR (value_kind = 'integer' AND integer_value IS NOT NULL AND num_nonnulls(text_value, boolean_value, timestamp_value) = 0)
    OR (value_kind = 'boolean' AND boolean_value IS NOT NULL AND num_nonnulls(text_value, integer_value, timestamp_value) = 0)
    OR (value_kind = 'timestamp' AND timestamp_value IS NOT NULL AND num_nonnulls(text_value, integer_value, boolean_value) = 0)
    OR (value_kind = 'null' AND num_nonnulls(text_value, integer_value, boolean_value, timestamp_value) = 0)
  )
);

ALTER TABLE partner_account_transfers ENABLE ROW LEVEL SECURITY;
ALTER TABLE partner_account_transfer_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE partner_account_transfer_redirects ENABLE ROW LEVEL SECURITY;
ALTER TABLE partner_internal.account_transfer_contexts ENABLE ROW LEVEL SECURITY;
ALTER TABLE partner_internal.account_transfer_journal ENABLE ROW LEVEL SECURITY;
ALTER TABLE partner_internal.account_transfer_before_values ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON SCHEMA partner_internal FROM PUBLIC;
REVOKE ALL ON TABLE partner_account_transfers,
  partner_account_transfer_items, partner_account_transfer_redirects FROM PUBLIC;
REVOKE ALL ON TABLE partner_internal.account_transfer_contexts,
  partner_internal.account_transfer_journal,
  partner_internal.account_transfer_before_values FROM PUBLIC;

CREATE OR REPLACE FUNCTION partner_internal.account_transfer_context_guard()
RETURNS TRIGGER
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  transfer RECORD;
  source_profile RECORD;
  destination_profile RECORD;
BEGIN
  IF TG_OP <> 'INSERT' THEN
    RAISE EXCEPTION 'Account transfer context is immutable';
  END IF;
  IF NEW.transaction_id <> partner_internal.transfer_transaction_id() THEN
    RAISE EXCEPTION 'Account transfer context must use its current transaction';
  END IF;
  SELECT source_user_id, destination_user_id, actor_user_id, state,
         source_account_revision, destination_account_revision,
         applied_source_account_revision, applied_destination_account_revision
    INTO transfer
    FROM public.partner_account_transfers
   WHERE id = NEW.transfer_id
   FOR SHARE;
  IF NOT FOUND
     OR NEW.source_user_id IS DISTINCT FROM transfer.source_user_id
     OR NEW.destination_user_id IS DISTINCT FROM transfer.destination_user_id
     OR NEW.actor_user_id IS DISTINCT FROM transfer.actor_user_id THEN
    RAISE EXCEPTION 'Account transfer context identity does not match its transfer';
  END IF;
  SELECT account_revision, transfer_in_progress
    INTO source_profile
    FROM public.partner_profiles
   WHERE id = NEW.source_user_id
   FOR SHARE;
  SELECT account_revision
    INTO destination_profile
    FROM public.partner_profiles
   WHERE id = NEW.destination_user_id
   FOR SHARE;
  IF NOT FOUND
     OR source_profile.account_revision IS NULL
     OR destination_profile.account_revision IS NULL
     OR source_profile.account_revision IS DISTINCT FROM NEW.locked_source_account_revision
     OR destination_profile.account_revision IS DISTINCT FROM NEW.locked_destination_account_revision THEN
    RAISE EXCEPTION 'Account transfer context revisions are stale';
  END IF;
  IF NEW.phase = 'preview' THEN
    IF transfer.state <> 'previewed'
       OR NEW.locked_source_account_revision IS DISTINCT FROM transfer.source_account_revision
       OR NEW.locked_destination_account_revision IS DISTINCT FROM transfer.destination_account_revision THEN
      RAISE EXCEPTION 'Preview context does not match a previewed transfer';
    END IF;
  ELSIF NEW.phase = 'apply' THEN
    IF transfer.state NOT IN ('previewed', 'applying')
       OR NEW.locked_source_account_revision IS DISTINCT FROM transfer.source_account_revision
       OR NEW.locked_destination_account_revision IS DISTINCT FROM transfer.destination_account_revision
       OR source_profile.transfer_in_progress IS DISTINCT FROM TRUE THEN
      RAISE EXCEPTION 'Apply context requires a frozen preview revision';
    END IF;
  ELSIF NEW.phase = 'reverse' THEN
    IF transfer.state <> 'applied'
       OR transfer.applied_source_account_revision IS NULL
       OR transfer.applied_destination_account_revision IS NULL
       OR NEW.locked_source_account_revision IS DISTINCT FROM transfer.applied_source_account_revision
       OR NEW.locked_destination_account_revision IS DISTINCT FROM transfer.applied_destination_account_revision
       OR source_profile.transfer_in_progress IS DISTINCT FROM TRUE THEN
      RAISE EXCEPTION 'Reverse context requires the exact applied revision';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_partner_account_transfer_context_guard
  ON partner_internal.account_transfer_contexts;
CREATE TRIGGER trg_partner_account_transfer_context_guard
BEFORE INSERT OR UPDATE OR DELETE ON partner_internal.account_transfer_contexts
FOR EACH ROW EXECUTE FUNCTION partner_internal.account_transfer_context_guard();

CREATE OR REPLACE FUNCTION partner_internal.transfer_transaction_id()
RETURNS TEXT
LANGUAGE SQL
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT partner_internal.transaction_id();
$$;

CREATE OR REPLACE FUNCTION partner_internal.transfer_context_matches(
  p_transfer_id TEXT,
  p_phase TEXT
)
RETURNS BOOLEAN
LANGUAGE SQL
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1
      FROM partner_internal.account_transfer_contexts context
       WHERE context.transaction_id = partner_internal.transfer_transaction_id()
         AND context.transfer_id = p_transfer_id
       AND (p_phase IS NULL OR context.phase = p_phase)
  );
$$;

CREATE OR REPLACE FUNCTION partner_internal.transfer_context_phase(
  p_transfer_id TEXT
)
RETURNS TEXT
LANGUAGE SQL
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT context.phase
    FROM partner_internal.account_transfer_contexts context
   WHERE context.transaction_id = partner_internal.transfer_transaction_id()
     AND context.transfer_id = p_transfer_id;
$$;

CREATE OR REPLACE FUNCTION partner_internal.transfer_source_is_frozen(
  p_user_id TEXT
)
RETURNS BOOLEAN
LANGUAGE SQL
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT COALESCE((
    SELECT profile.transfer_in_progress
      FROM public.partner_profiles profile
     WHERE profile.id = p_user_id
  ), FALSE);
$$;

CREATE OR REPLACE FUNCTION partner_internal.assert_transfer_source_writable(
  p_user_id TEXT
)
RETURNS BOOLEAN
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF partner_internal.transfer_source_is_frozen(p_user_id) THEN
    RAISE EXCEPTION 'Account transfer source is frozen';
  END IF;
  RETURN TRUE;
END;
$$;

CREATE OR REPLACE FUNCTION partner_internal.transfer_context_allows_source(
  p_user_id TEXT
)
RETURNS BOOLEAN
LANGUAGE SQL
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1
      FROM partner_internal.account_transfer_contexts context
      JOIN public.partner_account_transfers transfer
        ON transfer.id = context.transfer_id
     WHERE context.transaction_id = partner_internal.transfer_transaction_id()
       AND context.source_user_id = p_user_id
       AND (
         (context.phase = 'apply' AND transfer.state IN ('applying', 'applied'))
         OR (context.phase = 'reverse' AND transfer.state IN ('applied', 'reversed'))
       )
  );
$$;

-- The source freeze is an explicit database-owned transition. The profile
-- guard allows exactly the protected flag update for a still-previewed transfer
-- whose source revision matches. Every other frozen-source write is denied by
-- the row trigger below unless the same transaction owns an apply or reverse
-- context.
CREATE OR REPLACE FUNCTION partner_internal.freeze_transfer_source(
  p_transfer_id TEXT,
  p_source_user_id TEXT,
  p_actor_user_id TEXT,
  p_expected_account_revision BIGINT
)
RETURNS BOOLEAN
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  transfer RECORD;
  changed INTEGER;
BEGIN
  SELECT source_user_id, destination_user_id, actor_user_id, state,
         source_account_revision
    INTO transfer
    FROM public.partner_account_transfers
   WHERE id = p_transfer_id
   FOR UPDATE;
  IF NOT FOUND
     OR transfer.source_user_id IS DISTINCT FROM p_source_user_id
     OR transfer.actor_user_id IS DISTINCT FROM p_actor_user_id
     OR transfer.state <> 'previewed'
     OR transfer.source_account_revision IS DISTINCT FROM p_expected_account_revision THEN
    RAISE EXCEPTION 'Account transfer freeze intent is stale';
  END IF;
  INSERT INTO partner_internal.account_transfer_freeze_intents(
    transaction_id, key_a, key_b, key_c
  ) VALUES (
    partner_internal.transfer_transaction_id(), p_transfer_id,
    p_source_user_id, p_actor_user_id
  );
  UPDATE public.partner_profiles
     SET transfer_in_progress = TRUE
   WHERE id = p_source_user_id
     AND transfer_in_progress = FALSE;
  GET DIAGNOSTICS changed = ROW_COUNT;
  IF changed <> 1 THEN
    RAISE EXCEPTION 'Account transfer source is already frozen';
  END IF;
  UPDATE partner_internal.account_transfer_freeze_intents
     SET consumed_at = CURRENT_TIMESTAMP
   WHERE transaction_id = partner_internal.transfer_transaction_id()
     AND consumed_at IS NULL;
  RETURN TRUE;
END;
$$;

CREATE OR REPLACE FUNCTION partner_internal.account_transfer_source_write_guard()
RETURNS TRIGGER
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  payload JSONB;
  old_payload JSONB;
  candidate TEXT;
  frozen BOOLEAN;
BEGIN
  IF TG_OP = 'DELETE' THEN
    payload := to_jsonb(OLD);
  ELSE
    payload := to_jsonb(NEW);
  END IF;
  IF TG_OP = 'UPDATE' THEN old_payload := to_jsonb(OLD); END IF;

  -- The only profile write permitted before an apply context is the explicit
  -- freeze function's transfer_in_progress transition. All other profile
  -- writes are subject to the same source guard as every child table.
  IF TG_TABLE_SCHEMA = 'public'
     AND TG_TABLE_NAME = 'partner_profiles'
     AND TG_OP = 'UPDATE'
     AND (old_payload - 'transfer_in_progress') IS NOT DISTINCT FROM
         (payload - 'transfer_in_progress')
     AND COALESCE(old_payload ->> 'transfer_in_progress', 'false') NOT IN ('true', '1')
     AND COALESCE(payload ->> 'transfer_in_progress', 'false') IN ('true', '1')
     AND EXISTS (
       SELECT 1
         FROM partner_internal.account_transfer_freeze_intents intent
        WHERE intent.transaction_id = partner_internal.transfer_transaction_id()
          AND intent.key_b = payload ->> 'id'
          AND intent.key_c IS NOT NULL
          AND intent.consumed_at IS NULL
     ) THEN
    RETURN NEW;
  END IF;

  -- The profile freeze invalidates auth through the canonical 044 trigger.
  -- That trigger performs one nested, deterministic auth-generation bump. Permit only
  -- that exact nested effect while a preview still owns the source revision.
  -- Direct callers remain blocked because their trigger depth is one.
  IF TG_TABLE_SCHEMA = 'public'
     AND TG_TABLE_NAME = 'partner_profiles'
     AND TG_OP = 'UPDATE'
     AND pg_trigger_depth() > 1
     AND COALESCE(old_payload ->> 'transfer_in_progress', 'false') IN ('true', '1')
     AND COALESCE(payload ->> 'transfer_in_progress', 'false') IN ('true', '1')
     AND (old_payload - 'account_revision' - 'auth_generation' - 'updated_at') IS NOT DISTINCT FROM
         (payload - 'account_revision' - 'auth_generation' - 'updated_at')
     AND (payload ->> 'account_revision')::BIGINT = (old_payload ->> 'account_revision')::BIGINT
     AND (payload ->> 'auth_generation')::BIGINT = (old_payload ->> 'auth_generation')::BIGINT + 1
     AND EXISTS (
       SELECT 1
         FROM partner_internal.account_transfer_freeze_intents intent
        WHERE intent.transaction_id = partner_internal.transfer_transaction_id()
          AND intent.key_b = payload ->> 'id'
          AND intent.key_c IS NOT NULL
          AND intent.consumed_at IS NULL
     ) THEN
    RETURN NEW;
  END IF;

  -- The same canonical invalidation trigger revokes existing sessions as part
  -- of freezing a source. Permit only that nested revocation, never a token,
  -- owner, or credential change.
  IF TG_TABLE_SCHEMA = 'public'
     AND TG_TABLE_NAME = 'partner_sessions'
     AND TG_OP = 'UPDATE'
     AND pg_trigger_depth() > 1
     AND old_payload ->> 'user_id' = payload ->> 'user_id'
     AND old_payload ->> 'revoked_at' IS NULL
     AND payload ->> 'revoked_at' IS NOT NULL
     AND (old_payload - 'revoked_at' - 'revocation_reason_code') IS NOT DISTINCT FROM
         (payload - 'revoked_at' - 'revocation_reason_code')
     AND EXISTS (
       SELECT 1
         FROM partner_internal.account_transfer_freeze_intents intent
        WHERE intent.transaction_id = partner_internal.transfer_transaction_id()
          AND intent.key_b = payload ->> 'user_id'
          AND intent.key_c IS NOT NULL
          AND intent.consumed_at IS NULL
     ) THEN
    RETURN NEW;
  END IF;

  -- Gather OLD and NEW subject identities together and lock them in one
  -- canonical order. This covers reassignment-away updates as well as inserts,
  -- deletes, and queue claims without introducing a column-order deadlock.
  -- The fixed identity keys cover direct carriers, while the recursive walk
  -- also catches JSON arrays, objects, and polymorphic queue payloads.
  FOR candidate IN
    WITH RECURSIVE roots(value) AS (
      SELECT value
        FROM jsonb_array_elements(
          CASE WHEN TG_OP = 'UPDATE'
            THEN jsonb_build_array(old_payload, payload)
            ELSE jsonb_build_array(payload)
          END
        ) AS root(value)
    ), json_values(value) AS (
      SELECT roots.value FROM roots
      UNION ALL
      SELECT nested.value
        FROM json_values current
        CROSS JOIN LATERAL (
          SELECT item.value
            FROM jsonb_array_elements(
              CASE WHEN jsonb_typeof(current.value) = 'array' THEN current.value ELSE '[]'::JSONB END
            ) AS item(value)
          UNION ALL
          SELECT item.value
            FROM jsonb_each(
              CASE WHEN jsonb_typeof(current.value) = 'object' THEN current.value ELSE '{}'::JSONB END
            ) AS item(key, value)
        ) AS nested(value)
    )
    SELECT DISTINCT profile.id
      FROM json_values
      JOIN public.partner_profiles profile
        ON profile.id = json_values.value #>> '{}'
     WHERE jsonb_typeof(json_values.value) = 'string'
     ORDER BY profile.id
  LOOP
    SELECT profile.transfer_in_progress
      INTO frozen
      FROM public.partner_profiles profile
     WHERE profile.id = candidate
     FOR SHARE;
    IF COALESCE(frozen, FALSE)
       AND NOT partner_internal.transfer_context_allows_source(candidate) THEN
      RAISE EXCEPTION 'Account transfer source is frozen';
    END IF;
  END LOOP;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END;
$$;

-- Attach the guard to every current-state table with an account-subject
-- reference. Historical tables remain append-only under their own guards, but
-- any attempted source row insert, update, delete, or queue claim still fails
-- before it can observe a frozen account.
DO $$
DECLARE
  target RECORD;
BEGIN
  FOR target IN
    SELECT namespace.nspname AS table_schema, relation.relname AS table_name
      FROM pg_catalog.pg_class relation
      JOIN pg_catalog.pg_namespace namespace ON namespace.oid = relation.relnamespace
     WHERE namespace.nspname = 'public'
       AND relation.relkind IN ('r', 'p')
       AND relation.relname NOT IN (
         'partner_account_transfers', 'partner_account_transfer_items',
         'partner_account_transfer_redirects'
       )
  LOOP
    EXECUTE format(
      'DROP TRIGGER IF EXISTS trg_partner_transfer_source_freeze ON %I.%I',
      target.table_schema, target.table_name
    );
    EXECUTE format(
      'CREATE TRIGGER trg_partner_transfer_source_freeze '
      || 'BEFORE INSERT OR UPDATE OR DELETE ON %I.%I '
      || 'FOR EACH ROW EXECUTE FUNCTION partner_internal.account_transfer_source_write_guard()',
      target.table_schema, target.table_name
    );
  END LOOP;
END;
$$;

CREATE OR REPLACE FUNCTION partner_account_transfer_guard()
RETURNS TRIGGER
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  context RECORD;
  source_profile RECORD;
  destination_profile RECORD;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Account transfer history is retained';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.state <> 'previewed'
       OR NEW.post_digest IS NOT NULL
       OR NEW.applied_at IS NOT NULL
       OR NEW.reversed_at IS NOT NULL THEN
      RAISE EXCEPTION 'A transfer must begin as an immutable preview';
    END IF;
    SELECT lifecycle_version, auth_generation
      INTO source_profile
      FROM public.partner_profiles
     WHERE id = NEW.source_user_id
     FOR SHARE;
    SELECT lifecycle_version, auth_generation
      INTO destination_profile
      FROM public.partner_profiles
     WHERE id = NEW.destination_user_id
     FOR SHARE;
    IF NEW.source_lifecycle_version IS DISTINCT FROM source_profile.lifecycle_version
       OR NEW.destination_lifecycle_version IS DISTINCT FROM destination_profile.lifecycle_version
       OR NEW.source_auth_generation IS DISTINCT FROM source_profile.auth_generation
       OR NEW.destination_auth_generation IS DISTINCT FROM destination_profile.auth_generation THEN
      RAISE EXCEPTION 'Transfer lifecycle and authentication revisions are stale';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.id IS DISTINCT FROM OLD.id
     OR NEW.source_user_id IS DISTINCT FROM OLD.source_user_id
     OR NEW.destination_user_id IS DISTINCT FROM OLD.destination_user_id
     OR NEW.actor_user_id IS DISTINCT FROM OLD.actor_user_id
     OR NEW.reason IS DISTINCT FROM OLD.reason
     OR NEW.request_fingerprint_hash IS DISTINCT FROM OLD.request_fingerprint_hash
     OR NEW.preview_revision IS DISTINCT FROM OLD.preview_revision
     OR NEW.preview_digest IS DISTINCT FROM OLD.preview_digest
     OR NEW.source_account_revision IS DISTINCT FROM OLD.source_account_revision
     OR NEW.destination_account_revision IS DISTINCT FROM OLD.destination_account_revision
     OR NEW.source_lifecycle_version IS DISTINCT FROM OLD.source_lifecycle_version
     OR NEW.destination_lifecycle_version IS DISTINCT FROM OLD.destination_lifecycle_version
     OR NEW.source_auth_generation IS DISTINCT FROM OLD.source_auth_generation
     OR NEW.destination_auth_generation IS DISTINCT FROM OLD.destination_auth_generation
     OR NEW.created_at IS DISTINCT FROM OLD.created_at
     OR NEW.previewed_at IS DISTINCT FROM OLD.previewed_at THEN
    RAISE EXCEPTION 'Account transfer identity and preview are immutable';
  END IF;
  IF NOT partner_internal.transfer_context_matches(OLD.id, NULL) THEN
    RAISE EXCEPTION 'Account transfer state requires its transaction context';
  END IF;
  SELECT phase, locked_source_account_revision, locked_destination_account_revision
    INTO context
    FROM partner_internal.account_transfer_contexts
   WHERE transaction_id = partner_internal.transfer_transaction_id()
     AND transfer_id = OLD.id;
  IF NOT (
    (OLD.state = 'previewed' AND NEW.state = 'applying' AND context.phase = 'apply')
    OR (OLD.state = 'previewed' AND NEW.state IN ('blocked', 'failed') AND context.phase = 'preview')
    OR (OLD.state = 'applying' AND NEW.state IN ('applied', 'blocked', 'failed') AND context.phase = 'apply')
    OR (OLD.state = 'applied' AND NEW.state = 'reversed' AND context.phase = 'reverse')
  ) THEN
      RAISE EXCEPTION 'Account transfer phase and state transition are not legal';
  END IF;
  IF OLD.state = 'previewed'
     AND NEW.state = 'applying'
     AND EXISTS (
       SELECT 1
         FROM public.partner_account_transfer_items item
        WHERE item.transfer_id = OLD.id
          AND item.action = 'manual_review'
     ) THEN
    RAISE EXCEPTION 'Account transfer applying is blocked by a manual-review item';
  END IF;
  IF NEW.state = 'applied' THEN
    IF EXISTS (
      SELECT 1
        FROM public.partner_account_transfer_items item
       WHERE item.transfer_id = OLD.id
         AND item.action = 'manual_review'
    ) THEN
      RAISE EXCEPTION 'Applied transfer cannot contain a manual-review item';
    END IF;
    SELECT account_revision, lifecycle_version, auth_generation, transfer_in_progress
      INTO source_profile
      FROM public.partner_profiles
     WHERE id = OLD.source_user_id
     FOR SHARE;
    SELECT account_revision, lifecycle_version, auth_generation
      INTO destination_profile
      FROM public.partner_profiles
     WHERE id = OLD.destination_user_id
     FOR SHARE;
    IF NEW.post_digest IS NULL OR NEW.applied_at IS NULL
       OR OLD.post_digest IS NOT NULL OR OLD.applied_at IS NOT NULL
       OR OLD.applied_source_account_revision IS NOT NULL
       OR OLD.applied_destination_account_revision IS NOT NULL
       OR OLD.applied_source_lifecycle_version IS NOT NULL
       OR OLD.applied_destination_lifecycle_version IS NOT NULL
       OR OLD.applied_source_auth_generation IS NOT NULL
       OR OLD.applied_destination_auth_generation IS NOT NULL
       OR source_profile.account_revision IS NULL
       OR destination_profile.account_revision IS NULL
       OR source_profile.transfer_in_progress IS DISTINCT FROM TRUE
       OR NEW.applied_source_account_revision IS DISTINCT FROM source_profile.account_revision
       OR NEW.applied_destination_account_revision IS DISTINCT FROM destination_profile.account_revision
       OR NEW.applied_source_lifecycle_version IS DISTINCT FROM source_profile.lifecycle_version
       OR NEW.applied_destination_lifecycle_version IS DISTINCT FROM destination_profile.lifecycle_version
       OR NEW.applied_source_auth_generation IS DISTINCT FROM source_profile.auth_generation
       OR NEW.applied_destination_auth_generation IS DISTINCT FROM destination_profile.auth_generation THEN
      RAISE EXCEPTION 'Applied transfer requires current post-mutation account revisions';
    END IF;
    IF EXISTS (
      SELECT 1
        FROM public.partner_account_transfer_items item
       WHERE item.transfer_id = OLD.id
         AND NOT EXISTS (
           SELECT 1
             FROM partner_internal.account_transfer_journal journal
            WHERE journal.transaction_id = partner_internal.transfer_transaction_id()
              AND journal.transfer_id = item.transfer_id
              AND journal.item_key = item.item_key
              AND journal.phase = 'apply'
         )
    ) THEN
      RAISE EXCEPTION 'Account transfer apply journal is incomplete';
    END IF;
    IF EXISTS (
      SELECT 1
        FROM public.partner_account_transfer_items item
       WHERE item.transfer_id = OLD.id
         AND item.action IN ('move', 'merge', 'end')
         AND NOT EXISTS (
           SELECT 1
             FROM partner_internal.account_transfer_before_values snapshot
            WHERE snapshot.transfer_id = item.transfer_id
              AND snapshot.item_key = item.item_key
              AND snapshot.preview_revision = item.preview_revision
         )
    ) THEN
      RAISE EXCEPTION 'Account transfer before-values are incomplete';
    END IF;
    IF NOT EXISTS (
      SELECT 1
        FROM public.partner_account_transfer_redirects redirect
       WHERE redirect.transfer_id = OLD.id
         AND redirect.event_type = 'created'
         AND redirect.event_sequence = 1
         AND redirect.source_user_id = OLD.source_user_id
         AND redirect.destination_user_id = OLD.destination_user_id
         AND redirect.source_account_revision = OLD.source_account_revision
         AND redirect.destination_account_revision = OLD.destination_account_revision
    ) THEN
      RAISE EXCEPTION 'Account transfer redirect history is incomplete';
    END IF;
  ELSIF NEW.state = 'reversed' THEN
    SELECT account_revision, lifecycle_version, auth_generation, transfer_in_progress
      INTO source_profile
      FROM public.partner_profiles
     WHERE id = OLD.source_user_id
     FOR SHARE;
    SELECT account_revision, lifecycle_version, auth_generation
      INTO destination_profile
      FROM public.partner_profiles
     WHERE id = OLD.destination_user_id
     FOR SHARE;
    IF NEW.post_digest IS DISTINCT FROM OLD.post_digest
       OR NEW.applied_at IS DISTINCT FROM OLD.applied_at
       OR NEW.applied_source_account_revision IS DISTINCT FROM OLD.applied_source_account_revision
       OR NEW.applied_destination_account_revision IS DISTINCT FROM OLD.applied_destination_account_revision
       OR NEW.applied_source_lifecycle_version IS DISTINCT FROM OLD.applied_source_lifecycle_version
       OR NEW.applied_destination_lifecycle_version IS DISTINCT FROM OLD.applied_destination_lifecycle_version
       OR NEW.applied_source_auth_generation IS DISTINCT FROM OLD.applied_source_auth_generation
       OR NEW.applied_destination_auth_generation IS DISTINCT FROM OLD.applied_destination_auth_generation
       OR NEW.reversed_at IS NULL
       OR source_profile.account_revision IS DISTINCT FROM OLD.applied_source_account_revision
       OR destination_profile.account_revision IS DISTINCT FROM OLD.applied_destination_account_revision
       OR source_profile.transfer_in_progress IS DISTINCT FROM TRUE
       OR source_profile.lifecycle_version IS DISTINCT FROM OLD.applied_source_lifecycle_version
       OR destination_profile.lifecycle_version IS DISTINCT FROM OLD.applied_destination_lifecycle_version
       OR source_profile.auth_generation IS DISTINCT FROM OLD.applied_source_auth_generation
       OR destination_profile.auth_generation IS DISTINCT FROM OLD.applied_destination_auth_generation THEN
      RAISE EXCEPTION 'Reversal requires the exact post-apply account revisions';
    END IF;
    IF NOT EXISTS (
      SELECT 1
        FROM partner_internal.account_transfer_journal journal
       WHERE journal.transaction_id = partner_internal.transfer_transaction_id()
         AND journal.transfer_id = OLD.id
         AND journal.phase = 'reverse'
    ) OR EXISTS (
      SELECT 1
        FROM public.partner_account_transfer_items item
       WHERE item.transfer_id = OLD.id
         AND NOT EXISTS (
           SELECT 1
             FROM partner_internal.account_transfer_journal journal
            WHERE journal.transaction_id = partner_internal.transfer_transaction_id()
              AND journal.transfer_id = item.transfer_id
              AND journal.item_key = item.item_key
              AND journal.phase = 'reverse'
         )
    ) THEN
      RAISE EXCEPTION 'Account transfer reverse journal is incomplete';
    END IF;
    IF NOT EXISTS (
      SELECT 1
        FROM public.partner_account_transfer_redirects redirect
       WHERE redirect.transfer_id = OLD.id
         AND redirect.event_type = 'reversed'
         AND redirect.event_sequence > 1
         AND redirect.previous_event_id IS NOT NULL
         AND redirect.source_user_id = OLD.source_user_id
         AND redirect.destination_user_id = OLD.destination_user_id
         AND redirect.source_account_revision = OLD.applied_source_account_revision
         AND redirect.destination_account_revision = OLD.applied_destination_account_revision
    ) THEN
      RAISE EXCEPTION 'Account transfer redirect history is incomplete';
    END IF;
  ELSE
    IF NEW.post_digest IS DISTINCT FROM OLD.post_digest
       OR NEW.applied_at IS DISTINCT FROM OLD.applied_at
       OR NEW.applied_source_account_revision IS DISTINCT FROM OLD.applied_source_account_revision
       OR NEW.applied_destination_account_revision IS DISTINCT FROM OLD.applied_destination_account_revision
       OR NEW.applied_source_lifecycle_version IS DISTINCT FROM OLD.applied_source_lifecycle_version
       OR NEW.applied_destination_lifecycle_version IS DISTINCT FROM OLD.applied_destination_lifecycle_version
       OR NEW.applied_source_auth_generation IS DISTINCT FROM OLD.applied_source_auth_generation
       OR NEW.applied_destination_auth_generation IS DISTINCT FROM OLD.applied_destination_auth_generation
       OR NEW.reversed_at IS DISTINCT FROM OLD.reversed_at THEN
      RAISE EXCEPTION 'Transfer post evidence is immutable';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_partner_account_transfer_guard ON partner_account_transfers;
CREATE TRIGGER trg_partner_account_transfer_guard
BEFORE INSERT OR UPDATE OR DELETE ON partner_account_transfers
FOR EACH ROW EXECUTE FUNCTION public.partner_account_transfer_guard();

-- Reversal snapshots are intentionally narrow. Every reversible field must be
-- named here, so a future table or column cannot become replayable by default.
CREATE OR REPLACE FUNCTION partner_internal.transfer_target_is_reversible(
  p_table_name TEXT,
  p_column_name TEXT
)
RETURNS BOOLEAN
LANGUAGE SQL
IMMUTABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT (p_table_name, p_column_name) IN (
    ('partner_profiles', 'display_name'),
    ('partner_profiles', 'member_title'),
    ('partner_profiles', 'login_name_normalized'),
    ('partner_assignment_members', 'user_id'),
    ('partner_availability', 'user_id'),
    ('partner_identities', 'user_id'),
    ('partner_memberships', 'user_id'),
    ('partner_roster_placements', 'user_id'),
    ('partner_availability_week_revisions', 'user_id'),
    ('partner_availability_template_confirmations', 'user_id'),
    ('partner_availability_template_revisions', 'user_id'),
    ('partner_availability_templates', 'user_id'),
    ('partner_member_location_favorites', 'user_id'),
    ('partner_member_region_favorites', 'user_id'),
    ('partner_assignment_report_members', 'user_id'),
    ('partner_availability_preferences', 'user_id'),
    ('worship_accommodations', 'subject_user_id'),
    ('worship_department_memberships', 'user_id'),
    ('worship_roster_entries', 'user_id'),
    ('worship_song_plan_visibility', 'user_id'),
    ('partner_leader_appointments', 'user_id'),
    ('partner_scoped_role_appointments', 'user_id'),
    ('partner_global_role_appointments', 'user_id'),
    ('partner_phone_identities', 'user_id'),
    ('partner_module_grants', 'user_id'),
    ('rooms_coordinator_appointments', 'user_id'),
    ('worship_song_presiders', 'user_id'),
    ('worship_song_setlists', 'presider_user_id'),
    ('worship_member_preferences', 'user_id')
  );
$$;

CREATE OR REPLACE FUNCTION partner_account_transfer_item_guard()
RETURNS TRIGGER
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  transfer RECORD;
BEGIN
  IF TG_OP <> 'INSERT' THEN
    RAISE EXCEPTION 'Account transfer item history is append-only';
  END IF;
  SELECT state, preview_revision
    INTO transfer
    FROM public.partner_account_transfers
   WHERE id = NEW.transfer_id
   FOR SHARE;
  IF NOT FOUND
     OR NEW.preview_revision IS DISTINCT FROM transfer.preview_revision
     OR transfer.state <> 'previewed'
     OR NOT partner_internal.transfer_context_matches(NEW.transfer_id, 'preview') THEN
    RAISE EXCEPTION 'Transfer items require their transaction context and preview match';
  END IF;
  IF NEW.action IN ('move', 'merge', 'end')
     AND NOT partner_internal.transfer_target_is_reversible(NEW.table_name, NEW.column_name) THEN
    RAISE EXCEPTION 'Transfer item target is not an allowlisted reversible pair';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_partner_account_transfer_item_guard
  ON partner_account_transfer_items;
CREATE TRIGGER trg_partner_account_transfer_item_guard
BEFORE INSERT OR UPDATE OR DELETE ON partner_account_transfer_items
FOR EACH ROW EXECUTE FUNCTION public.partner_account_transfer_item_guard();

CREATE OR REPLACE FUNCTION partner_account_transfer_redirect_guard()
RETURNS TRIGGER
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  transfer RECORD;
  prior RECORD;
  context RECORD;
BEGIN
  IF TG_OP <> 'INSERT' THEN
    RAISE EXCEPTION 'Account transfer redirect history is informational and immutable';
  END IF;
  SELECT source_user_id, destination_user_id, state,
         source_account_revision, destination_account_revision
    INTO transfer
    FROM public.partner_account_transfers
   WHERE id = NEW.transfer_id
   FOR SHARE;
  IF NOT FOUND
     OR NEW.source_user_id IS DISTINCT FROM transfer.source_user_id
     OR NEW.destination_user_id IS DISTINCT FROM transfer.destination_user_id THEN
    RAISE EXCEPTION 'Transfer redirect identities do not match the transfer';
  END IF;
  SELECT phase, locked_source_account_revision, locked_destination_account_revision
    INTO context
    FROM partner_internal.account_transfer_contexts
   WHERE transaction_id = partner_internal.transfer_transaction_id()
     AND transfer_id = NEW.transfer_id;
  IF context.phase IS NULL
     OR NEW.source_account_revision IS DISTINCT FROM context.locked_source_account_revision
     OR NEW.destination_account_revision IS DISTINCT FROM context.locked_destination_account_revision THEN
    RAISE EXCEPTION 'Transfer redirect revisions do not match its locked context';
  END IF;
  IF NEW.event_type = 'created' THEN
    IF context.phase <> 'apply' OR transfer.state NOT IN ('previewed', 'applying')
       OR NEW.event_sequence <> 1 OR NEW.previous_event_id IS NOT NULL THEN
      RAISE EXCEPTION 'Redirect creation requires the apply phase and first event';
    END IF;
    IF NEW.source_account_revision IS DISTINCT FROM transfer.source_account_revision
       OR NEW.destination_account_revision IS DISTINCT FROM transfer.destination_account_revision THEN
      RAISE EXCEPTION 'Initial redirect revisions do not match the preview';
    END IF;
  ELSE
    IF context.phase <> 'reverse' OR transfer.state <> 'applied' OR NEW.event_sequence <= 1
       OR NEW.previous_event_id IS NULL THEN
      RAISE EXCEPTION 'Redirect reversal requires the reverse phase and applied transfer';
    END IF;
    SELECT event_sequence, event_type, source_user_id, destination_user_id,
           source_account_revision, destination_account_revision
      INTO prior
      FROM public.partner_account_transfer_redirects
     WHERE id = NEW.previous_event_id
       AND transfer_id = NEW.transfer_id
     FOR SHARE;
    IF NOT FOUND
       OR prior.event_type <> 'created'
       OR prior.event_sequence + 1 <> NEW.event_sequence
       OR prior.source_user_id IS DISTINCT FROM NEW.source_user_id
       OR prior.destination_user_id IS DISTINCT FROM NEW.destination_user_id THEN
      RAISE EXCEPTION 'Redirect reversal does not continue its immutable event history';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_partner_account_transfer_redirect_guard
  ON partner_account_transfer_redirects;
CREATE TRIGGER trg_partner_account_transfer_redirect_guard
BEFORE INSERT OR UPDATE OR DELETE ON partner_account_transfer_redirects
FOR EACH ROW EXECUTE FUNCTION public.partner_account_transfer_redirect_guard();

CREATE OR REPLACE FUNCTION partner_internal.account_transfer_journal_guard()
RETURNS TRIGGER
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  transfer RECORD;
  item RECORD;
  context RECORD;
BEGIN
  IF TG_OP <> 'INSERT' THEN
    RAISE EXCEPTION 'Account transfer journal history is append-only';
  END IF;
  IF NEW.transaction_id <> partner_internal.transfer_transaction_id() THEN
    RAISE EXCEPTION 'Transfer journal requires its current transaction context';
  END IF;
  SELECT state, preview_revision
    INTO transfer
    FROM public.partner_account_transfers
   WHERE id = NEW.transfer_id
   FOR SHARE;
  SELECT ordinal, action, preview_revision, before_digest, after_digest,
         table_name, row_id, column_name
    INTO item
    FROM public.partner_account_transfer_items
   WHERE transfer_id = NEW.transfer_id
     AND item_key = NEW.item_key
   FOR SHARE;
  SELECT phase
    INTO context
    FROM partner_internal.account_transfer_contexts
   WHERE transaction_id = partner_internal.transfer_transaction_id()
     AND transfer_id = NEW.transfer_id;
  IF NOT FOUND
     OR transfer.state IS NULL
     OR NEW.preview_revision IS DISTINCT FROM transfer.preview_revision
     OR item.ordinal IS NULL
     OR NEW.ordinal IS DISTINCT FROM item.ordinal
     OR NEW.action IS DISTINCT FROM item.action
     OR NEW.preview_revision IS DISTINCT FROM item.preview_revision
     OR NEW.before_digest IS DISTINCT FROM item.before_digest
     OR NEW.after_digest IS DISTINCT FROM item.after_digest
     OR NEW.table_name IS DISTINCT FROM item.table_name
     OR NEW.row_id IS DISTINCT FROM item.row_id
     OR NEW.column_name IS DISTINCT FROM item.column_name
     OR (NEW.action IN ('move', 'merge', 'end')
         AND NOT partner_internal.transfer_target_is_reversible(NEW.table_name, NEW.column_name))
     OR (NEW.phase = 'apply' AND (context.phase <> 'apply' OR transfer.state NOT IN ('previewed', 'applying')))
     OR (NEW.phase = 'reverse' AND (context.phase <> 'reverse' OR transfer.state <> 'applied')) THEN
    RAISE EXCEPTION 'Transfer journal does not match its context, preview item, or action';
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION partner_internal.account_transfer_before_value_guard()
RETURNS TRIGGER
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  item RECORD;
BEGIN
  IF TG_OP <> 'INSERT' THEN
    RAISE EXCEPTION 'Account transfer before-values are append-only';
  END IF;
  SELECT action, preview_revision, before_digest, table_name, row_id, column_name
    INTO item
    FROM public.partner_account_transfer_items
   WHERE transfer_id = NEW.transfer_id
     AND item_key = NEW.item_key
   FOR SHARE;
  IF NOT FOUND
     OR item.action NOT IN ('move', 'merge', 'end')
     OR NEW.action IS DISTINCT FROM item.action
     OR NEW.preview_revision IS DISTINCT FROM item.preview_revision
     OR item.before_digest IS NULL
     OR NEW.value_digest IS DISTINCT FROM item.before_digest
     OR NEW.table_name IS DISTINCT FROM item.table_name
     OR NEW.row_id IS DISTINCT FROM item.row_id
     OR NEW.column_name IS DISTINCT FROM item.column_name
     OR NOT partner_internal.transfer_target_is_reversible(NEW.table_name, NEW.column_name)
     OR NOT (
       partner_internal.transfer_context_matches(NEW.transfer_id, 'preview')
       OR partner_internal.transfer_context_matches(NEW.transfer_id, 'apply')
     ) THEN
    RAISE EXCEPTION 'Before-value snapshot is not bound to a reversible preview item or digest';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_partner_account_transfer_before_value_guard
  ON partner_internal.account_transfer_before_values;
CREATE TRIGGER trg_partner_account_transfer_before_value_guard
BEFORE INSERT OR UPDATE OR DELETE ON partner_internal.account_transfer_before_values
FOR EACH ROW EXECUTE FUNCTION partner_internal.account_transfer_before_value_guard();

DROP TRIGGER IF EXISTS trg_partner_account_transfer_journal_guard
  ON partner_internal.account_transfer_journal;
CREATE TRIGGER trg_partner_account_transfer_journal_guard
BEFORE INSERT OR UPDATE OR DELETE ON partner_internal.account_transfer_journal
FOR EACH ROW EXECUTE FUNCTION partner_internal.account_transfer_journal_guard();

REVOKE ALL ON FUNCTION partner_internal.transfer_transaction_id() FROM PUBLIC;
REVOKE ALL ON FUNCTION partner_internal.account_transfer_context_guard() FROM PUBLIC;
REVOKE ALL ON FUNCTION partner_internal.transfer_context_matches(TEXT, TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION partner_internal.transfer_context_phase(TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION partner_internal.transfer_source_is_frozen(TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION partner_internal.assert_transfer_source_writable(TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION partner_internal.transfer_context_allows_source(TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION partner_internal.freeze_transfer_source(TEXT, TEXT, TEXT, BIGINT) FROM PUBLIC;
REVOKE ALL ON FUNCTION partner_internal.account_transfer_source_write_guard() FROM PUBLIC;
REVOKE ALL ON FUNCTION partner_internal.transfer_target_is_reversible(TEXT, TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.partner_account_transfer_guard() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.partner_account_transfer_item_guard() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.partner_account_transfer_redirect_guard() FROM PUBLIC;
REVOKE ALL ON FUNCTION partner_internal.account_transfer_journal_guard() FROM PUBLIC;
REVOKE ALL ON FUNCTION partner_internal.account_transfer_before_value_guard() FROM PUBLIC;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON TABLE partner_account_transfers,
      partner_account_transfer_items, partner_account_transfer_redirects FROM anon;
    REVOKE ALL ON TABLE partner_internal.account_transfer_contexts,
      partner_internal.account_transfer_journal,
      partner_internal.account_transfer_before_values FROM anon;
    REVOKE ALL ON FUNCTION partner_internal.transfer_transaction_id() FROM anon;
    REVOKE ALL ON FUNCTION partner_internal.account_transfer_context_guard() FROM anon;
    REVOKE ALL ON FUNCTION partner_internal.transfer_context_matches(TEXT, TEXT) FROM anon;
    REVOKE ALL ON FUNCTION partner_internal.transfer_context_phase(TEXT) FROM anon;
    REVOKE ALL ON FUNCTION partner_internal.transfer_source_is_frozen(TEXT) FROM anon;
    REVOKE ALL ON FUNCTION partner_internal.assert_transfer_source_writable(TEXT) FROM anon;
    REVOKE ALL ON FUNCTION partner_internal.transfer_context_allows_source(TEXT) FROM anon;
    REVOKE ALL ON FUNCTION partner_internal.freeze_transfer_source(TEXT, TEXT, TEXT, BIGINT) FROM anon;
    REVOKE ALL ON FUNCTION partner_internal.account_transfer_source_write_guard() FROM anon;
    REVOKE ALL ON FUNCTION partner_internal.transfer_target_is_reversible(TEXT, TEXT) FROM anon;
    REVOKE ALL ON FUNCTION public.partner_account_transfer_guard() FROM anon;
    REVOKE ALL ON FUNCTION public.partner_account_transfer_item_guard() FROM anon;
    REVOKE ALL ON FUNCTION public.partner_account_transfer_redirect_guard() FROM anon;
    REVOKE ALL ON FUNCTION partner_internal.account_transfer_journal_guard() FROM anon;
    REVOKE ALL ON FUNCTION partner_internal.account_transfer_before_value_guard() FROM anon;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    REVOKE ALL ON TABLE partner_account_transfers,
      partner_account_transfer_items, partner_account_transfer_redirects FROM authenticated;
    REVOKE ALL ON TABLE partner_internal.account_transfer_contexts,
      partner_internal.account_transfer_journal,
      partner_internal.account_transfer_before_values FROM authenticated;
    REVOKE ALL ON FUNCTION partner_internal.transfer_transaction_id() FROM authenticated;
    REVOKE ALL ON FUNCTION partner_internal.account_transfer_context_guard() FROM authenticated;
    REVOKE ALL ON FUNCTION partner_internal.transfer_context_matches(TEXT, TEXT) FROM authenticated;
    REVOKE ALL ON FUNCTION partner_internal.transfer_context_phase(TEXT) FROM authenticated;
    REVOKE ALL ON FUNCTION partner_internal.transfer_source_is_frozen(TEXT) FROM authenticated;
    REVOKE ALL ON FUNCTION partner_internal.assert_transfer_source_writable(TEXT) FROM authenticated;
    REVOKE ALL ON FUNCTION partner_internal.transfer_context_allows_source(TEXT) FROM authenticated;
    REVOKE ALL ON FUNCTION partner_internal.freeze_transfer_source(TEXT, TEXT, TEXT, BIGINT) FROM authenticated;
    REVOKE ALL ON FUNCTION partner_internal.account_transfer_source_write_guard() FROM authenticated;
    REVOKE ALL ON FUNCTION partner_internal.transfer_target_is_reversible(TEXT, TEXT) FROM authenticated;
    REVOKE ALL ON FUNCTION public.partner_account_transfer_guard() FROM authenticated;
    REVOKE ALL ON FUNCTION public.partner_account_transfer_item_guard() FROM authenticated;
    REVOKE ALL ON FUNCTION public.partner_account_transfer_redirect_guard() FROM authenticated;
    REVOKE ALL ON FUNCTION partner_internal.account_transfer_journal_guard() FROM authenticated;
    REVOKE ALL ON FUNCTION partner_internal.account_transfer_before_value_guard() FROM authenticated;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
    REVOKE ALL ON TABLE partner_account_transfers,
      partner_account_transfer_items, partner_account_transfer_redirects FROM service_role;
    REVOKE ALL ON TABLE partner_internal.account_transfer_contexts,
      partner_internal.account_transfer_journal,
      partner_internal.account_transfer_before_values FROM service_role;
    REVOKE ALL ON FUNCTION partner_internal.transfer_transaction_id() FROM service_role;
    REVOKE ALL ON FUNCTION partner_internal.account_transfer_context_guard() FROM service_role;
    REVOKE ALL ON FUNCTION partner_internal.transfer_context_matches(TEXT, TEXT) FROM service_role;
    REVOKE ALL ON FUNCTION partner_internal.transfer_context_phase(TEXT) FROM service_role;
    REVOKE ALL ON FUNCTION partner_internal.transfer_source_is_frozen(TEXT) FROM service_role;
    REVOKE ALL ON FUNCTION partner_internal.assert_transfer_source_writable(TEXT) FROM service_role;
    REVOKE ALL ON FUNCTION partner_internal.transfer_context_allows_source(TEXT) FROM service_role;
    REVOKE ALL ON FUNCTION partner_internal.freeze_transfer_source(TEXT, TEXT, TEXT, BIGINT) FROM service_role;
    REVOKE ALL ON FUNCTION partner_internal.account_transfer_source_write_guard() FROM service_role;
    GRANT USAGE ON SCHEMA partner_internal TO service_role;
    GRANT EXECUTE ON FUNCTION partner_internal.freeze_transfer_source(TEXT, TEXT, TEXT, BIGINT) TO service_role;
    REVOKE ALL ON FUNCTION partner_internal.transfer_target_is_reversible(TEXT, TEXT) FROM service_role;
    REVOKE ALL ON FUNCTION public.partner_account_transfer_guard() FROM service_role;
    REVOKE ALL ON FUNCTION public.partner_account_transfer_item_guard() FROM service_role;
    REVOKE ALL ON FUNCTION public.partner_account_transfer_redirect_guard() FROM service_role;
    REVOKE ALL ON FUNCTION partner_internal.account_transfer_journal_guard() FROM service_role;
    REVOKE ALL ON FUNCTION partner_internal.account_transfer_before_value_guard() FROM service_role;
  END IF;
END
$$;

-- Transaction-scoped witness for the one profile update that establishes the
-- source freeze. It is inserted and consumed by freeze_transfer_source, so a
-- caller cannot forge transfer_in_progress through a direct profile UPDATE.
-- Keep this private additive table at the end of the migration. The account
-- transfer inventory is a reviewed source-line manifest for public carriers,
-- and this internal witness is intentionally not a carrier.
CREATE TABLE IF NOT EXISTS partner_internal.account_transfer_freeze_intents (
  transaction_id TEXT PRIMARY KEY,
  key_a TEXT NOT NULL,
  key_b TEXT NOT NULL,
  key_c TEXT NOT NULL,
  consumed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

ALTER TABLE partner_internal.account_transfer_freeze_intents ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE partner_internal.account_transfer_freeze_intents FROM PUBLIC;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON TABLE partner_internal.account_transfer_freeze_intents FROM anon;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    REVOKE ALL ON TABLE partner_internal.account_transfer_freeze_intents FROM authenticated;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
    REVOKE ALL ON TABLE partner_internal.account_transfer_freeze_intents FROM service_role;
  END IF;
END
$$;

INSERT INTO partner_schema_migrations(version, applied_at)
VALUES (1045, CURRENT_TIMESTAMP::TEXT)
ON CONFLICT (version) DO NOTHING;

COMMIT;
