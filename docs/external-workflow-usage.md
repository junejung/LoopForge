# External Workflow Usage Reporting

An external system runs its own workflows and reports one complete summary after a run succeeds, fails, or is canceled. The data is stored separately in `insight_sources` and `insight_executions`; no platform Run is created, and nothing is executed, resumed, or delivered. Usage analytics shows tokens, cost, execution count, success rate, project, owner, model, and trends together.

## 1. Create a data source

After signing in, pick a project and go to "Usage → External data source". Project owners, maintainers, or platform admins can create, view, and revoke data sources. When creating one, set a name, a validity period (90 days by default, 365 at most), and an optional owner mapping.

- An external account must be mapped explicitly to a project member or owner; users are not inferred by matching names.
- The token is returned only at creation; the database stores only its SHA-256 digest and a display prefix.
- One token is bound to one project and one source and can be used only for the reporting endpoint; it cannot read or manage platform resources.
- Revoking blocks later writes but keeps existing statistics. When a source expires or is rotated, create a new data source; a retry of an old execution still belongs to the original data source, and the same historical execution cannot be re-reported under a new source.
- When no owner is configured, omit `externalUserId` and the statistics go under "Unassigned"; an unknown external account is rejected.

Management endpoints (using a signed-in session or a personal API token):

| Method | Path | Purpose |
|---|---|---|
| POST | `/api/insights/v1/sources` | Create; returns `{source, token}` |
| GET | `/api/insights/v1/sources?projectId=...` | List; credentials are not returned |
| DELETE | `/api/insights/v1/sources/{id}` | Revoke; history is kept |

Example create request:

```json
{"projectId":"your-project","name":"Team review pipeline","expiresInDays":90,"userMappings":{"zhangsan":123}}
```

`123` must be replaced with the platform user ID of a member of this project. Omit `userMappings` if you only need project-level statistics.

## 2. Save an execution summary

Save the following as `usage.json`, replacing the example with the real execution ID, times, and model metering:

```json
{
  "id": "build-123:completed",
  "type": "workflow_execution",
  "externalExecutionId": "build-123",
  "workflow": {"id": "code-review", "name": "Code review"},
  "externalUserId": "zhangsan",
  "url": "https://ci.example.com/build/123",
  "startedAt": "2026-10-09T02:00:00Z",
  "finishedAt": "2026-10-09T02:03:00Z",
  "executionDurationMs": 150000,
  "status": "succeeded",
  "usage": [{
    "provider": "example-provider",
    "model": "example-model",
    "inputTokens": 12000,
    "outputTokens": 3000,
    "cacheReadTokens": 2000,
    "cacheWriteTokens": 0,
    "reasoningTokens": 1000,
    "costUsd": null,
    "costStatus": "unknown"
  }]
}
```

Metering contract:

- One record is one **complete execution summary** of a run, not an increment or a session snapshot. Only `succeeded/failed/cancelled` are accepted; rerunning a workflow requires a new execution ID.
- `usage` has 1-64 entries, one per provider/model; multiple calls to the same model are summed first. The execution status or success rate per model cannot be inferred from the workflow result.
- Input includes cache read/write tokens, and output includes reasoning tokens. Total tokens = input + output, and the cache and reasoning sub-items are not added again. The adapter must first convert the vendor's raw accounting.
- Each token count is a non-negative integer no greater than 10^12; the sum of cache reads and writes must not exceed the input, and reasoning must not exceed the output.
- The raw reported cost unit is fixed as USD. `reported/estimated` require a non-negative amount (0 is a known zero cost), and `unknown` requires `costUsd: null`. When some models are unknown, the known amount is kept and the record is marked as partially unrecognized.
- `executionDurationMs` is optional and is the sum of active node durations, excluding human approval and queueing; when omitted, it does not take part in the overview's execution-duration percentiles or averages. The start and end times give the wall-clock duration.
- Times use RFC 3339 and are normalized to UTC with millisecond precision on the server; `finishedAt` assigns the run to day/week/month trends and time filters. Backfilling history is allowed, and live reads do not depend on the import time; the end time cannot be more than 5 minutes later than now.
- `url` is optional and accepts only an HTTP(S) address without credentials, used to jump back to the original system to view the execution.
- The client may not set `projectId/sourceId/responsibleUserId`; ownership comes from the credential and the admin configuration. Unknown fields are rejected, and a single request is at most 1 MiB.

