# LoopForge Knowledge Connector and MCP Architecture

> This document is written strictly from the current repository source (Go backend, SQL migrations, native console and chatbot frontend), which is its only source of truth.

---

## 1. Architecture overview

LoopForge uses a **user-level knowledge connector** architecture and supports six built-in connector types:
- **Four native read-only REST connectors** (`domain.IsNativeRESTConnectorType`; all expose the same four read-only tools: `list_knowledge_bases`, `search_knowledge`, `list_documents`, `read_document`):
  - `obsidian`: integrates with the Obsidian Local REST API
  - `notion`: integrates with the Notion API (`2026-03-11`, with block-to-Markdown conversion)
  - `siyuan`: integrates with the local SiYuan kernel (`:6806`)
  - `feishu`: integrates with a Feishu self-built enterprise app (Wiki spaces and cloud docs; caches and renews `tenant_access_token` automatically)
- **`weknora` connector**: integrates with an external or locally deployed WeKnora instance (`/api/v1/*`, `X-API-Key` authentication; also mapped to the four standard read-only tools above)
- **`mcp` generic connector**: integrates with any knowledge service that speaks Streamable HTTP MCP (supports `none` / `bearer` / `headers` / `oauth` authentication)

---

## 2. Module topology and core source paths

| Layer | Source path | Core responsibility |
|---|---|---|
| **Domain** | `internal/domain/knowledge.go`, `internal/domain/knowledge_ref.go` | Defines the connector type enum (`obsidian`/`notion`/`siyuan`/`feishu`/`weknora`/`mcp`), `KnowledgeConnector`, `KnowledgeRef` (`connectorId` / `mode` / `sources`), the five-state `KnowledgeRead`, and parsing of the `[[knowledge:<id>]]` reference marker. |
| **Knowledge foundation** | `internal/knowledge/service.go`, `service_oauth.go`, `crypto.go` | User-level connector CRUD, connectivity probing (`CheckConnector`), AES-GCM credential encryption, OAuth 2.0 (PKCE / DCR / state validation / automatic refresh), and usage statistics. |
| **Native and MCP connectors** | `internal/knowledge/connector_{common,obsidian,notion,siyuan,feishu,weknora,mcp}.go` | Shared SSRF-protected dialer, adapters for the four-tool standard contract, MCP Streamable HTTP client pool (isolated by `OwnerUserID + ConnectorID`), write-tool detection, and rate-limit retries. |
| **Executor and evidence backfill** | `internal/knowledge/executor.go`, `tool_adapter.go`, `evidence.go` | `ExecuteReferenceToolWithHistory`, `BuildCatalogXML` (the `<bound_knowledge_bases>` L0 catalog), and the four-level evidence backfill chain `enrichReadEvidences`. |
| **Engine & Runtime** | `internal/engine/assets.go`, `node_execute.go`, `internal/runtime/platform_mcp.go` | Resolves the role-level `KnowledgeBase` switch and the node-level `KnowledgeRefs` of a LOOP, issues short-lived read-only proxy tokens (`afkb1.`), and, once a node completes, runs `MarkKnowledgeReadCited` and persists `UsageCounter.MarkCited`. |
| **HTTP API** | `internal/httpapi/knowledge.go`, `knowledge_oauth.go`, `knowledge_proxy.go`, `agent_tool_mcp.go` | `/api/knowledge/*` connector and usage endpoints, OAuth authorization and callback (CSRF protection via the `knowledge_oauth_state` cookie), the strictly read-only MCP proxy at `/runners/knowledge/mcp`, and the human-approval gate for assistant write tools. |
| **Repo & Migrations** | `internal/repo/knowledge.go`, `knowledge_usage.go`, `migrations/047~049_*.sql` | Persistence for `knowledge_connectors`, `knowledge_connector_usage_counts`, `knowledge_document_usage_counts`, and `knowledge_usage_events`. |
| **Web & Chatbot** | `web/app/knowledge.js`, `web/app/knowledge-refs.js`, `chatbot/src/KnowledgeSources.jsx` | The native console's "My knowledge" page, the knowledge scope picker dialog, `[N]` citation badges in conversations, and the collapsible sources panel. |

