# Pi adapter

pi is built on Agent Skills and provides the `subagent` tool through the `npm:pi-subagents` extension. Install it first:

```bash
pi install npm:pi-subagents
```

Without that tool there is no usable lifecycle API, and you can only downgrade to `single-context` per [runtime-core.md](../../references/runtime-core.md),
and must not mark the downgraded state as `isolated`.

## Capability mapping

A foreground `subagent` call (`async: false`) starts an independent child session and blocks until it returns, which is the `spawn` topology:

1. `spawn(role, prompt) -> executor_id`: call
   `subagent { agent: "delegate", task: "<full stage prompt>" }`; the `Mission: <uuid> (completed)` in the returned content
   is the `executor_id` issued by the host.
2. `wait(executor_id)`: a foreground call is itself blocking, so returning means the child session is done.
3. `close(executor_id)`: foreground mode needs no explicit close; in async mode, use pi-subagents' fleet/stop capability.
4. `spawn_helper(role, bounded_prompt) -> executor_id`: call a read-only built-in agent, for example
   `subagent { agent: "scout", task: "<bounded research prompt>" }`, and use the returned `Mission` UUID as the helper id.
5. `send(executor_id, message)`: foreground mode does not support appending messages to a finished child session. When you need to add input or retry,
   start a brand-new `subagent` instance and `assign` again; never reuse a finished Mission id.

## Steps

1. Confirm that `pi-subagents` is installed and the current session can see the `subagent` tool; when it is missing, stop and report,
   and do not improvise a substitute tool.
2. For medium/large, initialize with `--execution-mode isolated --host-adapter pi`.
3. REQUIREMENT runs `prepare --emit-prompt → start`; the main agent invokes `devflow-clarify-requirements`
   and fills in the requirement report, then runs `finish`; never create a requirement-analysis subagent.
4. For the other agent stages in the route, first use `prepare --emit-prompt` to generate the full prompt in one step, then call
   `subagent { agent: "delegate", task: "<prompt>" }` to create a brand-new child session, take the `executor_id` from the returned `Mission: <uuid>`,
   register it with `assign --executor-type dynamic --dispatch-tool subagent`, run `start`, then
   after it returns, validate the artifacts and run `finish`. The coordinator must not write isolated-stage artifacts on its behalf.
5. Read-only research uses `subagent { agent: "scout", task: "<bounded prompt>" }`, registered with `devflow-code-explorer` or
   `devflow-knowledge-retriever` as the audit role through `helper --executor-type dynamic --dispatch-tool subagent`.
   Never use `devflow-code-reviewer` before REVIEW.

Use a different `Mission` UUID for each stage. Because foreground mode does not support `send`, a retry of the same stage must dispatch a new instance and register it again,
and must never reuse a finished id in the state.
