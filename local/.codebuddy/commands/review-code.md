---
description: Run code review on its own (spawn code-reviewer to execute CODE-REVIEW)
argument-hint: [TASK_SLUG]
allowed-tools: ["task", "read_file", "write_to_file", "execute_command", "codebase_search", "search_content"]
---

# /review-code

## Usage
```
/review-code [TASK_SLUG]
```

Runs the code review stage (CODE-REVIEW) on its own, without starting the full devflow workflow. Use it when you want to:
- Code development is done and you only want a code review
- Review existing code changes independently

## Preconditions

- `workflow-state.json` exists and `TASK-03` is complete
- `03-code/change-report.md` exists

## Main Agent actions

### Step 1: Environment check

1. Read `workflow-state.json` → verify the preconditions
2. If TASK_SLUG was not passed → read it from the JSON

### Step 2: Spawn code-reviewer

```
Task(subagent_name="code-reviewer", mode="bypassPermissions",
     prompt="Execute the CODE-REVIEW code review. workflow_state_path={path}")
```

### Step 3: Wait for completion

When code-reviewer finishes it produces:
- `{artifacts_dir}/03-code/review-report.md`
- Review verdict: PASSED / FAILED

### Completion message

- PASSED → Output: Code review passed. Run `/run-tests` to move on to the testing stage.
- FAILED → Output: The code review found issues (P0: X, P1: Y). Fix them and rerun `/review-code`.
