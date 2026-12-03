# Orchestration, Runs, and Scheduling API

For authentication and common status codes, see the [README](README.md).

## LOOPs (Workflow)

Main fields of a `WorkflowDefinition`:

```json
{
  "id":"wf-dev",
  "name":"Development LOOP",
  "version":1,
  "revision":0,
  "status":"draft",
  "owner":"platform",
  "tags":["development"],
  "description":"...",
  "sandboxProfileId":"sandbox-go",
  "nodes":[{"id":"implement","name":"Implement","type":"agent","agentId":"agent-dev","maxAttempts":2,"maxReworks":1,"position":{"x":0,"y":0}}],
  "edges":[{"id":"e1","source":"implement","target":"review","when":"success"}]
}
```

Node types are `agent|script|approval`. A script node is configured with `scriptLanguage` (`shell|python`) and `script`. An Agent node only references a role definition; the task description lives in the role's `prompt` (free-form text), and at run time the engine wraps it into the node's task brief using the role name, artifact contract, gate, and retry policy. A node can carry an artifact contract, a failure/retry policy, and a canvas position. A role's CLI matches the built-in catalog from `GET /api/executors`. A legacy `command` node is migrated to a shell script node on save.

### `GET /api/workflows`

Returns all `WorkflowDefinition[]` with `200`, without pagination.

The result contains two kinds of LOOPs: LOOPs stored in projects, and the **generic templates** from the `generic_templates` table (the payload has `generic: true` and `projectId` is empty). Generic templates are not tied to a project and are visible to every project; they are read-only for regular users and can be edited only after being copied into a project. At run time, nodes and roles are resolved through the same flow as custom LOOPs. A generic template declares its runtime dependencies in `requirements` (for example `gongfeng-git-token`, `gongfeng-mcp`, `tapd-mcp`), and Studio pre-checks them before copying. If you need a human checkpoint, add an approval node after copying.

### `PUT /api/workflows`

Saves by `id`. For a fixed environment, set `sandboxProfileId`. To let the Agent choose, set `autoSelectSandbox: true`; the sandbox is decided when each run starts, and the actual ID is stored in `workflowSnapshot.sandboxProfileId`. `version=0` becomes `1`. Success returns `200` with the saved LOOP; a revision conflict returns `409`, and other validation/storage errors return `400`. An `id` that hits a generic template returns `409` (generic templates are read-only).

```bash
curl -u "$AGENTFLOW_USER:$AGENTFLOW_PASS" -X PUT \
  -H 'Content-Type: application/json' \
  -d '{"id":"wf-dev","name":"Development LOOP","version":1,"status":"draft","sandboxProfileId":"sandbox-go","nodes":[],"edges":[]}' \
  "$AGENTFLOW_URL/api/workflows"
```

### `GET /api/workflows/{id}`

Success returns `200` with the full LOOP (generic templates included); a missing LOOP returns `404`.

### `DELETE /api/workflows/{id}`

Success returns `204` with no body. Returns `409` if there is a `running|waiting` run or an open Issue is still bound to it; `404` if it does not exist; other deletion errors return `400`. A generic template returns `409` (read-only).

### Revisions

- `GET /api/workflows/{id}/revisions`: `200 DefinitionRevision[]`.
- `GET /api/workflows/{id}/revisions/{revisionId}`: `200 DefinitionRevision`; `404` when the revision does not exist or does not belong to this LOOP.
- `POST /api/workflows/{id}/revisions/{revisionId}/restore`: restores and returns the LOOP with `200`; failures are usually `400`.

All of the above return `404` first when the LOOP itself does not exist.

### `POST /api/workflows/{id}/publish`

No request body. Sets `status=published` and increments `version`; success returns `200` with the LOOP, a missing LOOP returns `404`, and a save failure returns `400`.

### `POST /api/workflows/{id}/clone`

Request:

```json
{"id":"wf-dev-copy","name":"Development LOOP copy","owner":"u-1","projectId":"alpha"}
```

`id` and `name` are required. The copy is always `draft`, `version=1`, `revision=0`; success returns `201`, a field or storage error returns `400`, and a missing source LOOP returns `404`.

