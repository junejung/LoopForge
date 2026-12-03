# Execution summary contract

`POST {AGENTFLOW_URL}/api/insights/v1/ingest`, with the data source token from the environment variable as the Bearer Authorization. Send it with the bundled script; do not expand the token by hand.

## File structure

The following is a format example, not real usage. The host must supply the execution ID, the times and the metered values:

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

- `id/externalExecutionId/workflow.id/workflow.name`: required, at most 256 UTF-8 bytes each; a rerun uses a new execution ID, and a report retry reuses the original ID.
- `type` is fixed to `workflow_execution`. `status` supports only `succeeded/failed/cancelled`.
- Times are RFC3339 with a time zone. The start must not be earlier than 2000, and the end must not be earlier than the start or more than 5 minutes after the current time. Statistics use the finish time; the server generates the receive time.
- `externalUserId` is optional (at most 128 bytes) and must already be mapped to a project member in the data source; omit it when there is no responsible user.
- `url` is optional (at most 2048 bytes): an HTTP(S) link to the execution in the original system, without a username or password.
- `executionDurationMs` is optional, a non-negative integer up to 315360000000, and is the sum of active node durations; omit it when unknown, and never substitute wall-clock time.
- `usage` must have 1-64 items, one per provider/model. The source and the real model name are required, at most 128 bytes each. Sum multiple calls to the same model first, to avoid adding up a vendor's cumulative snapshots.
- Input/output tokens must be real measurements: non-negative integers, each at most 10^12. Input **includes** cache reads and writes, and output **includes** reasoning; the server computes the total as input plus output. If the vendor's input excludes cache, add the cache back first; if it already includes it, do not add it again. The sum of cache reads and writes must not exceed the input, and reasoning must not exceed the output.
- The cache/reasoning breakdown may be omitted, which means not provided and does not affect the real input/output totals. Amounts are always in USD; `reported/estimated` need a real reported or traceable estimated non-negative amount, at most 10^9; `unknown` uses `costUsd: null`. Never assume a missing cost is zero.
- Do not fill in `projectId/sourceId/responsibleUserId/totalTokens`: the server determines ownership and totals. Do not send prompts, source code or full logs.

The file is at most 1 MiB. The server constrains record IDs and execution IDs per source, and accepted records cannot be overwritten: 201 accepted and 200 duplicate both count as success; 409 means the facts conflict with an existing record, fixing it needs a manual check, and this version has no overwrite API. HTTP 4xx responses are not retried automatically (except 429).
