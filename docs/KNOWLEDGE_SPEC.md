# LoopForge Knowledge Connector and MCP Engineering Spec

> **Purpose**: This spec defines the engineering contract for LoopForge personal and team knowledge connectors, the runtime read-only MCP proxy, and the evidence-citation loop.

---

## 1. Core design goals and architectural red lines

1. **One connector model**: every knowledge source is abstracted as a user-level `KnowledgeConnector` (owned by `owner_user_id`), with six built-in connector types: `obsidian`, `notion`, `siyuan`, `feishu`, `weknora`, and `mcp`.
2. **No credentials sent down**: upstream API keys, bearer tokens, and OAuth tokens are stored encrypted on the server and never reach the frontend or the agent runtime container. A LOOP agent runtime holds only a short-lived HMAC token (`afkb1.`) bound to `RunID + NodeID + Attempt`.
3. **Read-only proxy and write-tool approval**:
   - The LOOP runtime proxy endpoint `POST /runners/knowledge/mcp` is strictly read-only; any write tool that could change external state is rejected with an error saying that only read-only tools are exposed.
   - When an AI workspace conversation (`AgentToolAssistant`) calls an MCP write tool, it must go through native human approval via `approveKnowledgeWrite`. Outside conversation mode, any write tool is rejected (fail-closed).
4. **Domain isolation**: persistence logic belongs in `internal/repo/knowledge.go` and `internal/repo/knowledge_usage.go`, and knowledge domain methods must not be attached to `repo.Store`. HTTP routes belong in `internal/httpapi/knowledge*.go`.

---

## 2. Data contract

### 2.1 Database tables (`migrations/047~049`)
- **`knowledge_connectors`**: stores user connector definitions, encrypted credentials (`secret_ciphertext`), OAuth state (`oauth_token_ciphertext`), source scope (`source_scope_json`), and the allowed tool list (`allowed_tools_json`).
- **`knowledge_connector_usage_counts` / `knowledge_document_usage_counts`**: aggregate search calls, hits, and the number of times a result was finally cited in an answer or artifact (`cited_count`), keyed by `(owner_user_id, connector_id[, document_id])`.
- **`knowledge_usage_events`**: records recent search and read audit details (including the scenario `chat`/`sop`, tool name, query, matched documents, and citation status).

### 2.2 Reference binding contract (`internal/domain/knowledge_ref.go`)
```go
type KnowledgeRef struct {
    ConnectorID string   `json:"connectorId"`
    Mode        string   `json:"mode"`              // "all" | "allowlist"
    Sources     []string `json:"sources,omitempty"` // empty when mode=="all"; at least 1 item when "allowlist"
}
```

---

## 3. Error code mapping contract (`internal/apperr` -> HTTP)

- `apperr.Invalid` -> `400 Bad Request`
- `apperr.Forbidden` -> `403 Forbidden`
- `apperr.NotFound` -> `404 Not Found`
- `apperr.Conflict` -> `409 Conflict`
- `apperr.Unavailable` -> `503 Service Unavailable`
- `apperr.Upstream` -> `502 Bad Gateway`

---

## 4. Legacy platform knowledge base compatibility contract and decommissioning TODO

> **TODO(`knowledge-legacy-compat`)**: The legacy platform-level knowledge base and submission review queue endpoints below are **Deprecated (maintained for backward compatibility only)**. Do not add new dependencies on them; decommission them per the checklist once migration is complete.

- **Compatibility endpoints**: `/api/knowledge/{settings,check,sources,search,document,candidates,submissions}` (implemented in isolation under `internal/{domain,repo,knowledge,httpapi}/*legacy*.go` and `internal/repo/run_knowledge.go`).
- **Compatibility behavior**:
  - When no legacy platform knowledge base is configured, `GET /api/knowledge/sources` and `POST /api/knowledge/submissions/:id/publish` return `503 Service Unavailable` with an error message saying the knowledge base is not connected; `POST /api/knowledge/check` returns `200` (`ok: false`).
  - Artifacts from personal-workspace runs must never appear in `GET /api/knowledge/candidates`, and `POST /api/knowledge/submissions` returns `403 Forbidden` when a personal-workspace artifact is submitted.
  - `GET /api/knowledge/usage` is now served by the new personal connector usage endpoint; the legacy per-role usage statistics are no longer maintained.
- **Decommissioning TODO**:
  - [ ] Give API tokens a dedicated identity probe, or move the upstream `e2e/lib/api.mjs` off `POST /api/knowledge/submissions`.
  - [ ] Once no existing callers remain, remove every file carrying the `TODO(knowledge-legacy-compat)` marker, along with the routes and the dead code in `web/knowledge.js`.

---

## 5. Acceptance test commands

```bash
go vet ./internal/mcpclient ./internal/knowledge ./internal/httpapi ./internal/engine ./internal/repo ./web
go test -count=1 ./internal/mcpclient ./internal/knowledge ./internal/httpapi ./internal/engine ./internal/repo ./docs/api ./internal/mcpserver ./web
npm --prefix chatbot test -- --run
npm --prefix webtest test
```
