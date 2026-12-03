---
description: Run knowledge distillation on its own (spawn knowledge-engineer to execute TASK-05)
argument-hint: [TASK_SLUG]
allowed-tools: ["task", "use_skill", "read_file", "write_to_file", "execute_command", "codebase_search", "search_content"]
---

# /distill-knowledge

## Usage
```
/distill-knowledge [TASK_SLUG]
```

Runs the knowledge distillation stage (TASK-05) on its own, without starting the full devflow workflow. Use it when you want to:
- Testing is done and you only want knowledge distillation
- Add knowledge distillation to the artifacts of an existing flow

## Preconditions

- `workflow-state.json` exists and TASK-02 ~ TASK-04 + CODE-REVIEW are complete
- The artifact files of each stage exist

## Main Agent actions

### Step 1: Environment check

1. Read `workflow-state.json` → verify the preconditions
2. If TASK_SLUG was not passed → read it from the JSON

### Step 2: Spawn knowledge-engineer

```
Task(subagent_name="knowledge-engineer", mode="bypassPermissions",
     prompt="Execute TASK-05 knowledge distillation. workflow_state_path={path}")
```

### Step 3: Wait for completion

When knowledge-engineer finishes it produces:
- `{ARTIFACTS_ROOT}/knowledge/{task_slug}.md` (the global knowledge file)

### Completion message

Output: Knowledge distillation is complete. All stages have finished; use `/status-devflow` to check the workflow status.