Use `sandboxProfileId` to give the copy a fixed sandbox, or `autoSelectSandbox: true` to let the Agent choose. If both are omitted, the source LOOP's setting is inherited.

When the source LOOP is a generic template, copying also creates the roles it references in the project named by `projectId` (roles that already exist with the same name are reused) and rewrites the `agentId` on its nodes to point at the project's roles, so the copied LOOP can run right away. In that case `projectId` is required, and a missing value returns `400`. The `requirements` declared by the template stay on the copy, and Studio keeps using them to flag dependencies (for example, a node that opens an MR needs a Gongfeng Git token / Gongfeng MCP).

## Runs

A conversation workspace uses `kind=workspace`. It serves only as a record of the sandbox and file lifecycle, does not execute LOOP nodes, and does not use LOOP quota. The environment is the one the user chose in advanced settings; otherwise Main Bot chooses it when it opens the workspace (default `generic-docker`), and it is frozen once created. See [Conversation workspaces](../conversation-workspaces.md). The old role-collaboration write entry point has been removed, but historical records can still be viewed.

Run status is usually `running|waiting|succeeded|failed|cancelled`. `nodes` in the response maps node ids to `NodeRun`; the response also includes usage, toolCalls, artifact metadata, timestamps, and revision.

`ownerInstanceId`, `leaseUntil`, `executionGeneration`, `workspaceHost`, `workspaceRoot`, and `sandboxId` are internal lease and execution-location data. Clients can ignore these fields and should not build instance takeover or sandbox lifecycle operations on them.

### `GET /api/runs`

Returns an array of all run summaries with `200`, without pagination. Summaries omit artifact contents, telemetry, logs, events, and the workflow snapshot, truncate input and errors, and omit large outputs of completed nodes.

Pass `projectId` to limit to a project. `responsible=me` returns only tasks that the signed-in user runs or whose linked requirement is owned by that user; `responsible=me` without a sign-in returns `401`. The two filters can be combined.

### `POST /api/runs`

Starts a LOOP directly:

```json
{"workflowId":"wf-dev","input":"Implement audit logging","projectId":"platform"}
```

`projectId` is optional, but it must exist when given. Success returns `201` with the new run; execution disabled returns `403`; workflow, parameter, and engine errors are usually `400`.

```bash
curl -u "$AGENTFLOW_USER:$AGENTFLOW_PASS" -X POST \
  -H 'Content-Type: application/json' \
  -d '{"workflowId":"wf-dev","input":"Implement audit logging","projectId":"platform"}' \
  "$AGENTFLOW_URL/api/runs"
```

This endpoint only starts the long-running task and does not wait for it to finish. For work saved as an Issue, prefer the Issue dispatch endpoint so the task/issue link is established.

### `GET /api/runs/{runId}`

Success returns `200` with the run details; a missing run returns `404`. In the details:

- artifacts return metadata only, without `content`;
- telemetry and logs are not embedded; use their separate endpoints;
- the workflow snapshot strips node scripts (and the legacy `command` field);
- events return at most the latest 80, and some output text is truncated.

### `DELETE /api/runs/{runId}`

Success returns `200 {"status":"deleted"}`; a missing run or one that cannot be deleted is usually `400`. The handler itself does no additional run-state check; the constraint comes from the storage layer.

### `GET /api/runs/{runId}/preview/download`

Downloads the archived complete static site and returns `200 application/zip`, with the file name `preview-{runId}.zip`. The ZIP root is the content of the build output directory, preserving HTML, JS, CSS, images, and their relative paths; it does not include the session script or backend address injected for the online preview. It can still be downloaded after the workspace is cleaned up, and it is not rebuilt.

It follows the run API's authentication requirements and does not need a preview session. A missing run, preview, or static bundle returns `404`, one that is not ready yet returns `409`, and one that has expired or been deleted returns `410`. Downloading does not extend the preview retention period, and HTTP Range requests are supported.

## Live runs over SSE

### `GET /api/runs/{runId}/stream?after={seq}&logsAfter={seq}`

