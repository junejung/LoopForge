-- 047: personal read-only knowledge base connector table (knowledge_connectors)
--
-- Background: LoopForge no longer embeds or hosts a knowledge base backend
-- engine. Each user connects their own personal read-only knowledge base
-- connectors instead (such as WeKnora REST or a generic read-only knowledge
-- MCP), and conversations and LOOP runs strictly isolate references by the
-- current executor / asker.
--
-- Notes:
-- - The gorm incremental migration (autoMigrateIncremental) also creates this
--   table; this script is for pre-creating it or for operators to run.
-- - secret_enc holds the AES-256-GCM encrypted upstream credential JSON and is
--   never returned to the frontend.
-- - The legacy tables knowledge_settings / knowledge_submissions are kept; no
--   destructive drop.

CREATE TABLE IF NOT EXISTS knowledge_connectors (
  id            VARCHAR(64) NOT NULL PRIMARY KEY,
  owner_user_id BIGINT NOT NULL DEFAULT 0,
  name          VARCHAR(128) NOT NULL,
  type          VARCHAR(32) NOT NULL,
  endpoint      TEXT NOT NULL,
  config_json   JSON NULL,
  secret_enc    TEXT NULL,
  enabled       TINYINT(1) NOT NULL DEFAULT 1,
  created_at    DATETIME(3) NULL,
  updated_at    DATETIME(3) NULL,
  KEY idx_knowledge_connectors_owner (owner_user_id)
) DEFAULT CHARSET = utf8mb4 COLLATE = utf8mb4_unicode_ci;
