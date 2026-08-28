-- LV Zion Worship Duty: receive privacy-safe receipts from the Mac backup job.
-- Receipt identity is immutable. The only permitted update records one-time
-- consumption after the linked repair audit event has been inserted.

BEGIN;

CREATE TABLE IF NOT EXISTS worship_backup_receipts (
  run_id TEXT PRIMARY KEY
    CHECK (run_id ~ '^[A-Za-z0-9_-]{8,128}$'),
  format TEXT NOT NULL
    CHECK (format = 'lv-zion-backup-receipt'),
  version INTEGER NOT NULL
    CHECK (version = 1),
  source TEXT NOT NULL
    CHECK (source = 'supabase-preaching'),
  completed_at TIMESTAMPTZ NOT NULL,
  verified_at TIMESTAMPTZ NOT NULL,
  snapshot_table_count INTEGER NOT NULL
    CHECK (snapshot_table_count >= 0),
  snapshot_row_count INTEGER NOT NULL
    CHECK (snapshot_row_count >= 0),
  snapshot_skipped_count INTEGER NOT NULL
    CHECK (snapshot_skipped_count >= 0),
  encrypted_bytes BIGINT NOT NULL
    CHECK (encrypted_bytes > 0),
  encrypted_sha256 TEXT NOT NULL
    CHECK (encrypted_sha256 ~ '^[a-f0-9]{64}$'),
  offsite_verified BOOLEAN NOT NULL
    CHECK (offsite_verified = TRUE),
  offsite_encrypted_file_count INTEGER NOT NULL
    CHECK (offsite_encrypted_file_count > 0),
  received_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  consumed_at TIMESTAMPTZ,
  consumed_by_audit_id TEXT
    REFERENCES worship_audit_events(id),
  CHECK (verified_at >= completed_at),
  CHECK (
    (consumed_at IS NULL AND consumed_by_audit_id IS NULL)
    OR (consumed_at IS NOT NULL AND consumed_by_audit_id IS NOT NULL)
  )
);

CREATE INDEX IF NOT EXISTS idx_worship_backup_receipts_verified
  ON worship_backup_receipts(verified_at DESC, received_at DESC);

CREATE UNIQUE INDEX IF NOT EXISTS uniq_worship_backup_receipt_audit
  ON worship_backup_receipts(consumed_by_audit_id)
  WHERE consumed_by_audit_id IS NOT NULL;

CREATE OR REPLACE FUNCTION worship_reject_backup_receipt_mutation()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Worship backup receipts are append-only';
  END IF;

  IF OLD.run_id IS DISTINCT FROM NEW.run_id
    OR OLD.format IS DISTINCT FROM NEW.format
    OR OLD.version IS DISTINCT FROM NEW.version
    OR OLD.source IS DISTINCT FROM NEW.source
    OR OLD.completed_at IS DISTINCT FROM NEW.completed_at
    OR OLD.verified_at IS DISTINCT FROM NEW.verified_at
    OR OLD.snapshot_table_count IS DISTINCT FROM NEW.snapshot_table_count
    OR OLD.snapshot_row_count IS DISTINCT FROM NEW.snapshot_row_count
    OR OLD.snapshot_skipped_count IS DISTINCT FROM NEW.snapshot_skipped_count
    OR OLD.encrypted_bytes IS DISTINCT FROM NEW.encrypted_bytes
    OR OLD.encrypted_sha256 IS DISTINCT FROM NEW.encrypted_sha256
    OR OLD.offsite_verified IS DISTINCT FROM NEW.offsite_verified
    OR OLD.offsite_encrypted_file_count IS DISTINCT FROM NEW.offsite_encrypted_file_count
    OR OLD.received_at IS DISTINCT FROM NEW.received_at
    OR OLD.consumed_at IS NOT NULL
    OR OLD.consumed_by_audit_id IS NOT NULL
    OR NEW.consumed_at IS NULL
    OR NEW.consumed_by_audit_id IS NULL THEN
    RAISE EXCEPTION 'Worship backup receipt identity is append-only';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_worship_backup_receipt_append_only
  ON worship_backup_receipts;
CREATE TRIGGER trg_worship_backup_receipt_append_only
BEFORE UPDATE OR DELETE ON worship_backup_receipts
FOR EACH ROW EXECUTE FUNCTION worship_reject_backup_receipt_mutation();

ALTER TABLE worship_backup_receipts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE worship_backup_receipts FROM PUBLIC;
REVOKE ALL ON FUNCTION public.worship_reject_backup_receipt_mutation()
  FROM PUBLIC;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON TABLE worship_backup_receipts FROM anon;
    REVOKE ALL ON FUNCTION public.worship_reject_backup_receipt_mutation()
      FROM anon;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    REVOKE ALL ON TABLE worship_backup_receipts FROM authenticated;
    REVOKE ALL ON FUNCTION public.worship_reject_backup_receipt_mutation()
      FROM authenticated;
  END IF;
END
$$;

INSERT INTO partner_schema_migrations(version, applied_at)
VALUES (1042, CURRENT_TIMESTAMP::TEXT)
ON CONFLICT (version) DO NOTHING;

COMMIT;
