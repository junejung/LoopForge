---
description: Show the current progress of a devflow workflow
argument-hint: TASK_SLUG or TASK_ID
allowed-tools: ["read_file", "list_dir", "search_content"]
---

# /status-devflow

## Usage
```
/status-devflow {TASK_SLUG}
/status-devflow {TASK_ID}
```

## Argument resolution

- Try matching by TASK_SLUG first: `{artifacts_root}/{TASK_SLUG}/workflow-state.json`
- If nothing matches, scan `{artifacts_root}/*/workflow-state.json` by TASK_ID and match the `task_id` field
- If neither matches → print "Workflow not found" and stop

## Main Agent actions

1. **Parse arguments**: extract TASK_SLUG or TASK_ID (required; stop if empty)
2. **Locate the state file**: locate `workflow-state.json` using the argument resolution rules above
3. **Read the JSON**: extract the key fields
4. **Print a one-line progress summary**:

```
task_slug: {task_slug} | stage: {current_stage} | status: {status} | retry: {retry_count} | last_error: {last_error || "none"}
```

5. If any stages are complete, append a table of the stage statuses:

```
| Stage | Status | Artifact path |
|------|------|---------|
| TASK-02 | completed | {artifact_path} |
| ... | ... | ... |
```

## Notes

- This command is read-only and modifies no files
- It does not trigger the dispatch loop