Success responds `200 text/event-stream`. `after` is the telemetry sequence already consumed and `logsAfter` is the log sequence; invalid or missing values are treated as `0`. Each update event looks like this:

```text
id: 12
event: run
data: {"run":{...},"telemetryDelta":[...],"logDelta":[...]}
```

- `id` is the run revision.
- `run` is the live detail view, but without events or telemetry/log bodies, and with input and node text truncated.
- `telemetryDelta` and `logDelta` each keep at most the latest 80 entries.
- While idle, a comment heartbeat `: heartbeat` is sent every 15 seconds.
- A missing run or a failed subscription returns `404`; a server that does not support flushing returns `500`.
- A client disconnect cancels the subscription; the stream ends when the server closes the update channel. `Last-Event-ID` is not parsed today, so a reconnect must pass the sequence explicitly.

```bash
curl -N -u "$AGENTFLOW_USER:$AGENTFLOW_PASS" \
  "$AGENTFLOW_URL/api/runs/run-1/stream?after=0&logsAfter=0"
```

## Logs, telemetry, and downloads

### Cursor pagination

`GET /api/runs/{runId}/logs` and `/telemetry` share a sequence cursor:

- `limit`: default 100, maximum 200; a value of 0 or less also means 100.
- `after=N`: reads forward, `sequence>N`.
- `before=N`: reads backward, `sequence<N`; with neither `after` nor `before`, returns the latest page.
- If both are passed, `after` takes precedence.
- Results are always in ascending sequence order.
- `nextAfter` is the sequence of the last entry on the page and suits incremental refresh; `nextBefore` is the first entry and suits paging backward; `hasMore` says whether more data exists in the current direction; `sequence` is the run's current total sequence number.

### `GET /api/runs/{runId}/logs`

Parameters: `nodeId`, `after`, `before`, `limit`. Success returns `200`:

```json
{"runId":"run-1","sequence":321,"logs":[{"id":"log-1","sequence":201,"timestamp":"...","level":"info","stream":"stdout","body":"...","source":{},"context":{}}],"nextAfter":201,"nextBefore":201,"hasMore":false}
```

A log body in the response is at most 2000 bytes; a missing run returns `404`, and query errors are usually `400`.

### `GET /api/runs/{runId}/telemetry`

Parameters: `nodeId`, `adapter`, `after`, `before`, `limit`. `adapter` can be `all`/empty, `hooks`, `otel`, `live`, or a specific adapter name. Success returns `200`:

```json
{"runId":"run-1","sequence":120,"events":[{"id":"ev-1","sequence":101,"category":"tool","name":"tool.call","message":"...","source":{"adapter":"live","protocol":"..."}}],"nextAfter":101,"nextBefore":101,"hasMore":false}
```

The public response trims message, removes attributes, metrics, and tool/modelOperation details, and slims down source/context. A missing run returns `404`, and query errors are usually `400`.

```bash
curl -u "$AGENTFLOW_USER:$AGENTFLOW_PASS" \
  "$AGENTFLOW_URL/api/runs/run-1/logs?nodeId=implement&before=500&limit=100"
```

### `GET /api/runs/{runId}/logs.txt?nodeId={nodeId}`

Downloads the worker logs as `200 text/plain; charset=utf-8`, with this response header:

```text
Content-Disposition: attachment; filename="run-1-worker-logs.txt"
```

Omit `nodeId` to download all nodes. At most 20,000 entries are exported, in the format of a header comment followed by time, node, stream, and body. A missing run returns `404`; export failures are usually `400`.

```bash
curl -u "$AGENTFLOW_USER:$AGENTFLOW_PASS" -OJ \
  "$AGENTFLOW_URL/api/runs/run-1/logs.txt"
```

### `GET /api/runs/{runId}/artifacts/{artifactId}`

Returns the artifact's raw text content with `200`. `Content-Type` is the recorded media type plus `charset=utf-8`, `Content-Disposition` is `inline`, and `ETag` is set from the SHA-256. `text/markdown` and `application/json` use `.md` and `.json` file names respectively, and other types use `.txt`. A missing artifact returns `404`.

