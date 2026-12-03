# TASK-03 gate: code implementation (developer self-check + leader independent review)

> ⚠️ **Merged into the CODE-REVIEW stage pre-checks** (code-reviewer Step 0).
> After TASK-03 completes there is no separate leader gate review; the flow goes straight to code-reviewer.
> This file is kept for reference; the two hard gates, out-of-scope check and acceptance completeness, have moved to Step 0 of `code-reviewer.md` and to `gate-code-review.md`.

## Hard gates (automatic checks)

- [ ] The artifact file exists: `{artifacts_dir}/03-code/change-report.md`
- [ ] YAML front matter is complete (task_id, stage, author, date, run_mode)
- [ ] **Out-of-scope check**: actually changed files ⊆ the union of all PT-XX `files_whitelist` in execution-plan.md (any out-of-scope file → send back immediately)
- [ ] **Acceptance completeness**: every acceptance item of every PT has been verified with a result of PASS (the Acceptance verification results table in change-report.md has no FAIL items) ⭐
- [ ] **API documentation artifact check** ⭐: whenever this requirement involves **adding, modifying, or removing** an HTTP API endpoint (including route changes, request/response structure changes, and endpoint behavior changes), `{artifacts_dir}/03-code/api-docs.md` must exist and be non-empty (if missing → send back immediately, asking the developer to run Step 6.5 to generate it)
- [ ] `stages.TASK-03.artifact_path` in workflow-state.json points to change-report.md, and `parallel_tasks_summary` has been written

## Soft gates (AI judgment)

- [ ] Every code change can be traced back to the technical design (no out-of-scope modifications)
- [ ] The self-check is done (design comparison, functional correctness, coding standards, security)
- [ ] Every sub-developer's partial report has been consolidated and none wrote back to workflow-state.json on its own
- [ ] No SQL injection risk (all SQL uses parameterized queries)
- [ ] No hard-coded credentials
