---
name: devflow-codex
description: Run devflow in Codex. Use when the user mentions devflow, start/resume/status/abort devflow, the multi-agent workflow, or asks to "run it with Codex devflow".
---

# DevFlow Codex workflow

This is the native Codex workflow entry point. At runtime Codex reads only `.codex/` and does not read
`.codebuddy/`.

`.codex/` and `.codebuddy/` are two independent sets of workflow assets; they should keep the same flow contract,
but neither is a runtime dependency of the other.

## Required reading

Before starting or resuming, you must read:

1. `.codex/assets/devflow.defaults.yaml`
2. `.codex/runtime/start-workflow.md`
3. `.codex/runtime/workflow-state-spec.md`
4. For TASK-01 requirement clarification, read `.codex/skills/superpowers/brainstorming/SKILL.md`
5. For TASK-05 knowledge distillation, read `.codex/skills/knowledge-distillation/SKILL.md`
6. The `.codex/agents/<role>.md` for the current stage
7. The `.codex/rules/` and `.codex/checklists/` the current stage needs

## How to trigger it in Codex

Codex does not automatically register the command files in the repository into the `/` menu. Trigger it in natural language or with an explicit
skill name:

```text
$devflow-codex start <requirement description>...
$devflow-codex status TASK_SLUG
$devflow-codex resume TASK_SLUG
$devflow-codex abort TASK_SLUG
```

You can also just say:

```text
Run this requirement with devflow: ...
```

## Orchestration rules

- The main Codex thread is the only orchestrator.
- `workflow-state.json` is the only persisted state for stage handoff and audit.
- Do not use CodeBuddy's `team_create`, `send_message`, or `team_delete`.
- TASK-01 of medium/large must use `superpowers:brainstorming` for requirement clarification,
  and must wait for an explicit answer or confirmation from the user before moving on to TASK-02.
- Role stages from TASK-02 onward must be dispatched through Codex `multi_agent_v1.spawn_agent`;
  only when the tool does not exist or returns unavailable/not found may the main thread execute inline,
  recording the reason for the fallback in `workflow-state.json.decisions[]`.
- Stage artifacts and the state schema must stay devflow-compatible.

## Startup protocol

Follow `.codex/runtime/start-workflow.md`:

1. Initialize `artifacts/{task_slug}/` and `workflow-state.json`.
2. Phase 0 does a requirement sketch, an impact scan, and a size classification.
3. small goes to SOLO.
4. For medium/large, the main Codex thread first calls `superpowers:brainstorming` to complete
   the TASK-01 requirement analysis and clarification, writes `01-requirement/requirement-report.md`,
   and moves on to TASK-02 only after the user confirms.
5. From TASK-02 onward, dispatch the corresponding role with `multi_agent_v1.spawn_agent`.
6. If the user asks to confirm the design first, stop before TASK-03.

## Stage protocol

For every stage:

1. Read `workflow-state.json` first.
2. Read `.codex/agents/<role>.md`.
3. Write the stage-start state.
4. Produce the corresponding artifact.
5. Update `workflow-state.json`.
6. Return to the main thread, which decides the next stage per the routing table.

## Completion protocol

At the end, generate `workflow-summary.md`, update the summary fields, keep all artifacts, and summarize
the changes, verification, review, and knowledge distillation results for the user.