```bash
curl -u "$AGENTFLOW_USER:$AGENTFLOW_PASS" -OJ \
  "$AGENTFLOW_URL/api/runs/run-1/artifacts/artifact-1"
```

## Human actions

All of the following return `200 {"ok":true}` on success; run, node, and state errors are usually `400`. For a run linked to an Issue whose execution is turned off or whose delivery is locked, approve, pass, reject, and retry return `409`.

### `POST /api/runs/{runId}/approve`

```json
{"nodeId":"approval"}
```

Approves a waiting node.

### `POST /api/runs/{runId}/pass`

```json
{"nodeId":"phpunit-full"}
```

Treats a failed **script** node as passed and continues downstream without re-running the node. Use it after `onFailure=fail` has stopped the run, or after rework sent back to a node has reached the maximum number of rounds, so a hard script does not block the run forever. Agent / AI nodes cannot be passed manually; use `/retry` with extra context instead.

### `POST /api/runs/{runId}/reject`

```json
{"nodeId":"approval","targetId":"implement","reason":"Regression tests are missing"}
```

Rejects and rolls back according to `targetId` or the workflow policy.

### `POST /api/runs/{runId}/retry`

```json
{"nodeId":"implement","reason":"Fix the failing tests"}
```

Retries a node. When called from the web UI, use `Prefer: respond-async` to separate workspace restore from the node re-run:

- When the workspace needs restoring, returns `202 {"workspaceRestore":{"status":"restoring","startedAt":"..."},"retryAfterMs":1000}`. The restore continues in the background; closing the page does not release the restore task's lease, and other requests for the same run reuse that restore task.
- Poll `GET /api/runs/{runId}/workspace/restore`, which returns `idle|restoring|ready|failed` and includes `error` on failure. This endpoint is readable by project members only.
- Once `ready`, resubmit the original re-run request; only `200 {"ok":true}` means the re-run has started. You can pass `expected:{"status":"succeeded","attempt":11,"reworkCount":0}` to avoid re-running a stale attempt if the node changed during the restore.

After the page is closed, only the workspace restore that was already accepted continues; when the user returns to the page they can check the restore status and then explicitly start the node re-run. `POST /api/runs/{runId}/resume` and `POST /api/runs/{runId}/workspace/restore` also support `Prefer: respond-async`. Calls without this header keep synchronous semantics.

### `POST /api/runs/{runId}/decline-retry`

```json
{"nodeId":"implement"}
```

Declines the retry the engine suggested.

### `POST /api/runs/{runId}/cancel`

No request fields are needed; an empty JSON `{}` works. Cancels the run.

```bash
curl -u "$AGENTFLOW_USER:$AGENTFLOW_PASS" -X POST \
  -H 'Content-Type: application/json' -d '{"nodeId":"approval"}' \
  "$AGENTFLOW_URL/api/runs/run-1/approve"
```

## Run evaluation

Only runs in a terminal state (`succeeded|failed|cancelled`) are evaluated. Evaluation is triggered manually and uses the requester's executor credentials.

### `POST /api/runs/{runId}/eval`

The request may include `model`, for example `{ "model": "codex:<model>" }`. When omitted or set to `default`, the default executor and model are chosen from the requester's personal settings. Success returns `202` with the evaluation record (`status=running`). A run still in progress returns `409`. Not signed in returns `401`. Missing credentials for the selected executor return `400`.

### `GET /api/runs/{runId}/eval`

The latest evaluation. When there is no record yet, returns `200` with an empty `status`.

### `GET /api/runs/{runId}/evals`

Up to the 10 most recent evaluations.

### `GET /api/runs/{runId}/eval/stream`

The SSE `thought` event reports the platform stage; `stage` goes through `queued`, `collecting`, `evaluating`, `validating` in order, and `text` describes the stage. When the evaluation finishes, `done` is sent; on failure, `error` is sent.

### `POST /api/runs/{runId}/eval/apply`

Request `{ "evalId":"eval-1", "recommendationIds":["rec-1"] }`. Merges the recommendations the user confirmed into the **current** LOOP or role, without changing this run's frozen snapshot. A read-only generic template is first cloned into the project and then changed.

