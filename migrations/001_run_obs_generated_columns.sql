-- 001: MySQL generated-column baseline for the run observability tables
--
-- Background: run_telemetry / run_logs store the whole event body as a JSON
-- payload, but the run-detail telemetry filter (adapterSQLFilter in
-- internal/repo/runs.go) and the analytics coverage aggregation
-- (queryAnalyticsCoverage in internal/repo/analytics.go) reference the
-- generated columns adapter / level directly on MySQL. They used to be created
-- by migrations/schema.sql, which ran automatically at startup; after the
-- 2026-09 cleanup (migrations moved off the startup path) the baseline has to
-- be applied by hand, hence this script.
--
-- Notes:
-- - MySQL only; sqlite and in-memory tests fall back to in-code JSON parsing
--   (the isMySQL() branch).
-- - Adding a STORED generated column to a large table rebuilds the table, so
--   pick a maintenance window.
-- - MySQL 8.0 has no ADD COLUMN IF NOT EXISTS, so this script cannot be re-run;
--   check information_schema.columns first to confirm the columns are missing.
-- - gorm AutoMigrate does not know about this script: run it after the database
--   exists; AutoMigrate never drops existing generated columns.

ALTER TABLE run_telemetry
  ADD COLUMN adapter VARCHAR(255)
    GENERATED ALWAYS AS (COALESCE(NULLIF(JSON_UNQUOTE(JSON_EXTRACT(payload, '$.source.adapter')), ''), 'unknown')) STORED,
  ADD KEY idx_run_telemetry_run_adapter (run_id, adapter);

ALTER TABLE run_logs
  ADD COLUMN level VARCHAR(32)
    GENERATED ALWAYS AS (COALESCE(NULLIF(JSON_UNQUOTE(JSON_EXTRACT(payload, '$.level')), ''), 'info')) STORED,
  ADD KEY idx_run_logs_run_level (run_id, level);
