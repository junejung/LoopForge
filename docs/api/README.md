# LoopForge HTTP API

This document reflects the current implementation in `internal/httpapi/server.go`, `dispatch.go`, and `schedule.go`. The API is split by domain:

- [Collaboration and requirements](collaboration.md): projects, repositories, issues, comments, clarification, and tasks
- [Capability registry](registry.md): agents, rules, skills, MCP, executors, environments, and sandbox configuration
- [Asset evolution](evolution.md): problem diagnosis, candidate replay, in-project canary rollout, versions, and rollback
- [Orchestration and runs](orchestration.md): LOOPs, runs, approvals, logs, artifacts, analytics, and scheduled tasks
- [Shared AI scheduled tasks and subscriptions](shared-schedules.md): published versions, business parameters, independent execution, and manual upgrades
- [External sync](sync.md): Gongfeng and TAPD sync

## Basics

- Example base URL: `http://127.0.0.1:8090`.
- Except for downloads and SSE, requests and responses are UTF-8 JSON. Write requests use `Content-Type: application/json`.
- JSON request bodies are limited to 2 MiB.
- Timestamps use RFC 3339, for example `2026-09-02T12:00:00Z`.
- The server may gzip ordinary responses; clients can send `Accept-Encoding: gzip`. SSE, OTLP, and responses to requests that explicitly ask for `text/event-stream` are not compressed.
- Except for run logs and telemetry, list endpoints return the full array; there is no general pagination.
- Browser cross-origin requests are allowed only from the same host as the API; cross-origin requests return `403`. Preflight `OPTIONS` requests return `204`.

### Authentication

With `AGENTFLOW_AUTH_REQUIRED=true` set in production:

- Studio uses the HttpOnly cookie issued after password sign-in at `/login.html`; `POST /api/auth/password` requires a same-origin Origin header and the JSON body `{login,password}`.
- A signed-in user requests a personal token under Setup → My Tokens; the REST API and MCP use
  `Authorization: Bearer afp_<token>`.
- The token plaintext is shown only once. Tokens support an expiry, a last-used time, and immediate revocation.
- `GET/POST /api/auth/tokens` and `DELETE /api/auth/tokens/{id}` accept only the sign-in cookie;
  a bearer token cannot be used to create more tokens.
- Missing, expired, or revoked credentials return `401` with
  `WWW-Authenticate: Bearer realm="AgentFlow"`.
- `-basic-user` / `-basic-pass` configure an outer Basic Auth layer kept for legacy deployments.
- Examples in these docs use environment variables so credentials stay out of shell history:

```bash
export AGENTFLOW_URL=http://127.0.0.1:8090
export AGENTFLOW_TOKEN='afp_xxx'
curl -H "Authorization: Bearer $AGENTFLOW_TOKEN" "$AGENTFLOW_URL/api/health"
```

### Common responses and status codes

Errors usually look like this:

```json
{"error":"error message"}
```

- `200 OK`: a read, update, or action succeeded; some write endpoints return `{"ok":true}`.
- `201 Created`: a run was created, a task was dispatched, or a LOOP was cloned.
- `204 No Content`: a LOOP was deleted or a CORS preflight succeeded.
- `400 Bad Request`: invalid JSON, a missing field, an invalid reference, or a bad business parameter.
- `401 Unauthorized`: Basic Auth failed.
- `403 Forbidden`: a cross-origin request was rejected, or execution is disabled on this instance.
- `404 Not Found`: the resource or sub-path does not exist.
- `405 Method Not Allowed`: the path exists but does not support the method.
- `409 Conflict`: a version conflict, a disallowed state, a duplicate dispatch, a running resource blocking deletion, or the scheduler being shut down.
- `500 Internal Server Error`: streaming output is unsupported, or the clarification executor failed.
- `504 Gateway Timeout`: AI clarification ran longer than 10 minutes.