```bash
curl -u "$AGENTFLOW_USER:$AGENTFLOW_PASS" -X POST \
  -H 'Content-Type: application/json' -d '{"model":"default"}' \
  "$AGENTFLOW_URL/api/runs/run-1/eval"
```

## Metrics and analytics

### `GET /api/workflow-metrics`

Returns all `WorkflowMetrics[]` with `200`. Each entry has the run count, per-status counts, closed-loop/success/rework rates, average duration, token/tool/artifact totals, recent runs, and node metrics.

### `GET /api/analytics`

Query parameters:

- `projectId`, `workflowId`: optional filters;
- `userId`, `issueSource`: filter by owner or requirement source (`local`, `gongfeng`, `tapd`);
- `scope=overview`: returns the lightweight aggregate the usage page needs and skips the delivery scan;
- `grain`: trend granularity, one of `day`, `week`, `month`, `all` (aggregates all history by month);
- `from`, `to`: optional RFC 3339 times; an invalid value returns `400`.

Success returns `200` with an `AnalyticsSnapshot`: `filter`, `summary`, `trend`, breakdowns by workflow/agent/executor/model/node, `failures`, `coverage`, `deliveries`, and `delivery`. `demo` provides average tokens, tool success rate, average human interventions, and the auto-completion rate; `runTraces` provides a drill-down index of `TAPD/Issue → workflow_task_id → run_id → trace_id`, and raw events are still read through the run telemetry paging endpoint.

```bash
curl -u "$AGENTFLOW_USER:$AGENTFLOW_PASS" \
  "$AGENTFLOW_URL/api/analytics?projectId=platform&from=2026-09-01T00%3A00%3A00Z"
```

### `GET /api/observability/spec`

Returns the object describing the public observability spec the runtime supports, with `200`. This is a capability description, not a data ingestion endpoint; the internal `/api/otel/v1/traces` is not part of the public API.

## Scheduled tasks

A `ScheduleJob` comes in two kinds, told apart by `skipDispatch`; they cannot be combined in one job.

A trigger job (`skipDispatch=false`) has the fields `id`, `name`, `enabled`, `projectId`, `workflowId` / `useIssueWorkflow`, `intervalSec` or `cron`, the latest execution result, and timestamps. When due, it scans the project for requirements that have not run, applies the baseline gate, and then dispatches a LOOP. A repository integration-branch conflict marks the job `waiting` with `blockers` and pauses automatic dispatch; the alignment Agent resolves conflicts automatically and merges into the baseline.

A trigger job can set `maxDispatch`, the maximum number of requirements it triggers successfully per run, from 1 to 10. When not set (or 0), it defaults to 10, which also applies to existing jobs. Automatic runs and "Run now" share this cap. Requirements that already have a task, are blocked by the baseline, or are skipped at dispatch time do not use up a slot, and the rest wait for a later run. `lastPulled` still records the number of all matching candidates, and `lastDispatched` records the number actually triggered this time. AI scheduled tasks do not use this setting.

An AI scheduled task (`skipDispatch=true`) has the fields `id`, `name`, `enabled`, `projectId`, `assistantPrompt`, `assistantModel`, `ownerUserId`, and `intervalSec` or `cron`. When triggered, it opens one Full access conversation round as the user who saved it, using the task's prompt. The model catalog is read through `GET /api/assistant/models?schedule=1`.

AI scheduled tasks always use auto-execute mode and are unaffected by the Studio chat approval mode, so platform writes need no per-action human confirmation.

An AI scheduled task has no separate time cap: like an ordinary conversation, the round ends when the CLI finishes or someone stops it from the conversation page, and the tool gateway ends along with the round. While a scheduled task is already running on this instance, a cron that comes due is skipped: it is not queued and not made up after the current task finishes; it waits for the next cron time. A manual run still returns `409`.

### `GET /api/schedule-jobs`

Returns all `ScheduleJob[]` with `200`, without pagination.

### `POST|PUT /api/schedule-jobs`

