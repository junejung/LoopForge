---
description: "Resume an interrupted devflow workflow"
argument-hint: "TASK_SLUG (for example fix-login_20260513_1204)"
---

# /resume-devflow

Read `artifacts/<task-slug>/workflow-state.json` and keep the existing artifacts and task_slug.
Use `current_stage`, `last_event` and `next_target` to find the first unfinished stage, use the host
Agent tool to create a brand-new `devflow-<role>` subagent for that stage, and put the state path,
allowed inputs, required outputs and failure details into the full stage prompt in one go. When the
stage returns, update the state and continue routing.

Do not scan or resume subagents of other tasks, do not delete existing artifacts, and do not mark a failed stage as complete.
