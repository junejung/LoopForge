# workflow-state.json persisted state specification

`workflow-state.json` is the only persistent channel for passing context between roles, recovery, and audit.
Every stage must read this document and the corresponding state file before it starts.

## File location

- Path: `{ARTIFACTS_ROOT}/{TASK_SLUG}/workflow-state.json`
- `ARTIFACTS_ROOT`: `artifacts.root_dir` in `.claude/assets/devflow.defaults.yaml`
- `artifacts_dir`: `{ARTIFACTS_ROOT}/{TASK_SLUG}/`
- Lifecycle: created during Phase 0 initialization and kept for audit after the workflow ends

## JSON Schema

```json
{
  "version": "1.3",
  "task_id": "",
  "task_slug": "",
  "run_mode": "auto",
  "runtime_mode": "ide",
  "size_class": "medium",
  "current_stage": "TASK-02",
  "last_event": null,
  "next_target": null,
  "workspace_root": "",
  "artifacts_dir": "",
  "created_at": "",
  "updated_at": "",
  "project_config": {
    "name": "",
    "default_branch": "master",
    "coding_standards": ""
  },
  "stages": {
    "SOLO": { "status": "pending", "executor": "solo-developer" },
    "TASK-01": { "status": "pending", "executor": "main" },
    "TASK-02": { "status": "pending", "executor": "architect" },
    "TASK-03": { "status": "pending", "executor": "developer" },
    "CODE-REVIEW": { "status": "pending", "executor": "code-reviewer" },
    "TASK-04": { "status": "pending", "executor": "test-engineer" },
    "TASK-05": { "status": "pending", "executor": "knowledge-engineer" }
  },
  "decisions": [],
  "summary": { "status": "not_started", "report_path": null, "completed_at": null }
}
```

Each stage can contain:

- `status`
- `executor`
- `description`
- `artifact_path`
- `artifact_http`
- `review_result`
- `review_comment`
- `retry_count`
- `started_at`
- `completed_at`
- `self_check`
- `api_docs_path`
- `api_docs_generated`

## Stage enumeration

| Stage | Executor | Description |
|------|--------|------|
| PHASE-0 | main | Initialization + size classification |
| SOLO | solo-developer | Single-agent full flow |
| TASK-01 | main | Requirement analysis + superpowers:brainstorming clarification |
| TASK-02 | architect | Technical design + execution plan |
| TASK-03 | developer | Code implementation |
| CODE-REVIEW | code-reviewer | Code review |
| TASK-04 | test-engineer | Add and run the necessary tests using the project's existing test setup |
| TASK-05 | knowledge-engineer | Knowledge distillation |

## Top-level fields

| Field | Description |
|------|------|
| `version` | Schema version |
| `task_id` | Requirement identifier |
| `task_slug` | Immutable task slug |
| `run_mode` | `auto` or `manual` |
| `runtime_mode` | Compatibility field, kept fixed in Claude Code |
| `size_class` | `small`, `medium`, `large` |
| `current_stage` | Current stage |
| `last_event` | Most recent event |
| `next_target` | Name of the next target role |
| `last_error` | Most recent error message |

## Status transitions

```text
pending -> in_progress -> completed -> passed / failed
pending -> skipped
failed -> in_progress
```

## Read/write permissions

- Main: initializes the top-level fields, the Phase 0 fields, the TASK-01 fields, `current_stage`, and `updated_at`
- Leader: the final summary `decisions` and `summary`
- Each executing role: the status, artifacts, self-check, and completion time of its own stage
- code-reviewer: the review result and review comments of the CODE-REVIEW stage
- Immutable fields: `version`, `task_id`, `task_slug`, `runtime_mode`, `created_at`

## Operating rules

### Reading

Read `workflow-state.json` before every stage starts, parse the JSON, and extract the fields you need.

### Writing at stage start

1. Reread the latest JSON.
2. Get the current time.
3. Update the current stage:
   - `status = "in_progress"`
   - `started_at = now`
   - `updated_at = now`
   - `current_stage = <the current stage>`
4. Write back the complete JSON.

### Writing at stage completion

1. Reread the latest JSON.
2. Get the current time.
3. Update the current stage's status, artifacts, self-check, and completion time.
4. Write `current_stage = <the current stage>`. After the stage completes it should still stay on the stage that just completed,
   with `last_event` and `next_target` expressing the next routing step.
5. Write `last_event` and `next_target`.
6. Write back the complete JSON.

When TASK-01 completes, always write:

- `stages["TASK-01"].status = "completed"`
- `stages["TASK-01"].artifact_path = "{artifacts_dir}/01-requirement/requirement-report.md"`
- `current_stage = "TASK-01"`
- `last_event = "TASK-01_completed"`
- `next_target = "architect"`

## Initialization protocol

Main creates the state file from the template and fills in `task_id`, `task_slug`, `run_mode`,
`runtime_mode`, and `project_config`; Phase 0 writes `size_class`,
`current_stage = "PHASE-0"`, and `last_event = "workflow_initialized"`.

## Interrupt recovery

After reading the JSON, recover according to `current_stage` and the stage status:

- `pending`: start from that stage
- `in_progress`: if complete artifacts exist, go to the next stage; otherwise rerun that stage
- `completed`: go to the next stage per the routing table
- `failed`: retry when `retry_count < 2`; otherwise pause and report to the user

## Forbidden behavior

- Writing fields outside your write permissions
- Skipping the JSON read/write
- Modifying decisions history
- Modifying immutable fields
- Deleting the JSON
- Deleting existing stage artifacts
