---
description: Run code development on its own (spawn developer to execute TASK-03)
argument-hint: [TASK_SLUG]
allowed-tools: ["task", "read_file", "write_to_file", "execute_command", "codebase_search", "search_content", "replace_in_file"]
---

# /develop-code

## Usage
```
/develop-code [TASK_SLUG]
```

Runs the code development stage (TASK-03) on its own, without starting the full devflow workflow. Use it when you want to:
- The design is done and you only want the code implementation
- Rerun code development (for example after a fix)

## Preconditions

- `workflow-state.json` exists and `TASK-02` is complete
- `02-design/execution-plan.md` exists
- `size_class ∈ {medium, large}`

## Main Agent actions

### Step 1: Environment check

1. Read `workflow-state.json` → verify the preconditions
2. If TASK_SLUG was not passed → read it from the JSON

### Step 2: Spawn developer

```
Task(subagent_name="developer", mode="bypassPermissions",
     prompt="Execute the TASK-03 code implementation. workflow_state_path={path}")
```

### Step 3: Wait for completion

When developer finishes it produces:
- `{artifacts_dir}/03-code/change-report.md`

### Completion message

Output: Code development is complete. Run `/review-code` to move on to the code review stage.
