---
description: "Start the devflow multi-agent development workflow"
argument-hint: "[requirement title] | requirement description"
---

# /start-devflow

Start the user-provided requirement using the Classic workflow below.

# Claude Code DevFlow startup protocol

The main Claude Code thread acts as the orchestrator and drives stage routing through `workflow-state.json`.

## Step 0: Read the configuration

Read:

1. `.claude/assets/devflow.defaults.yaml`
2. `.claude/runtime/workflow-state-spec.md`
3. `.claude/rules/global.mdc`

Optionally read `.claude/workflows/devflow.md` for the recovery check. Reading
`.claude/` as a Claude Code workflow source at runtime is forbidden.

## Step 1: Workspace initialization

1. Generate `TASK_SLUG` from the requirement.
2. Create `artifacts/{TASK_SLUG}/`.
3. Create the stage directories:
   - `01-requirement/`
   - `02-design/`
   - `03-code/`
   - `04-e2e/`
   - `05-knowledge/`
   - `01-solo/`
4. Create `workflow-state.json` from `.claude/assets/workflow-state-template.json`.
5. Write `task_id`, `task_slug`, `workspace_root`, `artifacts_dir`, `created_at`, and `updated_at`.

## Step 2: Phase 0

The main thread completes this directly:

1. Parse the requirement title and description.
2. Scan the related code, protocols, docs, and test entry points.
3. Decide `size_class` from the amount of code change, the number of modules affected, and the risk level.
4. Save the Phase 0 result:
   - small: write `01-requirement/requirement-report.md`, recording the original requirement and a lightweight understanding for solo-developer to use
   - medium/large: write only `01-requirement/phase0-scan.md`; do not create `requirement-report.md` early, so it is not mistaken for TASK-01 being complete
5. Update `workflow-state.json.last_event = "workflow_initialized"`.

## Step 3: Routing

- `small`: go to SOLO, where the `solo-developer` rules complete the implementation, verification, and summary;
  the small path does not run TASK-01.
- `medium` / `large`: go to Step 3.5, where the main thread runs TASK-01 requirement analysis and clarification,
  and then moves on to the TASK-02 technical design.
- If the user explicitly asks to "give the design first, do not change code", pause before TASK-02 or TASK-03 and wait for confirmation.

## Step 3.5: TASK-01 requirement analysis and clarification

Run directly by the main Claude Code thread; delegating it to a subagent is forbidden, because this stage needs a multi-turn conversation with the user.

0. Delegate the code research to a read-only explorer agent (the results stay out of the main thread context) ⚡⭐:
   - The main thread does **not** read/search the codebase heavily itself; instead it dispatches, through `Agent`,
     a read-only research agent of the explorer type, and takes back only a structured summary of **≤500 words** as input to
     brainstorming — so that a one-off research result is not replayed across the following 6+ dispatches.
   - The research prompt must ask for four output sections: related modules and files; impact surface (modules/services/endpoints/database tables);
     technical constraints and risks; initial implementation direction (1-2 items).
   - Research constraints: read/search ≤15 times in total; prefer semantic search; read only the key snippets of a single file
     (≤200 lines); return only the summary, never large blocks of source code.
   - What is forbidden to delegate is the multi-turn brainstorming conversation below; delegating the research is not restricted.
1. The `superpowers:brainstorming` skill must be called or explicitly used:
   - Prefer the `$superpowers:brainstorming` /
     `$superpowers-brainstorming` skill that Claude Code has already discovered.
   - If the current session did not inject that skill, read
     `.claude/skills/superpowers/brainstorming/SKILL.md` and fully execute the
     `DevFlow Override` in it.
   - For medium/large, skipping TASK-01 outright is not allowed, and neither is completing TASK-01 automatically on grounds such as "the requirement is already clear enough"
     or "no further clarification is needed".
2. Inject the devflow override constraints:
   - The output path is fixed to `artifacts/{TASK_SLUG}/01-requirement/requirement-report.md`
   - Do not write to `docs/superpowers/specs/`
   - Do not commit to git
   - Do not call `writing-plans`
   - The requirement report must contain the AI code/context analysis, the clarification Q&A, the converged conclusions, the in-scope items,
     the out-of-scope items, the success criteria, the risks, and the open questions
3. Requirement clarification must proceed one question and one answer at a time. Even if the user input already looks complete enough, the user must be asked
   for one explicit clarification or confirmation:
   - If there is ambiguity, ask one concrete clarification question and wait for the user's answer.
   - If there is no obvious ambiguity, restate the requirement boundary, the success criteria, and the out-of-scope items, and ask the user to confirm.
   - Until the user explicitly replies with a confirmation, writing `TASK-01_completed` and routing to TASK-02 are forbidden.
4. After the user confirms, first write the clarification Q&A and the confirmation conclusion into requirement-report.md, then update
   `workflow-state.json`:
   - `current_stage = "TASK-01"`
   - `stages["TASK-01"].status = "completed"`
   - `stages["TASK-01"].artifact_path = "{artifacts_dir}/01-requirement/requirement-report.md"`
   - `last_event = "TASK-01_completed"`
   - `next_target = "architect"`
5. Then enter TASK-02 according to the routing table.

## Step 3.6: Context compaction checkpoint (mandatory before entering the dispatch loop) ⭐

