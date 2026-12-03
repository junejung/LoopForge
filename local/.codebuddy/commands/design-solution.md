---
description: Run solution design on its own (spawn architect to execute TASK-02)
argument-hint: [TASK_SLUG]
allowed-tools: ["task", "read_file", "write_to_file", "execute_command", "codebase_search", "search_content"]
---

# /design-solution

## Usage
```
/design-solution [TASK_SLUG]
```

Runs the solution design stage (TASK-02) on its own, without starting the full devflow workflow. Use it when you want to:
- Requirement analysis is done and you only want the technical design
- Regenerate tech-design.md + execution-plan.md

## Preconditions

- `workflow-state.json` exists and `TASK-01` is complete (or `01-requirement/requirement-report.md` exists)
- `size_class ∈ {medium, large}` (small goes through the solo path)

## Main Agent actions

### Step 1: Environment check

1. Read `workflow-state.json` → verify the preconditions
2. If TASK_SLUG was not passed → read it from the JSON

### Step 2: Spawn architect

```
Task(subagent_name="architect", mode="bypassPermissions",
     prompt="Execute the TASK-02 technical design. workflow_state_path={path}")
```

### Step 3: Wait for completion

When architect finishes it produces:
- `{artifacts_dir}/02-design/tech-design.md`
- `{artifacts_dir}/02-design/execution-plan.md`

### Completion message

Output: Solution design is complete. Run `/develop-code` to move on to the coding stage.
