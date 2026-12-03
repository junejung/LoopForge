# Claude Code adapter

Use only when the current Claude Code session actually provides the `Agent` tool. Custom subagents do not inherit the main session's history and cannot dispatch further subagents, so the coordinator must supply the full stage prompt and handle all helper dispatch.

1. Run `python3 <SKILL_ROOT>/scripts/install_adapter.py --adapter claude --project-root . --refresh-managed`, and confirm that `.claude/agents/` contains only the two DevFlow-managed executors and that `.claude/skills/` points to the same canonical skill. After the top-level skills directory is first created, restart Claude Code; you can also check the agent definitions with `/agents`.
2. For medium/large, initialize with `--execution-mode isolated --host-adapter claude`.
3. REQUIREMENT runs `prepare --emit-prompt → start`; the main agent invokes `/devflow-clarify-requirements` and fills in the requirement report, then runs `finish`; never start a requirement-analysis subagent.
4. For the other agent stages in the route, after generating the prompt with `prepare --emit-prompt`, use the `Agent` tool to pick `devflow-stage-executor` and create a new subagent; require it to run in the foreground, and if the host still moves it to the background, wait for the completion notification and never `finish` early. Register the real ID with `assign --executor-type devflow-stage-executor --dispatch-tool agent`, then complete the lifecycle.
5. For read-only research, pick `devflow-research-helper` and register it with `helper --executor-type devflow-research-helper --dispatch-tool agent`. SUMMARY is run by the main agent and creates no subagent.

Never reuse the same agent ID across stages. Do not rely on automatic delegation to guess roles, and do not let a stage subagent create helpers in a nested way.
