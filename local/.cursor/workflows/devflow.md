# Cursor DevFlow

`.cursor/` is the standalone Cursor workflow asset set; it is not a symlink or a runtime proxy for `.cursor/`.

## Asset boundary

Cursor devflow reads only:

- `.cursor/assets/devflow.defaults.yaml`
- `.cursor/runtime/start-workflow.md`
- `.cursor/runtime/workflow-state-spec.md`
- `.cursor/skills/superpowers/brainstorming/SKILL.md`
- `.cursor/agents/*.md`
- `.cursor/agents/devflow-*.toml`
- `.cursor/rules/*.mdc`
- `.cursor/checklists/*.md`
- `.cursor/skills/devflow-codex/SKILL.md`

`.cursor/` is reserved for CodeBuddy. The Cursor workflow must not read the agents, rules, runtime, commands, hooks, or settings
of `.cursor/` at runtime.

For medium/large requirements, the main Cursor thread must first run TASK-01: read and use
`superpowers:brainstorming` for requirement analysis and clarification, write the artifact to
`artifacts/{task_slug}/01-requirement/requirement-report.md`, and only then move on to TASK-02.
The small path goes to SOLO and does not run TASK-01.

## Cursor adaptation differences

- Cursor does not register the repository's `slash start-devflow` command.
- Trigger it with `$devflow-codex start ...` or in natural language.
- The main Cursor thread is responsible for orchestration.
- From TASK-02 onward, role agents must be dispatched with Cursor `Task`.
- Do not use `team_create`, `send_message`, or `team_delete`.
- `workflow-state.json` is the only state for stage handoff, recovery, and audit.

## Recovery checks

When a new thread cannot recognize the skills, check:

1. Whether `.agents/skills/devflow-codex` points to `../../.cursor/skills/devflow-codex`
2. Whether `.agents/skills/superpowers-brainstorming` points to `../../.cursor/skills/superpowers/brainstorming`
3. Whether `.cursor/skills/devflow-codex/SKILL.md` exists with permissions `644`
4. Whether `.cursor/skills/superpowers/brainstorming/SKILL.md` exists
5. Whether `.cursor` is a real directory rather than a symlink to `.cursor`
