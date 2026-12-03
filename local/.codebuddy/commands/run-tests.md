---
description: Run the testing stage on its own (spawn test-engineer to add and run the necessary tests based on the changes)
argument-hint: [TASK_SLUG]
allowed-tools: ["task", "read_file", "write_to_file", "execute_command", "codebase_search", "search_content"]
---

# /run-tests

## Usage
```
/run-tests [TASK_SLUG]
```

Runs the testing stage (TASK-04) on its own, without starting the full devflow workflow. test-engineer chooses unit, integration/API, or E2E tests based on the actual changes and the project's existing test setup.

Use it when you want to:
- The code review is done and you only want to add and run the necessary tests
- Rerun test generation and verification

## Preconditions

- `workflow-state.json` exists and `CODE-REVIEW` is complete (PASSED)
- `03-code/change-report.md` exists

## Main Agent actions

### Step 1: Environment check

1. Read `workflow-state.json` → verify the preconditions
2. If TASK_SLUG was not passed → read it from the JSON

### Step 2: Spawn test-engineer

```
Task(subagent_name="test-engineer", mode="bypassPermissions",
     prompt="Execute TASK-04: based on the actual changes and the project's existing test setup, add, run, and report the necessary tests. workflow_state_path={path}")
```

### Step 3: Wait for completion

When test-engineer finishes it produces:
- `{artifacts_dir}/04-e2e/test-report.md`
- `{artifacts_dir}/04-e2e/added-cases.md`

### Completion message

Output: The testing stage is complete. Run `/distill-knowledge` to move on to the knowledge distillation stage.
