# Runtime core

Keep the flow semantics host-independent and delegate the agent lifecycle to the selected host adapter.

## Abstract operations

An isolated runtime must provide:

1. `spawn(role, prompt) -> executor_id`: create a real, brand-new agent and return the identifier the host issued.
2. `send(executor_id, message)`: send additional input without changing the agent's identity.
3. `wait(executor_id)`: wait for completion or a structured handoff.
4. `close(executor_id)`: release the agent when the stage no longer needs a retry.
5. `spawn_helper(role, bounded_prompt) -> executor_id`: create a read-only code research or knowledge research helper.

Never substitute a self-made label for the ID the host returned. The coordinator may call the state script, ask the user questions, validate artifacts, and dispatch tasks, but must not produce the artifacts of isolated stages.

## Adapter selection

- CodeBuddy provides `task|team_create|send_message|team_delete|use_skill`: load [adapters/codebuddy/adapter.md](../adapters/codebuddy/adapter.md) and use the team-member topology; never treat an ordinary task subagent as a stage executor.
- Codex provides `spawn_agent|send_message|wait_agent`: load [adapters/codex/adapter.md](../adapters/codex/adapter.md).
- Hermes Agent provides `delegate_task`: load [adapters/hermes/adapter.md](../adapters/hermes/adapter.md) and use the delegation-spawn topology; register only the `delegation_id` (or equivalent handle) the host returned as the executor ID.
- With no supported lifecycle API: first report the limitation and record `fallback_reason`; only then may you use `single-context`.

An isolated flow may choose only one adapter. Unless an adapter explicitly provides a bridge, do not mix the project's native flow with this state machine. An adapter implements only `spawn/send/wait/close` and must not copy or rewrite the core state, templates, or rule semantics.
