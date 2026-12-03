# AI scheduled task permissions

This branch is based on master `1909b172` (2026-11-04). The AI scheduled task entry point has been split out of the requirements page. `/api/schedule-jobs` still uses `skipDispatch` to tell prompt tasks from trigger configurations, so existing records need no migration.

Per a later requirement, AI scheduled tasks now reuse the "Full access" policy of the home page AI chat and no longer apply any scheduled-task-specific LOOP restrictions.

| Capability | Current behavior |
| --- | --- |
| Platform reads and writes | Shares `assistantExecModeForApproval(AssistantApprovalAuto)` with home page Full access. Writes take effect immediately, with no per-item confirmation. |
| LOOP | Can start a LOOP from the prompt, retry a LOOP, publish a flow, and manage and run trigger configurations. `DeferSOP` is no longer set. Existing project access checks, run state, and concurrency rules are still enforced by the same platform API. |
| Workspace and browser | Shares the home page `AgentToolAssistant` gateway, which provides workspace open, read/write, command, MR submission, and browser tools. Before execution, a schedule-originated conversation is created and the workspace binding can be persisted; a lease is maintained during execution and the workspace is saved and released at the end. |
| MCP | Uses the HTTP / SSE MCP servers that the run-as account has installed in the current project and in its personal settings. Tool discovery and call policy match the home page; stdio MCP is not supported. |
| Skill | Same as the home page: built-in Skill tools are not additionally disabled. After a LOOP starts, its nodes load the skills bound to their roles as before. Neither the home page nor scheduled conversations offer standalone platform skill binding or automatic loading, and this change does not add such a mechanism. |
| Results and artifacts | Supports natural-language results and the same draft-submission fallback as the home page. After the CLI is terminated, results are still persisted under Full access and any already-submitted result is kept. Workspace attachments and browser screenshots are written to the scheduled conversation. |

The run-as identity is whoever last saved the task. For older tasks with no bound identity, personal credentials are looked up in this order: project Owner, then the Owner of the standalone task record. Codex and Claude Code prefer the "Account login" on the run-as account's default personal runner, which requires Runner 0.10.2 or later and the matching CLI enabled. If the default machine is offline or account login is not enabled, the task falls back to the API key the run-as account entered in its personal settings and runs in the cloud with the selected CLI and model. A missing key or a failed run is recorded with the specific reason. CodeBuddy can use the platform shared key when the personal key is missing, with models limited to the list the admin allows. Usable credentials are validated on save.

Tool access scope is determined by the run-as account and the project. An AI scheduled task can set a per-round time limit, `timeoutMinutes` (1-240 minutes, default 30; existing tasks use the default automatically). The task keeps running after the page is closed until the CLI finishes, the limit is reached, or a user stops it on the conversation page. A timeout stops the CLI and that round's MCP calls and shows the failure reason in the execution record. A LOOP that has already been dispatched continues on its own lifecycle.

A scheduled prompt calls `runs_start` or `issues_dispatch` directly to get a run ID; retrying through `runs_retry` reuses the original run ID. If the model puts these operations into a draft that ends the conversation, the platform has it continue the round and call the corresponding tool directly. When the prompt asks to wait for a LOOP result, use `runs_wait` with that ID. The server waits at most 25 seconds per call and returns as soon as it sees success, failure, cancellation, awaiting human action, or paused. If the window expires while the run is still going, it returns `timedOut: true` and the caller can keep waiting on the same run.

Because tasks run with the saving user's (or the project Owner's) identity and Full access, creating, editing, running now, and deleting through `/api/schedule-jobs` all require project write access (Owner, platform admin, or a non-viewer member). The list returns only tasks in projects the caller belongs to; saving by id checks both the original project and the target project. The run-as identity is decided only by the server, so `ownerUserId` and `runAsUserId` in a request have no effect. A task whose project record no longer exists can be managed only by a platform admin or the task's original Owner.

## Implementation and verification

- `internal/httpapi/assistant_schedule.go`: picks the run-as account based on the selected model's CLI and passes the per-round time limit to the conversation run.
- `internal/httpapi/assistant_tasks.go`: a scheduled task opens one ordinary conversation round (`executeGeneration` -> `POST /api/assistant/chat`); the system prompt, skills, streaming, and stop all follow the home page path. The result is written back to the task when the round finishes.
- `internal/httpapi/agent_tool_session.go`: the tool gateway ends with the current round, and in-flight calls are canceled with the run.
- `TestScheduledAssistantCanDispatchSOP`: calls the real platform dispatch endpoint through the scheduled execution path, using in-memory test data and a LOOP that contains only an approval node.
- `TestScheduledAssistantNativeGatewayKeepsWorkspaceAndTerminalReply`: simulates the CLI submitting its final reply through the local loopback gateway, and verifies the pre-run conversation, lease controller initialization, binding, and attachment retention.

Trigger configurations can still scan requirements by status and auto-dispatch a LOOP after the baseline gate passes; an AI scheduled task can also start a LOOP proactively from its prompt. This permission change requires no database migration and no change to any live environment.
