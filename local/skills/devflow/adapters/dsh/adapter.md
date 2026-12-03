# DeepSeek Harness adapter

Supports the current stable version and later DSH versions that still provide the public `subagent` tool; it is not tied to a private version number.
A profile without that tool can still run, but medium/large must record the reason and downgrade to
`single-context`.

DSH creates independent stage executors through the `subagent` tool. Every stage must use a new sub-agent,
and the sub-agent name returned by the tool is registered with `workflow_state.py` as the `executor_id`.

## Capability mapping

1. `spawn(role, prompt) -> executor_id`: call `subagent` with the full stage prompt; the returned
   sub-agent name is the `executor_id`.
2. `wait(executor_id)`: end the current turn and wait for DSH to deliver the sub-agent completion notification automatically.
3. `close(executor_id)`: the host reclaims a DSH sub-agent once it completes, so no extra call is needed.
4. `spawn_helper(role, bounded_prompt) -> executor_id`: likewise use `subagent`, with the read-only scope
   limited explicitly by the prompt.

DSH has no LoopForge-specific send/close lifecycle API. Do not fabricate an executor ID, and do not mark
ordinary current-context work as isolated; if the current session has no `subagent` tool, you must downgrade to
`single-context` with a specific reason and record `fallback_reason`.

## Entry points

After installing the Portable skill, use `/devflow <request>` in DSH, or initialize a task through the LoopForge DSH plugin's
`/loopforge start <request>`. Task state and artifacts are stored under the project's
`artifacts/<task_slug>/`; when manual confirmation is needed, the plugin shows the stage awaiting approval and the approval command.