Note: most errors from the underlying store and engine currently map to `400`, not `500`. Some `PUT` registry endpoints require `id`; when it is missing, the current implementation may return an empty `200`. Callers should still treat `id` as required.

## API index

### General

| Method | Path | Description |
|---|---|---|
| `GET` | `/api/health` | Health check; returns `{"status":"ok","role":"api"}` |
| `GET` | `/api/capabilities` | Lists the public HTTP/MCP operation manifest |
| `GET` | `/api/bootstrap` | Fetches the Studio bootstrap catalog and storage info in one call |
| `POST`, `DELETE` | `/mcp` | Stateless MCP Streamable HTTP endpoint |

### Collaboration and requirements

| Method | Path |
|---|---|
| `GET`, `POST`, `PUT` | `/api/projects` |
| `GET` | `/api/projects/{id}` |
| `GET`, `POST`, `PUT`, `DELETE` | `/api/repositories` |
| `GET` | `/api/repositories/{id}` |
| `GET`, `POST`, `PUT` | `/api/issues` |
| `GET` | `/api/issues/{issueId}` |
| `POST` | `/api/issues/{issueId}/comments` |
| `GET` | `/api/issues/{issueId}/runs` |
| `POST` | `/api/issues/{issueId}/chat-clarify` |
| `POST` | `/api/issues/{issueId}/reopen` |
| `POST` | `/api/issues/{issueId}/dispatch` |
| `POST` | `/api/chat-clarify` |
| `POST` | `/api/chat-clarify/cancel` |
| `GET` | `/api/tasks` |
| `GET` | `/api/tasks/{id}` |

### Capability registry

| Method | Path |
|---|---|
| `GET`, `PUT` | `/api/agents` |
| `GET` | `/api/agents/{id}` |
| `DELETE` | `/api/agents/{id}` |
| `GET` | `/api/agents/{id}/revisions` |
| `GET` | `/api/agents/{id}/revisions/{revisionId}` |
| `POST` | `/api/agents/{id}/revisions/{revisionId}/restore` |
| `GET`, `PUT`, `DELETE` | `/api/rules` |
| `GET`, `PUT`, `DELETE` | `/api/skills` |
| `GET`, `PUT` | `/api/mcp-servers` |
| `POST` | `/api/mcp-servers/import` |
| `GET` | `/api/executors` |
| `GET`, `PUT`, `DELETE` | `/api/sandboxes` |

### Orchestration, runs, and observability

| Method | Path |
|---|---|
| `GET`, `PUT` | `/api/workflows` |
| `GET`, `DELETE` | `/api/workflows/{id}` |
| `GET` | `/api/workflows/{id}/revisions` |
| `GET` | `/api/workflows/{id}/revisions/{revisionId}` |
| `POST` | `/api/workflows/{id}/revisions/{revisionId}/restore` |
| `POST` | `/api/workflows/{id}/publish` |
| `POST` | `/api/workflows/{id}/clone` |
| `GET` | `/api/workflow-metrics` |
| `GET` | `/api/analytics` |
| `GET` | `/api/observability/spec` |
| `GET`, `POST` | `/api/runs` |
| `GET`, `DELETE` | `/api/runs/{runId}` |
| `GET` | `/api/runs/{runId}/stream` |
| `GET` | `/api/runs/{runId}/wait` |
| `GET` | `/api/runs/{runId}/logs` |
| `GET` | `/api/runs/{runId}/logs.txt` |
| `GET` | `/api/runs/{runId}/telemetry` |
| `GET` | `/api/runs/{runId}/artifacts/{artifactId}` |
| `POST` | `/api/runs/{runId}/approve` |
| `POST` | `/api/runs/{runId}/pass` |
| `POST` | `/api/runs/{runId}/reject` |
| `POST` | `/api/runs/{runId}/retry` |
| `GET`, `POST` | `/api/runs/{runId}/workspace/restore` |
| `POST` | `/api/runs/{runId}/decline-retry` |
| `POST` | `/api/runs/{runId}/cancel` |
| `GET`, `POST`, `PUT` | `/api/schedule-jobs` |
| `DELETE` | `/api/schedule-jobs/{id}` |
| `POST` | `/api/schedule-jobs/{id}/run` |
| `POST` | `/api/schedule-jobs/{id}/enabled` |
| `GET` | `/api/schedule-job-executions` |

