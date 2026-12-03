---
description: "Abort a running devflow workflow"
argument-hint: "TASK_SLUG or TASK_ID"
---

# /abort-devflow

Locate the `workflow-state.json` of the given task, set `summary.status` to `aborted`, record the time
and the reason the user gave, and stop dispatching new stages. Keep the state and existing artifacts
for audit; do not delete project files or other tasks' data. If the host still has a subagent
running for this task, stop only that exact task.
