# Codex DevFlow Guide

`.codex/` holds the native Codex devflow workflow assets. At runtime Codex reads
only this directory and does not depend on `.codebuddy/`.

## How to start

In Codex, trigger it in natural language or by skill name:

```text
$devflow-codex start <requirement description>
```

Equivalent examples:

```text
Run this requirement with devflow: ...
Execute it with Codex devflow: ...
$devflow-codex status <task_slug>
$devflow-codex resume <task_slug>
$devflow-codex abort <task_slug>
```

Codex does not automatically register the repository's slash commands in the `/` menu, so use the skill name
or natural language to trigger it.

## Runtime boundary

At runtime, Codex devflow reads only the following local assets:

- `.codex/skills/devflow-codex/SKILL.md`
- `.codex/skills/superpowers/brainstorming/SKILL.md`
- `.codex/skills/knowledge-distillation/SKILL.md`
- `.codex/assets/devflow.defaults.yaml`
- `.codex/assets/workflow-state-template.json`
- `.codex/runtime/start-workflow.md`
- `.codex/runtime/workflow-state-spec.md`
- `.codex/agents/*.md`
- `.codex/rules/*.mdc`
- `.codex/checklists/*.md`

`.codebuddy/` is the runtime asset copy for CodeBuddy. The two sides can keep the same flow contract, but Codex
must not read `.codebuddy/` as a runtime source during execution.

## Skill discovery

Skills in the repository are exposed to Codex through `.agents/skills/`:

```text
.agents/skills/devflow-codex -> ../../.codex/skills/devflow-codex
.agents/skills/superpowers-brainstorming -> ../../.codex/skills/superpowers/brainstorming
.agents/skills/knowledge-distillation -> ../../.codex/skills/knowledge-distillation
```

If the current Codex session has not dynamically discovered a newly added skill, the relevant agent documents fall back to
reading and executing the local `.codex/skills/.../SKILL.md`.

## Workflow state

Each run creates:

```text
artifacts/{task_slug}/
  workflow-state.json
  workflow-summary.md
  01-requirement/
  02-design/
  03-code/
  04-e2e/
  05-knowledge/
  01-solo/
```

`workflow-state.json` is the only persisted handoff state. Every stage must read it before starting and
write it back when done. When a stage completes, update at least:

- the `stages.<stage>` fields it owns
- `current_stage`
- `last_event`
- `next_target`
- `updated_at`

`current_stage` stays on the stage that just completed; the next routing step is expressed through `last_event` and
`next_target`.

## Stage routing

Small requirements take the solo path:

```text
PHASE-0 -> SOLO -> workflow_completed
```

Medium/large requirements take the multi-agent path:

```text
PHASE-0
  -> TASK-01 main requirement clarification
  -> TASK-02 architect technical design
  -> TASK-03 developer code implementation
  -> CODE-REVIEW code-reviewer code review
  -> TASK-04 test-engineer E2E verification
  -> TASK-05 knowledge-engineer knowledge distillation
  -> leader final summary
  -> workflow_completed
```

From TASK-02 onward, stages must be dispatched through `multi_agent_v1.spawn_agent` when the tool is available. The main thread
may fall back to inline execution only when the spawn tool does not exist or returns an unavailable/not found error,
and the reason must be recorded in `workflow-state.json.decisions[]`.

## Required skills

- `devflow-codex`: the main workflow entry point.
- `superpowers:brainstorming`: TASK-01 requirement clarification for medium/large requirements.
- `knowledge-distillation`: TASK-05 reusable knowledge distillation.

TASK-01 uses the DevFlow Override in the brainstorming skill and writes its output to:

```text
artifacts/{task_slug}/01-requirement/requirement-report.md
```

TASK-01 of a medium/large requirement cannot be skipped automatically. Even if the requirement already looks clear enough,
the main thread must ask the user for one clarification or confirmation and wait for an explicit reply before
writing `TASK-01_completed` and moving on to TASK-02.

TASK-05 uses the DevFlow Override in the knowledge-distillation skill and writes its output to:

```text
artifacts/knowledge/{task_slug}.md
```

## Checking status and resuming

Checking status is read-only and does not modify any files:

```text
$devflow-codex status <task_slug>
```

Resuming reads `artifacts/{task_slug}/workflow-state.json`, keeps the existing artifacts, and continues from the
most recent unfinished or failed stage:

```text
$devflow-codex resume <task_slug>
```

When resuming, do not delete existing artifacts and do not reset `task_slug`.

## Important rules

- Do not call CodeBuddy-specific primitives such as `team_create`, `send_message`,
  or `team_delete`.
- Do not treat `.codebuddy/` as a Codex runtime source.
- Do not modify database migration files that have already been applied and are immutable by project convention.
- In TASK-03, do not write official artifacts into `04-e2e/` or `05-knowledge/`.
- For medium/large requirements, do not skip TASK-01, and do not move straight to TASK-02 on the grounds that "no further clarification is needed".
- If the knowledge-distillation instructions are unavailable, do not hand-write the TASK-05 knowledge distillation and pass it off as done;
  mark the stage as failed and write `last_error`.
