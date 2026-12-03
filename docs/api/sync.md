# Gongfeng and TAPD Sync API

For authentication and common status codes, see the [README](README.md). The sync service uses the MCP servers from the registry and the project/repository configuration to reach external systems.

When work items are imported for the first time, the platform requirement status is initialized from the Gongfeng / TAPD status. When an existing requirement is synced again (automatic, manual, a scheduled-task pull, or a single-item resync), the platform status, the closed-at-source flag, and the auto-execution state are kept, and only the external content, the original status in `externalRef`, and the sync time are refreshed. An external close still blocks execution through the original status, but it does not overwrite the platform status of an existing requirement, and an external reopen does not reopen the platform requirement automatically.

TAPD requirements and tasks use the handler `owner` as the platform owner, and bugs use `current_owner`. For multi-person fields, only the first non-empty person is used, matched by platform login name or display name. When no match is found, a manual import falls back to the current operator and an automatic sync falls back to the project Owner. Existing work items keep their platform owner, and the owner is filled in by the rules above only when it is empty.

## Sync configuration

`SyncConfig` fields:

```json
{
  "playbookSeedRev":1,
  "gongfengProjectId":"10001",
  "gongfengMcpUrl":"https://...",
  "tapdWorkspaceId":"123",
  "tapdIterationId":"456",
  "tapdMcpUrl":"https://...",
  "autoSyncEnabled":true,
  "autoSyncIntervalSec":300,
  "lastSyncAt":"2026-09-02T12:00:00Z",
  "lastSyncStatus":"success",
  "lastSyncError":""
}
```

### `GET /api/sync/config`

Returns the current configuration with `200`.

### `POST|PUT /api/sync/config`

Both methods behave identically. Saves the configuration, reconfigures the sync service, and starts or refreshes automatic sync. `autoSyncIntervalSec<=0` is set to `300`; `lastSyncAt`, `lastSyncStatus`, and `lastSyncError` submitted by the client are ignored and the server's current values are kept.

Success returns `200` with the saved `SyncConfig`; JSON and storage errors return `400`.

```bash
curl -u "$AGENTFLOW_USER:$AGENTFLOW_PASS" -X PUT \
  -H 'Content-Type: application/json' \
  -d '{"gongfengProjectId":"10001","tapdWorkspaceId":"123","tapdIterationId":"456","autoSyncEnabled":true,"autoSyncIntervalSec":300}' \
  "$AGENTFLOW_URL/api/sync/config"
```

## Manual pull

### `POST /api/sync/now`

No request body. Reloads the MCP authentication configuration, starts one full pull in the background, and returns immediately:

```json
{"status":"started","syncing":true}
```

The normal status code is `200`. This is an asynchronous long-task start endpoint: `200` only means the goroutine has started, not that the sync succeeded, and no task ID is returned. Poll `/api/sync/status` for `syncing` and the latest result in the configuration; you can also check `/api/sync/logs`.

```bash
curl -u "$AGENTFLOW_USER:$AGENTFLOW_PASS" -X POST \
  "$AGENTFLOW_URL/api/sync/now"

curl -u "$AGENTFLOW_USER:$AGENTFLOW_PASS" \
  "$AGENTFLOW_URL/api/sync/status"
```

The current implementation does not change the HTTP response when another sync is already running; the sync service handles concurrent mutual exclusion internally.

## Status and logs

### `GET /api/sync/status`

Returns `200`:

```json
{
  "syncing":false,
  "config":{"lastSyncStatus":"success","lastSyncAt":"..."},
  "logs":[]
}
```

`logs` holds the recent sync records, in the format shown below.

### `GET /api/sync/logs`

Returns up to the latest 100 `SyncLog[]`, newest first, with no cursor pagination:

```json
[
  {
    "id":"sync-...",
    "direction":"pull",
    "source":"gongfeng",
    "action":"sync_issues",
    "status":"success",
    "count":12,
    "message":"...",
    "startedAt":"...",
    "finishedAt":"..."
  }
]
```

The normal status code is `200`. The service keeps at most 200 entries internally, but the API exposes only the latest 100.

## Push an existing Issue to an external system

### `POST /api/sync/create`

Request:

```json
{"issueId":"issue-1","target":"gongfeng"}
```

- `issueId` and `target` are required.
- `target` can only be `gongfeng|tapd`.
- When pushing to Gongfeng, an Issue with no bound repository tries to inherit the project's default repository; a valid Gongfeng repository configuration is still required in the end.
- The MCP authentication configuration is reloaded before the call.

Success returns `200` with the saved Issue carrying `source` and `externalRef`; field errors or a failed external creation are usually `400`; a missing Issue returns `404`.

```bash
curl -u "$AGENTFLOW_USER:$AGENTFLOW_PASS" -X POST \
  -H 'Content-Type: application/json' \
  -d '{"issueId":"issue-1","target":"tapd"}' \
  "$AGENTFLOW_URL/api/sync/create"
```

When creating a new local Issue, you can also pass `syncTarget` directly in `POST /api/issues`; see the [Collaboration and Requirements API](collaboration.md).

## Relationship to scheduled tasks

The auto-sync configuration controls periodic pulls, while `/api/schedule-jobs` pulls candidates by Gongfeng/TAPD source and dispatches a given LOOP; they are not the same task model. For the scheduled-task endpoints, see the [Orchestration, Runs, and Scheduling API](orchestration.md).

The sync endpoints have no SSE, file download, or pagination endpoints. External MCP authentication, internal worker signals, OTLP, instance leases, and sandbox reclamation are not part of the public API on this page.
