-- LV Zion migration 034 — route Worship support without exposing private scope.
BEGIN;

ALTER TABLE partner_support_requests
  ADD COLUMN IF NOT EXISTS module_context TEXT NOT NULL DEFAULT 'partner'
    CHECK (module_context IN ('partner', 'worship')),
  ADD COLUMN IF NOT EXISTS worship_report_scope TEXT
    CHECK (worship_report_scope IN ('scheduling_ui', 'account_privacy_security')),
  ADD COLUMN IF NOT EXISTS worship_department_ids TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];

ALTER TABLE partner_support_requests
  DROP CONSTRAINT IF EXISTS partner_support_worship_context_check,
  ADD CONSTRAINT partner_support_worship_context_check CHECK (
    (module_context = 'partner' AND worship_report_scope IS NULL
      AND cardinality(worship_department_ids) = 0)
    OR
    (module_context = 'worship' AND worship_report_scope IS NOT NULL
      AND (
        worship_report_scope = 'account_privacy_security'
        OR cardinality(worship_department_ids) > 0
      ))
  );

CREATE INDEX IF NOT EXISTS idx_partner_support_worship_scope
  ON partner_support_requests(module_context, worship_report_scope, status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_partner_support_worship_departments
  ON partner_support_requests USING GIN(worship_department_ids)
  WHERE module_context = 'worship' AND worship_report_scope = 'scheduling_ui';

INSERT INTO partner_schema_migrations(version, applied_at)
VALUES (1034, CURRENT_TIMESTAMP::TEXT)
ON CONFLICT (version) DO NOTHING;

COMMIT;
