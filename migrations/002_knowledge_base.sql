-- 002: baseline tables for the knowledge base integration (lightcloud kb)
--
-- Background: the sidebar Knowledge base module stores the platform-level
-- upstream connection (address, MCP token, per-project knowledge source scope)
-- and the entries waiting for human review before they are written back to
-- the knowledge base.
--
-- Notes:
-- - The gorm incremental migration (autoMigrateIncremental) also creates these
--   two tables; this script is for operators on read-only DDL accounts or in
--   environments that need them pre-created. It can be re-run.
-- - knowledge_settings.token is the upstream Bearer token, kept in its own
--   column; the payload never contains credentials.

CREATE TABLE IF NOT EXISTS knowledge_settings (
  id         VARCHAR(64) NOT NULL PRIMARY KEY,
  payload    JSON NULL,
  token      TEXT NULL,
  updated_at DATETIME(3) NULL
) DEFAULT CHARSET = utf8mb4 COLLATE = utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS knowledge_submissions (
  id          VARCHAR(64) NOT NULL PRIMARY KEY,
  project_id  VARCHAR(64) NULL,
  run_id      VARCHAR(64) NULL,
  artifact_id VARCHAR(64) NULL,
  status      VARCHAR(32) NULL,
  payload     JSON NULL,
  created_at  DATETIME(3) NULL,
  updated_at  DATETIME(3) NULL,
  KEY idx_knowledge_submissions_project (project_id),
  KEY idx_knowledge_submissions_run (run_id),
  KEY idx_knowledge_submissions_artifact (artifact_id),
  KEY idx_knowledge_submissions_status (status)
) DEFAULT CHARSET = utf8mb4 COLLATE = utf8mb4_unicode_ci;
