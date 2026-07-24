-- Partner Scheduling migration 009
-- Adds enough structured detail for a leader to approve a genuinely new place.

BEGIN;

ALTER TABLE partner_location_requests
  ADD COLUMN IF NOT EXISTS requested_address TEXT;

ALTER TABLE partner_location_requests
  DROP CONSTRAINT IF EXISTS partner_location_requests_requested_address_length;

ALTER TABLE partner_location_requests
  ADD CONSTRAINT partner_location_requests_requested_address_length
  CHECK (
    requested_address IS NULL
    OR char_length(btrim(requested_address)) BETWEEN 4 AND 200
  );

INSERT INTO partner_schema_migrations(version, applied_at)
VALUES (1009, CURRENT_TIMESTAMP::TEXT)
ON CONFLICT (version) DO NOTHING;

COMMIT;