Creates or updates by `id`; both methods behave identically. `name` is required. The schedule is either `intervalSec` (a common interval) or a 5-field `cron` (UTC+8). An AI scheduled task needs `assistantPrompt` or a shared task version. A trigger job needs `workflowId` and optionally `useIssueWorkflow`. On update, when the request has no `blockers`, the trigger job's baseline pause state is kept.

The server binds `runAsUserId` to the signed-in user of this save. Codex and Claude Code prefer the "Account login" on that user's default personal runner, which needs Runner 0.10.2 or later and an enabled CLI. When the default machine is offline or account login is not enabled, the task runs in the cloud with the CLI and model it specifies, using that user's personal API key. When the key is missing or execution fails, the task records the specific reason. When CodeBuddy has no personal key, the platform shared key is used, and only models the admin allows can be selected. When the model is empty or `default`, the shared key's default model is used. Older tasks with no run-as identity try the personal credentials of the project Owner, then the Owner of the standalone task record, and finally the platform shared key.

Saving without credentials returns `400`. A project member without credentials can still disable a task whose execution configuration is unchanged; the server re-verifies the project and execution configuration under a row lock and then changes only `enabled` to false. If a concurrent modification makes that verification fail, it returns `409`.

For an AI scheduled task, an empty `sessionMode` opens a new conversation on every execution, while `fixed` always continues in the same conversation. When a new conversation is opened each time, `sessionKeep` sets how many recent conversations to keep (`10` / `50` / `100`, `-1` for unlimited; the default is `50` when omitted, and any other value returns `400`); older conversations are deleted after each execution, and execution records are unaffected.

An empty `id` is generated; `projectId` defaults to `platform`; `intervalSec<30` is reset to `300`. On update, if `lastRunAt` is not provided, the existing latest-run fields are kept. Success returns `200` with the job; validation and storage errors return `400`.

```bash
curl -u "$AGENTFLOW_USER:$AGENTFLOW_PASS" -X POST \
  -H 'Content-Type: application/json' \
  -d '{"name":"Auto-fix production tickets","enabled":true,"projectId":"platform","workflowId":"wf-dev","useIssueWorkflow":true,"intervalSec":3600}' \
  "$AGENTFLOW_URL/api/schedule-jobs"
```

### `DELETE /api/schedule-jobs/{id}`

Success returns `200 {"ok":true}`; a missing job or a failed deletion is usually `400`.

### `POST /api/schedule-jobs/{id}/run`

Starts one job run on the server and returns `202` with a `ScheduleJob` whose `lastStatus=running`. This HTTP call does not wait for the scan, the AI prompt, or dispatch to finish; closing the browser or disconnecting the MCP client does not cancel it. Poll `GET /api/schedule-jobs` until `lastStatus` becomes `success` / `failed` / `waiting`. Dispatched LOOPs still run as independent long-running tasks.

- Returns `409` when `AGENTFLOW_SCHEDULER_ENABLED=false` on this instance.
- Returns `409` when a scheduled task is already running on this instance.
- A missing job is usually `400`.
- Failures after the start are written to the job's `lastStatus` / `lastError` and are not returned through this POST's HTTP status code.

```bash
curl -u "$AGENTFLOW_USER:$AGENTFLOW_PASS" -X POST \
  "$AGENTFLOW_URL/api/schedule-jobs/job-1/run"
```

### `POST /api/schedule-jobs/{id}/enabled`

Enables or disables the job's scheduling. The request body is `{"enabled": true|false}`, and `200` returns the updated `ScheduleJob`. It changes only `enabled`: the prompt, run-as identity (`runAsUserId`), and session mode stay unchanged, and an execution that is currently running is not interrupted. It requires write access to the project (a read-only member gets `403`), a missing job returns `404`, and a missing `enabled` returns `400`.

```bash
curl -u "$AGENTFLOW_USER:$AGENTFLOW_PASS" -X POST -H 'Content-Type: application/json' \
  -d '{"enabled":false}' "$AGENTFLOW_URL/api/schedule-jobs/job-1/enabled"
```

### `GET /api/schedule-job-executions`

