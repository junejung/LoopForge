---
description: "Claude Code devflow global rules. Apply to all roles; cover configuration first, localized artifacts, role permissions, state handoff, and main-thread dispatch."
alwaysApply: true
enabled: true
---

# Global rules

## G1: Runtime asset boundary

Claude Code devflow reads only the workflow assets under `.claude/`. `.claude/` is reserved for
CodeBuddy and must not be used as a Claude Code runtime dependency.

## G2: Configuration first

`workflow-state.json` must be read before execution. Business configuration follows
`.claude/assets/devflow.defaults.yaml`.

## G3: Localized artifacts

All artifacts go under `{ARTIFACTS_ROOT}/{TASK_SLUG}/`; sharing a directory across requirements is forbidden.

## G4: The run mode cannot be switched

Once the auto/manual mode is decided it must not be switched midway; when it cannot be confirmed, fall back to manual mode by default.

## G5: Stay in your lane

Each role only does work within its responsibility; the next stage must not start before the previous stage is complete.

## G5.1: User interaction is coordinated by the main Claude Code thread

Nodes that need multi-turn clarification or user confirmation are handled directly by the main Claude Code thread. Stage roles are
dispatched through Claude Code multi-agent, produce only artifacts and stage reports, and do not hold multi-turn conversations with the user.

## G6: Artifact directory layout

Multi-agent mode:

```text
{artifacts_dir}/
  01-requirement/
  02-design/
  03-code/
  04-e2e/
  05-knowledge/
  workflow-state.json
  workflow-summary.md
```

Solo mode:

```text
{artifacts_dir}/
  01-solo/
  workflow-state.json
  workflow-summary.md
```

All Markdown artifacts should include YAML front matter:

```yaml
---
task_id: {TASK_ID}
stage: {stage identifier}
author: {role name}
date: {YYYY-MM-DD}
run_mode: {auto/manual}
---
```

### G6.4: Stage directory ownership

Only the corresponding stage may write official artifacts into a stage directory:

| Directory | Owning stage | Allowed writers |
|------|----------|------------|
| `01-requirement/` | TASK-01 | main |
| `02-design/` | TASK-02 | architect |
| `03-code/` | TASK-03 / CODE-REVIEW | developer, code-reviewer |
| `04-e2e/` | TASK-04 | test-engineer |
| `05-knowledge/` | TASK-05 | knowledge-engineer |

TASK-03 must not write official artifacts of later stages directly into `04-e2e/` or `05-knowledge/`.
If the developer needs to prepare drafts or material for a later stage, it must write them to `03-code/`, using file names
`*-draft.md` or `*-source.md`, and TASK-04/TASK-05 will turn them into official artifacts.

## G7: State handoff protocol

`workflow-state.json` is the only persisted state for stage handoff, recovery, and audit.

TASK-01 requirement clarification for medium/large must be executed by the main thread by reading and using
`.claude/skills/superpowers/brainstorming/SKILL.md`
(`superpowers:brainstorming`); delegating it to a subagent is forbidden, and so is skipping it.
Even if the requirement already looks clear enough, the user must be asked for one clarification or confirmation, and only after an explicit
user reply may `TASK-01_completed` be written and the flow routed to TASK-02.
The small path goes to SOLO and does not run TASK-01.

From TASK-02 onward, stages must be dispatched with `Agent`:

- TASK-02 architect: `explorer`
- TASK-03 developer: `worker`
- CODE-REVIEW code-reviewer: `explorer`
- TASK-04 test-engineer: `explorer`
- TASK-05 knowledge-engineer: `explorer`
- final summary leader: `explorer`

Inline fallback is allowed only when `Agent` does not exist in the tool list, or calling it returns
a "tool unavailable / not found" type of error, and the reason for the fallback must be recorded in
`workflow-state.json.decisions[]`.

When a stage starts:

1. Read the latest `workflow-state.json`.
2. Write the current stage's `status = "in_progress"`, `started_at`, and `updated_at`.

When a stage completes:

1. Write the stage artifact.
2. Update the current stage's `status`, `artifact_path`, `completed_at`, and `self_check`.
3. Write `current_stage = <the current stage>`. After completion do not leave it on the previous stage; the next step is expressed by
   `last_event` and `next_target`.
4. Write `last_event` and `next_target`.
5. Return to the main Claude Code thread to continue routing.

## G8: Main-thread dispatch protocol

The main Claude Code thread dispatches the next stage according to `.claude/assets/devflow.defaults.yaml.routing_table`:

| Trigger event | Target role |
|----------|---------|
| workflow_initialized (small) | solo-developer |
| workflow_initialized (medium/large) | main |
| TASK-01_completed | architect |
| TASK-02_completed | developer |
| TASK-03_completed | code-reviewer |
| CODE-REVIEW_passed | test-engineer |
| CODE-REVIEW_failed | developer |
| TASK-04_completed | knowledge-engineer |
| TASK-05_completed | leader |
| SOLO_overflow | main |
| *_failed | the original executing role |
| workflow_completed | main |

Never skip `workflow-state.json`, delete existing artifacts, modify immutable fields, or bypass an explicit user requirement for manual confirmation.