## 3. Integrate a workflow through a skill

The portable skill is at `skills/report-workflow-usage/` and contains `SKILL.md`, a standalone Python reporting script, the protocol, and workflow mounting notes. An external Agent workflow can reference the skill directly; in AgentFlow, you can upload the folder or ZIP under "Skills" and then bind it to the role used by the wrap-up node.

The host injects the path of the final summary file as `AGENTFLOW_USAGE_FILE`, the URL and the secret as `AGENTFLOW_URL` and `AGENTFLOW_INSIGHT_TOKEN`, and the wrap-up node uses `$report-workflow-usage`. The skill supports an offline `--check` and refuses to report when real input/output tokens are missing.

The skill does not automatically get executor statistics or inherit the process environment; the host must provide the final file and the environment variables. To include the full consumption of the last Agent itself, the host should call the script inside the skill after that Agent exits. Native platform Runs are not reported again.

For detailed integration steps, see [Workflow integration](../skills/report-workflow-usage/references/workflow-integration.md). To build the upload package:

```sh
python3 -m zipfile -c /tmp/report-workflow-usage.zip skills/report-workflow-usage
```

## 4. Report with the script directly

Set `AGENTFLOW_INSIGHT_TOKEN` in your CI secrets, then run:

```sh
export AGENTFLOW_URL='https://your-agentflow.example.com'
python3 scripts/report-workflow-usage.py usage.json
```

The repository entry point delegates to the same script inside the skill, so the two implementations cannot drift apart. The script reads `AGENTFLOW_INSIGHT_TOKEN`, retries a bounded number of times on network errors, 429, and 5xx, refuses redirects, and never deletes the JSON file. Credentials go only in the Authorization header. In production, use HTTPS, and the gateway must let this path through to the service itself, where the data source credential does the final authentication.

You can also call `POST /api/insights/v1/ingest` directly, carrying `Authorization: Bearer <data source token>`:

- `201 {"status":"accepted",...}`: the transaction is persisted and the record is analyzable immediately.
- `200 {"status":"duplicate",...}`: a safe retry of the same source, same record ID, and same content.
- `409`: the content of the record ID changed, or the execution ID is taken by another record under the same source; the old fact is not overwritten.
- `400/413`: a field or size error; fix it and submit again.
- `401/403`: an invalid, expired, or revoked credential, or the source project has been deleted.

Both `(sourceId, id)` and `(sourceId, externalExecutionId)` are unique within a source, and database constraints and transactions guarantee idempotency across multiple instances. The first version does not support overwrite corrections, live snapshots, per-call details, or automatic cross-source deduplication; a given execution should name exactly one authoritative source, to avoid the workflow and the model gateway both reporting it.

## 5. Dashboard and statistics boundaries

"Run source" can be all, platform, or external workflows; in the API this is `/api/analytics?origin=all|internal|external`. Project, owner, time, and business-domain permission scopes all apply. External workflows are isolated by source for names and IDs, and the workflow key returned is `external:{sourceId}:{workflowId}`.

External data has no linked platform requirement, so it does not count toward requirement counts, MR deliveries, requirement sources, or requirement categories. Selecting a requirement-source filter excludes external records. Human intervention, auto-completion rate, and first-pass rate use only platform execution events; external summaries do not infer these quality metrics. External trace rows link to the original system and do not jump to a platform Run that does not exist.

New domain writes belong to `InsightsRepo` / `insightsHandlers`, and analytics reads belong to `AnalyticsRepo`. The SQL baseline is `migrations/003_external_workflow_usage.sql`, which operations runs by hand; the incremental production DDL can create missing tables and indexes, and it does not migrate data or seed automatically.

Statistics are displayed in RMB: Hy keeps the reported amount, and other models are recalculated from public list prices and the input/output/cache line items; the original reported facts are not rewritten. For the detailed definitions, see [Token cost statistics](token-pricing.md).
