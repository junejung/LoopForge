# TASK-03 gate: code implementation (developer self-check + leader independent review)

> ⚠️ **Merged into the CODE-REVIEW pre-checks** (code-reviewer Step 0).
> After TASK-03 completes there is no separate leader gate review; the flow goes straight to code-reviewer.
> This file is kept for reference. The two hard gates, the out-of-scope check and acceptance completeness, have moved to `code-reviewer.md` Step 0 and `gate-code-review.md`.

## Hard gates (automatic checks)

- [ ] Artifact file exists: `{artifacts_dir}/03-code/change-report.md`
- [ ] YAML front matter is complete (task_id, stage, author, date, run_mode)
- [ ] **Out-of-scope check**: actually changed files ⊆ the union of every PT-XX's `files_whitelist` in execution-plan.md (any out-of-scope file → send back immediately)
- [ ] **Acceptance completeness**: every PT's acceptance items have been verified and the result is PASS (the Acceptance verification results table in change-report.md has no FAIL entries) ⭐
- [ ] **API documentation artifact check** ⭐: whenever this requirement **adds, modifies, or deletes** an HTTP API endpoint (including route changes, request/response structure changes, and endpoint behavior changes), `{artifacts_dir}/03-code/api-docs.md` must exist and be non-empty (missing → send back immediately and ask the developer to run Step 6.5 to generate it)
- [ ] In workflow-state.json, `stages.TASK-03.artifact_path` points to change-report.md and `parallel_tasks_summary` has been written

## Soft gates (AI judgment)

- [ ] Every code change is traceable to the technical design (no out-of-scope edits)
- [ ] The self-check is done (design comparison, functional correctness, coding standards, security)
- [ ] Each sub-developer's partial report is consolidated and none of them wrote back to workflow-state.json on its own
- [ ] No SQL injection risk (all SQL uses parameterized queries)
- [ ] No hard-coded credentials
