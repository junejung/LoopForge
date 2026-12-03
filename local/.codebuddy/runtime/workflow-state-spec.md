# workflow-state.json persistent state spec

The only persistent channel for passing context between roles. Every role must read this document before starting.

## File location

- **Path**: `{ARTIFACTS_ROOT}/{TASK_SLUG}/workflow-state.json` (abbreviated `{WORKFLOW_STATE_PATH}`)
- **ARTIFACTS_ROOT**: `artifacts.root_dir` in `devflow.defaults.yaml` (default `{project_root}/artifacts`)
- **artifacts_dir**: `{ARTIFACTS_ROOT}/{TASK_SLUG}/` (⚠️ each requirement gets its own subdirectory, following the G3 artifact isolation rule)
- **Lifecycle**: created by the Main Agent during Phase 0 initialization and kept after the workflow ends for audit

## JSON Schema (v1.3)

```json
{
  "version": "1.3",
  "task_id": "", "task_slug": "",
  "run_mode": "auto", "runtime_mode": "ide",
  "size_class": "medium", "current_stage": "TASK-02",
  "last_event": null, "next_target": null,
  "workspace_root": "", "artifacts_dir": "",
  "created_at": "", "updated_at": "",
  "project_config": {
    "name": "", "default_branch": "master",
    "coding_standards": ""
  },
  "stages": {
    "SOLO":        { "status": "pending", "executor": "solo-developer", ... },
    "TASK-02":     { "status": "pending", "executor": "architect", ... },
    "TASK-03":     { "status": "pending", "executor": "developer", ... },
    "CODE-REVIEW": { "status": "pending", "executor": "code-reviewer", ... },
    "TASK-04":     { "status": "pending", "executor": "test-engineer", ... },
    "TASK-05":     { "status": "pending", "executor": "knowledge-engineer", ... }
  },
  "decisions": [],
  "summary": { "status": "not_started", "report_path": null, "completed_at": null }
}
```

Each stage contains: `status`, `executor`, `description`, `artifact_path`, `artifact_http`, `review_result`, `review_comment`, `retry_count`, `started_at`, `completed_at`, `self_check` (hard_gate/check_time/actor), `api_docs_path` (optional, TASK-03/SOLO stages, path of the API documentation), `api_docs_generated` (optional, bool).

> Note: v1.3 removed the TASK-01 stage (requirement analysis was merged into Main Agent Step 2.5) and added the CODE-REVIEW stage. After each stage completes, the flow goes straight to the next stage (no leader review of the artifacts). For medium/large the leader summarizes after TASK-05; for small, solo-developer summarizes itself.

## Stage enumeration

| Stage | Executor | Description |
|------|--------|------|
| PHASE-0 | Main Agent | Initialization + size classification |
| SOLO | solo-developer | Single-agent full flow (small only) |
| TASK-02 | architect | Technical design + execution plan |
| TASK-03 | developer | Code implementation |
| CODE-REVIEW | code-reviewer | Code review |
| TASK-04 | test-engineer | Add and run the necessary tests following the project's existing setup |
| TASK-05 | knowledge-engineer | Knowledge distillation |

## Top-level fields

| Field | Description |
|------|------|
| `version` | Schema version `"1.3"` |
| `task_id` | Requirement identifier |
| `task_slug` | `{title}_{YYYYMMDD_HHMM}`, immutable |
| `run_mode` | `"auto"` / `"manual"` |
| `runtime_mode` | `"ide"` (team-async mode), immutable |
| `size_class` | `"small"` / `"medium"` / `"large"`, written by the Main Agent in Phase 0, immutable |
| `current_stage` | Current stage |
| `last_event` | Most recent event (such as `"TASK-02_completed"`) |
| `next_target` | Name of the next target role |
| `last_error` | Most recent error message; the reason is written when sending back, and set to `null` on pass |

## Status transitions

```
pending → in_progress → completed → passed / failed
pending → skipped (optional stage)
failed → in_progress (retry)
```

## Read/write permissions per role

> Principle: each role writes only the fields it owns; reading is unrestricted.

- **Main Agent**: initializes all top-level + Phase 0 fields + `current_stage` + `updated_at`
- **Leader**: final summary `decisions` (append) + `summary`
- **Each executing role**: its own stage's `status` / `artifact_*` / `self_check` / `completed_at`
- **code-reviewer**: the CODE-REVIEW stage's `status` / `review_result` / `review_comment` / `artifact_path`
- **Immutable fields**: `version` / `task_id` / `task_slug` / `runtime_mode` / `created_at`

## Operating rules

### Read (the first step of every spawn)

`read_file` → parse the JSON → extract the needed fields

### Start write (when a stage begins, immediately after the startup protocol completes)

After a role is woken and has read the JSON to complete the startup protocol, it **immediately** writes these fields:

1. `read_file` again (to make sure it is the latest)
2. **Get the actual current time**: `execute_command("date -u +%Y-%m-%dT%H:%M:%S%z")` → assign to `now`
3. Update fields: `stages[current stage].status = "in_progress"` + `stages[current stage].started_at = now` + `updated_at = now` + `current_stage = current stage`
4. `write_to_file` writes back the complete JSON

> ⚠️ `started_at` must be written when the stage **starts**; it must not be deferred to the end of the stage.

### Completion write (when a stage ends, the last step of the task)

1. `read_file` again (to make sure it is the latest)
2. **Get the actual current time**: `execute_command("date -u +%Y-%m-%dT%H:%M:%S%z")` → assign to `now`
3. Update your own fields in memory. ⚠️ Every timestamp field (`updated_at` / `completed_at` / `summary.completed_at`) **must use the `now` value obtained in step 2**; never reuse a time value read earlier or a cached one
4. `write_to_file` writes back the complete JSON

### What to write (reference)

**When an executing role completes**: `status="completed"` + `artifact_path` + `completed_at=now` + `self_check` + `last_event="TASK-XX_completed"` + `next_target=<routing_table target>`

**When code-reviewer completes**: `status="completed"` + `review_result="passed|failed"` + `review_comment` + `artifact_path` + `completed_at=now` + `last_event="CODE-REVIEW_passed|failed"`

**When the Leader summarizes**: `summary.status="completed"` + `summary.report_path` + `summary.completed_at=now`

**When any role decides it has failed** ⭐: `status="failed"` + `stages[current stage].retry_count = (previous value or 0) + 1` + `last_error=<failure reason>` + `completed_at=now` + `last_event="TASK-XX_failed"`. `retry_count` may only be incremented by the failing role itself in this step and must not be written on its behalf by the Main Agent; during the dispatch self-check the Main Agent only reads this value to decide whether to retry or pause (see the "Dispatch self-check" section) and never changes it.

## Initialization protocol

The Main Agent creates it from the template → fills `task_id`/`task_slug`/`run_mode`/`runtime_mode`/`project_config` → Phase 0 3-dimension scoring writes `size_class` → `current_stage="PHASE-0"` → `last_event="workflow_initialized"`

## Interrupt recovery

Read the JSON → determine the recovery point from `current_stage` + `status`:
- `pending` → spawn the executing role
- `in_progress` → if the artifact exists, go to the next stage; otherwise rerun
- `completed` → dispatch the next role per the routing_table
- `failed` → retry if retry_count<2, otherwise pause

## Error handling

- Role failure (JSON not written): retry if retry_count<2; pause if ≥2
- Corrupted JSON: restore from `.bak` or intervene manually
- Write conflicts: advance serially, re-reading before every write

## Forbidden behavior

- ❌ Writing fields outside your permissions / skipping the read or write of the JSON / modifying decisions history / modifying immutable fields / deleting the JSON / size_class
