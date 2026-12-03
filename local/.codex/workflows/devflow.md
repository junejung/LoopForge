# Codex DevFlow

`.codex/` is the standalone Codex workflow asset set; it is not a symlink or a runtime proxy for `.codebuddy/`.

## Asset boundary

Codex devflow reads only:

- `.codex/assets/devflow.defaults.yaml`
- `.codex/runtime/start-workflow.md`
- `.codex/runtime/workflow-state-spec.md`
- `.codex/skills/superpowers/brainstorming/SKILL.md`
- `.codex/agents/*.md`
- `.codex/agents/devflow-*.toml`
- `.codex/rules/*.mdc`
- `.codex/checklists/*.md`
- `.codex/skills/devflow-codex/SKILL.md`

`.codebuddy/` is reserved for CodeBuddy. The Codex workflow must not read the agents, rules, runtime, commands, hooks, or settings
of `.codebuddy/` at runtime.

For medium/large requirements, the main Codex thread must first run TASK-01: read and use
`superpowers:brainstorming` for requirement analysis and clarification, write the artifact to
`artifacts/{task_slug}/01-requirement/requirement-report.md`, and only then move on to TASK-02.
The small path goes to SOLO and does not run TASK-01.

## Codex adaptation differences

- Codex does not register the repository's `slash start-devflow` command.
- Trigger it with `$devflow-codex start ...` or in natural language.
- The main Codex thread is responsible for orchestration.
- From TASK-02 onward, role agents must be dispatched with Codex `multi_agent_v1.spawn_agent`.
- Do not use `team_create`, `send_message`, or `team_delete`.
- `workflow-state.json` is the only state for stage handoff, recovery, and audit.

## Recovery checks

When a new thread cannot recognize the skills, check:

1. Whether `.agents/skills/devflow-codex` points to `../../.codex/skills/devflow-codex`
2. Whether `.agents/skills/superpowers-brainstorming` points to `../../.codex/skills/superpowers/brainstorming`
3. Whether `.codex/skills/devflow-codex/SKILL.md` exists with permissions `644`
4. Whether `.codex/skills/superpowers/brainstorming/SKILL.md` exists
5. Whether `.codex` is a real directory rather than a symlink to `.codebuddy`
