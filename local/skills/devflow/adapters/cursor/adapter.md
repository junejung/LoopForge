# Cursor adapter

Use only when the current Cursor session actually provides `Task`. When a Cursor version, model, or team policy makes `Task` unavailable, stop and explain; never mark an isolated state as executed.

1. Run `python3 <SKILL_ROOT>/scripts/install_adapter.py --adapter cursor --project-root . --refresh-managed`, and confirm that `.cursor/agents/` contains only the two DevFlow-managed executors and that `.cursor/skills/` points to the same canonical skill; if the current session does not discover the new definitions, reopen the session.
2. For medium/large, initialize with `--execution-mode isolated --host-adapter cursor`.
3. REQUIREMENT runs `prepare --emit-prompt → start`; the main agent invokes `devflow-clarify-requirements` and fills in the requirement report, then runs `finish`; never start a requirement-analysis subagent.
4. For the other agent stages in the route, after generating the prompt with `prepare --emit-prompt`, create a new foreground subagent with `Task(subagent_type="devflow-stage-executor", prompt=<full prompt>)`; do not let the stage executor keep dispatching in a nested way. Register the real ID with `assign --executor-type devflow-stage-executor --dispatch-tool task`, then complete the lifecycle.
5. Read-only research uses `devflow-research-helper`, registered with `helper --executor-type devflow-research-helper --dispatch-tool task`. SUMMARY is run by the main agent and creates no subagent.

Never reuse the same Task ID across stages. When Task returns asynchronously, use the host's wait capability to get the final result before running `finish`.