Returns execution records `ScheduleJobExecution[]`, newest start first. Each run (scheduled trigger or manual run) has one record, with `status` (running / success / failed / waiting), `error`, `durationMs`, the candidate and dispatch counts, an AI reply summary, and the dispatched `runs[]` (`issueId`, `runId`). Each job keeps its latest 200 records, and they are deleted together with the job. AI executions carry a `sessionId`. Execution records outlive conversations (conversations are cleaned up by `sessionKeep` and the retention period and can also be deleted manually), so the list checks on every read whether the conversation still exists and returns `sessionGone: true` when it does not. This field is computed only at read time and is never written to the record; executions in progress are not marked.

When an execution is claimed, a 32-character hexadecimal `traceId` is generated and written to the job's `lastTraceId` and to every scheduler log line for that execution (`schedule job <id> trace=<traceId>: …`), so you can search the server logs for the cause of a failure by it. The platform tool `schedule_job_executions_list` (available through `/mcp` and the Studio assistant) maps to this endpoint; when you paste a copied trace ID to the assistant, it looks up that execution by `query.traceId`. When the service restarts, an execution that was still running before the restart is recorded as failed (with the reason that the previous run was interrupted by a service restart).

Query parameters: `projectId`, `jobId`, `status`, `traceId`, `limit` (default 100, maximum 500). Only records of jobs the caller can read are returned; a `jobId` that points to a job the caller cannot read returns `403`.

```bash
curl -u "$AGENTFLOW_USER:$AGENTFLOW_PASS" \
  "$AGENTFLOW_URL/api/schedule-job-executions?projectId=platform&status=failed"
```

### `GET /api/schedule-job-executions/dashboard`

One page of the execution-record dashboard; filtering, counting, and pagination all happen on the server. Parameters: `projectId` (required), `jobId`, `status`, `since` (RFC 3339; only executions started after it), `q` (case-insensitive; matches job name, job ID, trace ID, error, AI reply, and dispatched runs), `offset`, `limit` (default 20, maximum 100). Returns:

- `items`: the execution records on the current page, newest start first, with the same fields as above (including `sessionGone`);
- `total`: the number of records matching the filters;
- `overview.current` / `overview.previous`: `total`, `finished`, `success`, `failed`, `running`, and `avgMs` for the last 7×24 hours (including the current hour) and the 7×24 hours before that; it varies only with `jobId`. Finished executions come from the hourly cumulative statistics table `schedule_job_execution_stats` (kept for 30 days and deleted together with the job), which is not affected by each job keeping only 200 records; executions in progress are counted from the records;
- `records`: the total number of records kept for the project; `recentFailed`: the project's failure count over the last 7 days (for the tab badge).

A missing `projectId` or a malformed `since` returns 400; a `jobId` that belongs to a project the caller cannot access returns 403. The statistics table starts accumulating after deployment. When upgrading, after backing up and stopping the platform, you can run `migrations/039_schedule_execution_legacy_stats.sql` by hand to backfill still-retained old executions into the missing hourly buckets; the script does not overwrite existing buckets, refuses to backfill when it finds a partial overlap, does not rebuild records that were already cleaned up, and does not infer old tokens.

The optional `model`, `usage`, and `costCny` on an AI execution record hold this generation's consumption and cost estimate, including retries and calls reported before a failure, but not earlier executions of the same fixed conversation or downstream LOOPs. A missing `usage` means nothing was reported. `overview.current` / `overview.previous` additionally return `metered`, `tokens` (`total`, `input`, `output`, `cacheRead`, `cacheWrite`), `avgTokens`, `priced`, and `costCny`. `tokens.total` prefers the total the model reported, and otherwise is input plus output; the cache breakdown is not added in again. `avgTokens` averages only executions that reported usage, and `priced` counts only executions whose cost can be estimated.

```bash
curl -u "$AGENTFLOW_USER:$AGENTFLOW_PASS" \
  "$AGENTFLOW_URL/api/schedule-job-executions/dashboard?projectId=platform&status=failed&offset=0&limit=20"
```

Scheduled dispatch freezes the integration-branch context and avoids running the same requirement twice. Whether a requirement was clarified does not affect dispatch. Worker signals, instance leases, and sandbox reclamation are internal mechanisms and are not part of the public scheduling API.