---

## 3. Core security boundaries

1. **Credentials are never sent down and are stored encrypted**: connector `secret_ciphertext` and `oauth_token_ciphertext` are AES-GCM encrypted before they reach the database, and HTTP responses return only boolean flags (`secretConfigured` / `oauthConnected`). Changing the `endpoint` host, scheme, or port forces any stored credentials to be cleared.
2. **Strict multi-tenant isolation**: connectors, MCP client caches, tool caches, concurrency semaphores, and usage statistics are all isolated by `owner_user_id`. A conversation bound to a personal knowledge base never shares that personal connector context with other project members or non-members.
3. **SSRF and redirect protection**: every connector and `mcpclient` goes through one SSRF-protected dialer that validates the resolved target IP (blocking link-local and cloud metadata `169.254.0.0/16`, Alibaba Cloud metadata and CGNAT `100.64.0.0/10`, and so on) and restricts cross-origin redirects to prevent credential leaks.
4. **The LOOP proxy is strictly read-only**: `POST /runners/knowledge/mcp` exposes only read-only tools and validates the active `RunID + NodeID + Attempt`. In AI workspace conversations, MCP write tools are blocked by default and trigger human approval.

---

## 4. Backward-compatibility layer for the legacy platform knowledge base (Deprecated / TODO)

> **TODO(`knowledge-legacy-compat`)**: To avoid breaking existing callers and the upstream E2E suite, the repository still keeps the legacy platform-level single knowledge base (lightcloud kb) and its submission review queue API in a separate compatibility layer. All new integrations and features must be built on the **user-level knowledge connectors** described in sections 1-3; do not add new features to the compatibility layer.

- **Retained compatibility routes (14)**:
  - `GET/PUT /api/knowledge/settings`, `POST /api/knowledge/check`
  - `GET /api/knowledge/sources`, `POST /api/knowledge/search`, `GET /api/knowledge/document`
  - `GET /api/knowledge/candidates`
  - `GET/POST /api/knowledge/submissions`, `GET/PUT/DELETE /api/knowledge/submissions/:id`, `POST /api/knowledge/submissions/:id/{publish,reject}`
- **Isolated source files and tables**:
  - Source: `internal/domain/knowledge_legacy.go`, `internal/repo/knowledge_legacy.go`, `internal/repo/run_knowledge.go`, `internal/knowledge/legacy_compat.go`, `internal/httpapi/knowledge_legacy.go` (all carry a `TODO(knowledge-legacy-compat)` marker), plus the compatibility registration and write-permission guards in `internal/httpapi/server.go` and `project_write_access.go`.
  - Tables: `knowledge_settings` and `knowledge_submissions` from `migrations/002_knowledge_base.sql` (`migrations/047_knowledge_connectors.sql` explicitly keeps these tables rather than dropping them).
- **Decommissioning TODO list**:
  - [ ] Move the `tokenOwner()` helper in `e2e/lib/api.mjs` and the token probe in `e2e/api/64-auth-permissions.test.mjs` to a dedicated auth or connector endpoint, so they no longer borrow `POST /api/knowledge/submissions`.
  - [ ] Confirm there are no live callers and no dependency on the historical submission review queue, then migrate or retire the legacy route assertions in `internal/httpapi/assistant_personal_workspace_test.go` and `e2e/api/{00-smoke,50-platform,90-route-sweep}.test.mjs`.
  - [ ] Remove the leftover `/knowledge.js` include in `web/index.html` and the legacy `web/knowledge.js`.
  - [ ] Delete the `*_legacy*.go` / `run_knowledge.go` compatibility code and the matching route registrations, and plan archival of the historical tables if needed.
