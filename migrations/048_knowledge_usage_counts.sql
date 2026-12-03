-- 048: usage count tables for knowledge bases and documents (knowledge_connector_usage_counts / knowledge_document_usage_counts)
--
-- Notes:
-- - Records, per user, how many times each knowledge base connector and
--   document was called by an Agent / model tool.
-- - Only real model tool calls (model_tool_call) are counted, not background
--   catalog probes (catalog_probe).
-- - The gorm incremental migration (autoMigrateIncremental) also creates these
--   tables; this script is for pre-creating them or for operators to run.

CREATE TABLE IF NOT EXISTS knowledge_connector_usage_counts (
  owner_user_id      BIGINT NOT NULL DEFAULT 0,
  connector_id       VARCHAR(64) NOT NULL,
  call_count         BIGINT NOT NULL DEFAULT 0,
  search_count       BIGINT NOT NULL DEFAULT 0,
  read_count         BIGINT NOT NULL DEFAULT 0,
  document_hit_count BIGINT NOT NULL DEFAULT 0,
  error_count        BIGINT NOT NULL DEFAULT 0,
  last_called_at     DATETIME(3) NULL,
  created_at         DATETIME(3) NULL,
  updated_at         DATETIME(3) NULL,
  PRIMARY KEY (owner_user_id, connector_id)
) DEFAULT CHARSET = utf8mb4 COLLATE = utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS knowledge_document_usage_counts (
  owner_user_id    BIGINT NOT NULL DEFAULT 0,
  connector_id     VARCHAR(64) NOT NULL,
  document_key     VARCHAR(255) NOT NULL,
  source_id        VARCHAR(191) NOT NULL DEFAULT '',
  source_name      VARCHAR(255) NOT NULL DEFAULT '',
  document_id      VARCHAR(512) NOT NULL DEFAULT '',
  title            VARCHAR(255) NOT NULL DEFAULT '',
  file_name        VARCHAR(255) NOT NULL DEFAULT '',
  call_count       BIGINT NOT NULL DEFAULT 0,
  search_hit_count BIGINT NOT NULL DEFAULT 0,
  read_count       BIGINT NOT NULL DEFAULT 0,
  last_called_at   DATETIME(3) NULL,
  created_at       DATETIME(3) NULL,
  updated_at       DATETIME(3) NULL,
  PRIMARY KEY (owner_user_id, connector_id, document_key),
  KEY idx_knowledge_doc_usage_owner_calls (owner_user_id, call_count)
) DEFAULT CHARSET = utf8mb4 COLLATE = utf8mb4_unicode_ci;
