---
description: Abort a running devflow workflow
argument-hint: TASK_SLUG or TASK_ID
allowed-tools: ["read_file", "write_to_file", "replace_in_file", "send_message", "team_delete", "list_dir", "search_content", "execute_command"]
---

# /abort-devflow

## Usage
```
/abort-devflow {TASK_SLUG}
/abort-devflow {TASK_ID}
```

## Argument resolution

- Try matching by TASK_SLUG first: `{artifacts_root}/{TASK_SLUG}/workflow-state.json`
- If nothing matches, scan `{artifacts_root}/*/workflow-state.json` by TASK_ID and match the `task_id` field
- If neither matches → print "Workflow not found" and stop

## Main Agent actions (Team mode)

1. For every live team member, send `send_message(type="shutdown_request", recipient=<member>)` one by one
2. Wait for every `shutdown_response(approve=true)` (a 30s timeout counts as exited)
3. `team_delete()`
4. Write the JSON: `summary.status = "aborted"` / `summary.aborted_at = <ISO8601>` / `summary.abort_reason = "Aborted manually by the user"`
5. Keep `workflow-state.json` and the existing artifact directories for audit

## Output

```
[abort] task_slug={task_slug} | stage={current_stage} | status=aborted | reason=Aborted manually by the user
```

## Notes

- After an abort, `/resume-devflow` can pick the run up again (resuming from the abort point)
- Artifact files already produced and `workflow-state.json` are kept for audit and recovery
- **Never** delete the artifacts directory or the JSON file