### Sync

| Method | Path |
|---|---|
| `GET`, `POST`, `PUT` | `/api/sync/config` |
| `POST` | `/api/sync/now` |
| `GET` | `/api/sync/logs` |
| `GET` | `/api/sync/status` |
| `POST` | `/api/sync/create` |

<a id="公共能力发现与-mcp"></a> <!-- i18n:zh-compat: keeps the old anchor used by docs/local/usage.zh-CN.md -->

## Public capability discovery and MCP

### `GET /api/capabilities`

Returns `200`:

```json
{
  "operations":[
    {"name":"projects_list","description":"List projects with secrets redacted","method":"GET","path":"/api/projects","readOnly":true}
  ],
  "mcp":{"streamableHttp":"/mcp","stdioCommand":"agentflow-mcp"}
}
```

`operations` is the capability manifest shared by HTTP and MCP. It explicitly excludes signals, OTLP, leases, and sandbox maintenance.

```bash
curl -u "$AGENTFLOW_USER:$AGENTFLOW_PASS" \
  "$AGENTFLOW_URL/api/capabilities"
```

### `POST /mcp`

A stateless JSON-RPC 2.0 MCP endpoint. The request body is limited to 4 MiB. Supported protocol versions are `2024-11-05`, `2025-03-26`, and `2025-06-18`; any other version falls back to `2025-06-18`. Supported methods:

- `initialize`、`ping`
- `tools/list`、`tools/call`
- `resources/list`、`resources/templates/list`、`resources/read`
- `notifications/*` (returns HTTP `202` with no JSON-RPC response)

`tools/list` is generated from the operation manifest of `/api/capabilities`. The `tools/call` parameters look like this:

```json
{"name":"issues_dispatch","arguments":{"path":{"id":"issue-1"},"query":{},"body":{"rerun":true}}}
```

The underlying HTTP 2xx and non-2xx statuses map to `isError:false` and `isError:true` in the tool result. JSON responses are also placed in `structuredContent.data`, and the original HTTP status in `structuredContent.status`. Artifacts and logs can also be read through the `agentflow://runs/{runId}/artifacts/{artifactId}` and `agentflow://runs/{runId}/logs` resource templates.

```bash
curl -u "$AGENTFLOW_USER:$AGENTFLOW_PASS" -X POST \
  -H 'Content-Type: application/json' \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list","params":{}}' \
  "$AGENTFLOW_URL/mcp"
```

When there is a JSON-RPC response, HTTP is `200`; a JSON parse failure returns `400`; `GET /mcp` and other unsupported methods return `405`. `DELETE /mcp` returns `204`; because the service is stateless, it exists only for protocol compatibility and does not tear down a session. MCP uses the same deployment-level Basic Auth as the public API.

## Endpoints that are explicitly not part of the public API

External clients should not treat the following implementation details as stable capabilities:

- `POST /api/runs/{runId}/signals`: internal entry point where a worker reports envelopes to the control plane.
- `POST /api/otel/v1/traces`: internal OTLP receiver available only on loopback; even with Basic Auth enabled, local calls can bypass it.
- `ownerInstanceId`, `leaseUntil`, `executionGeneration`, `workspaceHost`, `workspaceRoot`, and the node and run `sandboxId` fields in a run: instance lease and execution-location metadata, to be treated as opaque diagnostic fields only.
- Sandbox reclamation, cleanup, and lifecycle operations: there is currently no public HTTP endpoint. `/api/sandboxes` manages only sandbox configuration templates and does not reclaim anything.

For that reason, these docs provide no call examples for worker signals, OTLP, lease management, or sandbox reclamation.
