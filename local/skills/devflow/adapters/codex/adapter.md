# Codex adapter

Use when Codex provides `spawn_agent`, `send_message`, and `wait_agent`.

1. Confirm that `devflow-clarify-requirements` is discoverable; when it is missing, stop and report, and do not improvise a substitute interview.
2. REQUIREMENT runs `prepare --emit-prompt → start`; the main agent invokes `devflow-clarify-requirements` and fills in the requirement report, then validates and runs `finish`; never create a requirement-analysis agent.
3. For the other agent stages in the route, first use `prepare --emit-prompt` to prepare and generate the prompt in one step, then create a brand-new generic agent; the logical role is injected by the prompt, and the host is not required to have an agent definition with the same name.
4. Register the real ID returned by `spawn_agent` with `assign --executor-type dynamic --dispatch-tool spawn_agent` and call `start`; after waiting for the handoff and validating, call `finish`. The coordinator must not write on its behalf.
5. Use different IDs for different stages; a retry of the same stage may reuse the original agent. Never use `devflow-code-reviewer` before REVIEW.

For a read-only research helper, first generate a bounded prompt, then create it and register it with `helper --executor-type dynamic --dispatch-tool spawn_agent`.

When collaboration tools are unavailable, report the limitation first; only with explicit authorization may you downgrade to `single-context`.
