# Claude Code DevFlow

`.claude/` is the standalone Claude Code workflow asset set; it is not a symlink or a runtime proxy for `.claude/`.

## Asset boundary

Claude Code devflow reads only:

- `.claude/assets/devflow.defaults.yaml`
- `.claude/runtime/start-workflow.md`
- `.claude/runtime/workflow-state-spec.md`
- `.claude/skills/superpowers/brainstorming/SKILL.md`
- `.claude/agents/*.md`
- `.claude/agents/devflow-*.toml`
- `.claude/rules/*.mdc`
- `.claude/checklists/*.md`
- `.claude/skills/devflow-codex/SKILL.md`

`.claude/` is reserved for CodeBuddy. The Claude Code workflow must not read the agents, rules, runtime, commands, hooks, or settings
of `.claude/` at runtime.

For medium/large requirements, the main Claude Code thread must first run TASK-01: read and use
`superpowers:brainstorming` for requirement analysis and clarification, write the artifact to
`artifacts/{task_slug}/01-requirement/requirement-report.md`, and only then move on to TASK-02.
The small path goes to SOLO and does not run TASK-01.

## Claude Code adaptation differences

- Claude Code does not register the repository's `slash start-devflow` command.
- Trigger it with `$devflow-codex start ...` or in natural language.
- The main Claude Code thread is responsible for orchestration.
- From TASK-02 onward, role agents must be dispatched with Claude Code `Agent`.
- Do not use `team_create`, `send_message`, or `team_delete`.
- `workflow-state.json` is the only state for stage handoff, recovery, and audit.

## Recovery checks

When a new thread cannot recognize the skills, check:

1. Whether `.agents/skills/devflow-codex` points to `../../.claude/skills/devflow-codex`
2. Whether `.agents/skills/superpowers-brainstorming` points to `../../.claude/skills/superpowers/brainstorming`
3. Whether `.claude/skills/devflow-codex/SKILL.md` exists with permissions `644`
4. Whether `.claude/skills/superpowers/brainstorming/SKILL.md` exists
5. Whether `.claude` is a real directory rather than a symlink to `.claude`
