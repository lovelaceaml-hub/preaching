-- Partner Scheduling migration 008
-- Stores a leader-only label for manually shared, placement-scoped invitations.

BEGIN;

ALTER TABLE partner_invitations
  ADD COLUMN IF NOT EXISTS recipient_label TEXT;

ALTER TABLE partner_invitations
  DROP CONSTRAINT IF EXISTS partner_invitations_recipient_label_length;

ALTER TABLE partner_invitations
  ADD CONSTRAINT partner_invitations_recipient_label_length
  CHECK (
    recipient_label IS NULL
    OR char_length(btrim(recipient_label)) BETWEEN 2 AND 80
  );

INSERT INTO partner_schema_migrations(version, applied_at)
VALUES (1008, CURRENT_TIMESTAMP::TEXT)
ON CONFLICT (version) DO NOTHING;

COMMIT;
