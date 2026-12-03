# CLI execution diagnostics and fault localization (v2)

Date: 2026-11-13. Baseline: `43265cd`.

The original problem: when a CLI hung or failed, most errors were collapsed into a generic "AI assistant generation failed" message. stderr and tool errors stayed in server logs only, and the next retry overwrote the per-session generation record.

This proposal evolves in two steps into a self-explanatory, offline `version: 2` diagnostics archive. The UI shows a clear, safe error category with a suggested fix, and the single JSON file a user exports carries the **environment versions, process lifecycle, platform MCP gateway tool records, termination reason, timeline, and an evidence-boundary assessment**. With that file in hand, you can scope and locate the problem without access to the running system. As requested, the running UI does not add silent reminders such as "running for X minutes" or "no progress for Y minutes", so long-running tasks are not affected.

## User experience

- **Specific error card**: a failed reply shows the cause, a stable error code, and a recommended action, with "View details", "Copy diagnostics", and "Download diagnostics" actions. The failure card stays in the conversation even when the CLI failed with no output at all.
- **Traceable zero-output stops**: running and successful replies offer a compact, on-demand "Diagnostics" entry. If the user clicks "Stop" after a long stretch with no output, the "Diagnostics" entry stays below the current round even though no empty chat message was written, so the snapshot can still be copied or downloaded.
- **Structured detail view**: expanding the details shows the automatic diagnosis (`assessment`), the evidence and its known gaps, the end reason (`termination`), the run instance and versions (`environment`), per-invocation CLI version, endpoint, process state, signal, output line counts, and last output time, tool and gateway errors (`tools`), a collapsible execution timeline (`timeline`), and the head and tail of stderr.
- **Retries keep the evidence**: diagnostics are persisted per `generationId` for each round, so after a retry or a continued conversation you can still export the diagnostics file for any earlier failed round.

## Diagnostics file structure (version 2)

```text
GET /api/assistant/sessions/:id/generations/:generationId/diagnostics
GET /api/assistant/sessions/:id/generations/:generationId/diagnostics?download=1
```

A single exported JSON file covers these core dimensions:

1. **Environment and instance (`environment` + per-invocation config)**
   - Platform side: `platformVersion`, `revision`, `modified`, `goVersion`, `os`, `arch`, `instanceId`, `instanceStartedAt`. Key server-side diagnostic logs all carry `diagnostic=<generationId> instance=<instanceId>`, so multi-replica deployments can correlate backend logs within seconds.
   - Invocation side (`attempts[]`): `cliVersion`, `versionSource` (`managed_inventory` / `package_metadata` / `native_handshake` / `not_reported`), `binarySource` (`explicit_override` / `managed_inventory` / `discovered`), `endpoint` (scheme and host only, with no path, credentials, or query parameters), `protocol`, `effort`, `nativeSessionId`, `nativeTurnId`.
2. **CLI process state (`attempts[].process`)**
   - Records `pid`, `state` (`not_started` / `running` / `start_failed` / `exited` / `unknown_after_interruption`), `startedAt`, `finishedAt`, `signal` (captures system signals such as SIGKILL and SIGTERM), `userCpuMs`, `systemCpuMs`, `stdoutLines`, `stderrLines`, `firstStdoutAt`, `lastStdoutAt`, `firstStderrAt`, `lastStderrAt`.
   - Combined with the timeline events `cli.initialized`, `model.turn_started`, `model.first_output_delta`, and `protocol.result_received`, this distinguishes "stuck at process start", "stuck at handshake or MCP listing", "stuck waiting for the model's first chunk", and "stream dropped midway" without capturing any content.
3. **Tool and platform MCP gateway calls (`tools[]`)**
   - Covers both CLI protocol reports (`source: "cli"`) and requests actually received by the platform's session MCP gateway (`source: "gateway"`), automatically linked to the current `attemptId`.
   - Records `mcp.gateway_initialized`, `mcp.tools_listed` (with tool count and duration), and `mcp.upstream_catalog_failed` (a failure to fetch the tool catalog from an external TAPD or Gongfeng MCP server is no longer silently swallowed).
   - Redacted error excerpts, `statusCode`, `requestId`, and `traceId` are extracted only when a tool fails; input parameters and response bodies of successful tools are never retained. Tools that had not finished when the run was interrupted are marked `unfinished`, which pinpoints the external tool call that hung.
4. **Flush-resistant first-error retention (`firstError`, `firstStderr`, `dropped`)**
   - Keeps the first 8 lines as `firstStderr` and the last 20 lines of `stderr`, so later retries cannot wash out the initial error.
   - Automatically parses `sampling_error` from structured stderr (for example, an upstream `401` or `429` and its `request id` on the first retry), filters harmless Codex stream-ordering logs (such as `without active item`), and promotes a generic placeholder reconnect notice (`Reconnecting...`) to the first substantive error event stored in `firstError`.
   - Every truncated item is counted by category in `dropped`.
5. **Termination attribution and offline self-explanatory assessment (`termination`, `lastCheckpointAt`, `assessment`, `coverage`)**
   - Distinguishes `USER_CANCELLED` (the user stopped the run; if `firstError` was captured before the stop, it is surfaced proactively), `USER_STEER` (redirected mid-run), `WORKSPACE_LEASE_LOST` (workspace lease renewal failed), `CHECKPOINT_FAILED`, `GENERATION_SUPERSEDED`, `SERVER_PANIC`, and `CHECKPOINT_LOST` (no run-instance heartbeat for more than 45 seconds, with `lastCheckpointAt` attached).
   - `domain.AnalyzeAssistantDiagnostics` is purely deterministic and runs offline. It keeps three things separate: the **observed evidence (`evidence`)**, the **causes that cannot be determined from this file alone because of its boundaries (`unknowns`)**, and the **next troubleshooting steps (`nextSteps`)**. It never invents a root cause or fabricates a distributed `traceId`.

## Storage and privacy boundaries

- Adds a manually applied migration script, `migrations/029_assistant_diagnostics.sql`, following the repository rule that startup code does no seeding or data backfill.
- Access control matches that of non-content conversation attachments: it verifies the login state and the project or conversation access scope. The read-only link for a public project conversation exposes only a fixed-text summary, never detailed diagnostic excerpts.
- Redaction covers user-supplied and platform-injected API keys, agent CLI keys, Git tokens, refresh tokens, Authorization headers, common password and secret key-value pairs, PEM private keys, URL query parameters and credential segments (including `/mcp/` conversation token paths), absolute local paths, and ANSI control sequences. Prompts, reasoning text, tool parameters, successful tool output, environment variables, and full stdout are not collected.