The code research summary + the output of the multi-turn brainstorming conversation have **all been persisted** to
`01-requirement/requirement-report.md`, and their detailed history in the main thread session has no further value for the
dispatch loop that follows. Compact proactively before entering Step 4, so the dispatch loop starts from a
**lightweight, clean** context and a one-off heavy context is not replayed across 6+ dispatches.

Trigger condition: `config.multi.compact_after_brainstorming == true` (default true).

1. **If the runtime supports explicit compaction** (such as `/compact`) → run the compaction and keep only the [dispatch handoff card] below.
2. **If it does not** → the main thread explicitly outputs and anchors the [dispatch handoff card], and from then on the dispatch loop **relies only on
   it + workflow-state.json + requirement-report.md (reread as needed)**,
   and no longer references the original research/conversation text.

```
[Dispatch handoff card] (≤200 words, the only resident context the dispatch loop needs)
- task_id / task_slug / size_class
- artifacts_dir / workflow_state_path
- requirement_report: 01-requirement/requirement-report.md (all requirement details are here; downstream reads them itself)
- Current: last_event = "TASK-01_completed" / next_target = "architect"
```

> ⛔ Downstream roles already read the requirement details from `requirement-report.md`, so the main thread does not need to keep
> the original brainstorming conversation text.

## Step 4: Claude Code multi-agent dispatch

Role stages from TASK-02 onward must be dispatched through Claude Code `Agent`.
The main Claude Code thread is only responsible for preparing context, dispatching tasks, receiving results, merging artifacts, and updating
`workflow-state.json`.

### 4.1 Dispatch rules

| Stage | Claude Code agent type | Role file | Artifacts |
|------|------------------|----------|------|
| TASK-02 | explorer | `.claude/agents/architect.md` | `02-design/tech-design.md`, `02-design/execution-plan.md` |
| TASK-03 | worker | `.claude/agents/developer.md` | `03-code/change-report.md`, `03-code/api-docs.md` |
| CODE-REVIEW | explorer | `.claude/agents/code-reviewer.md` | `03-code/code-review-report.md` |
| TASK-04 | explorer | `.claude/agents/test-engineer.md` | `04-e2e/test-report.md` |
| TASK-05 | explorer | `.claude/agents/knowledge-engineer.md` | `05-knowledge/knowledge-report.md` |
| final summary (medium/large only) | explorer | `.claude/agents/leader.md` | `workflow-summary.md` |

### 4.2 What the dispatch prompt must contain

When dispatching each agent, the main thread must include:

1. The current `workflow-state.json` path.
2. The current stage name and the target artifact paths.
3. A summary of the responsibilities in the corresponding `.claude/agents/<role>.md`.
4. The necessary `.claude/rules/` and checklists.
5. The collaboration constraint: "you are not the only agent; do not revert or overwrite changes made by other agents or the user".
6. For worker stages, the file ownership boundaries must be declared.
7. Stage report format constraint: on completion it must return a **compact structured report** (≤500 words) that must contain
   `event`, `stage`, `status` (passed/failed/blocked/not-run), `next_target`,
   `artifact_paths`, and a summary of the key constraints/decisions (1-3 items, by reference rather than inlining the full text);
   do not send back large blocks of source code or full tool logs.

### 4.3 State recording

After every successful `Agent`, the main thread must append a record to `workflow-state.json.decisions[]`:

```json
{
  "kind": "codex_agent_spawned",
  "stage": "TASK-02",
  "role": "architect",
  "agent_type": "explorer",
  "agent_id": "<Agent returned id>"
}
```

### 4.4 Fallback rules

Only when `Agent` does not exist in the tool list, or calling it returns
a "tool unavailable / not found" type of error, may the main thread execute the stage inline.
When falling back, you must write to `decisions[]`:

```json
{
  "kind": "codex_agent_spawn_unavailable",
  "stage": "TASK-02",
  "role": "architect",
  "reason": "Agent not available in this session"
}
```

### 4.5 Every stage follows the same protocol

1. Read `workflow-state.json` (only "read → edit a part → write"; `decisions[]` only grows and
   keeps getting bigger, so after writing do not leave the full JSON in context for long).
2. Set the current stage's status to `in_progress`.
3. `Agent` to dispatch the corresponding role.
4. Wait for the agent to return its stage report.
5. Check that the artifacts exist and the paths are correct.
6. Write back the stage status, `last_event`, `next_target`, and `updated_at`.
7. The main thread continues dispatching from `.claude/assets/devflow.defaults.yaml.routing_table` combined with the `event` in the stage report;
   reread the full JSON for verification only when the report disagrees with the state check, when judging the failure retry count, or during interrupt recovery.

## Step 5: Resume

`$devflow-codex resume TASK_SLUG`:

1. Read `artifacts/{TASK_SLUG}/workflow-state.json`.
2. Decide the resume point from `current_stage`, `last_event`, and each stage's `status`.
3. Keep the existing artifacts and do not reset `task_slug`.
4. Continue from the most recent unfinished stage.

## Step 6: Status

`$devflow-codex status TASK_SLUG`:

1. Read `workflow-state.json`.
2. Summarize the current stage, the latest event, the next target, the artifacts produced, and the blockers.
3. Do not modify any files.

## Step 7: Completion

When the flow completes:

1. For medium/large, the leader generates `workflow-summary.md`; for small, use the summary solo-developer already generated.
2. Update `summary.status = "completed"`.
3. Keep all intermediate artifacts and `workflow-state.json`.
4. Summarize the changes, verification, risks, and follow-up suggestions for the user.
