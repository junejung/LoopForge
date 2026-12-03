# Gate: CODE-REVIEW (code review gate)

> The code-reviewer runs the review in the CODE-REVIEW stage + the leader independently reviews the quality of the review report.

## Must pass (any failure means FAILED)

### Hard pre-checks (merged from the former gate-task-03) ⭐
- [ ] **Out-of-scope check**: actually changed files ⊆ the union of all PTs' `files_whitelist` in execution-plan.md (any out-of-scope file → FAILED immediately)
- [ ] **Acceptance completeness**: every acceptance item of every PT has been verified with a result of PASS (the Acceptance verification results table in change-report.md has no FAIL items)
- [ ] **API documentation artifact check** ⭐: whenever this requirement involves **adding, modifying, or removing** an HTTP API endpoint (including route changes, request/response structure changes, and endpoint behavior changes), `{artifacts_dir}/03-code/api-docs.md` must exist and be non-empty; if it is missing, FAILED immediately and ask the developer to generate it

### Code quality review
- [ ] **Security**: no SQL injection risk (all SQL uses parameterized queries)
- [ ] **Security**: no hard-coded credentials (passwords, keys, tokens, etc.)
- [ ] **Security**: user input is validated and filtered
- [ ] **Security**: sensitive operations have access control
- [ ] **Performance**: no obvious N+1 query problems
- [ ] **Performance**: large-data queries use pagination or streaming
- [ ] **Performance**: added/modified SQL queries have reasonable index support
- [ ] **Standards**: code changes match the design in tech-design.md
- [ ] **Standards**: no unhandled errors/exceptions (panics, uncaught exceptions, etc.)
- [ ] **Standards**: key business logic is logged

## Recommended checks (not mandatory, but encouraged)

- [ ] Function/method length is reasonable (no single function over 80 lines)
- [ ] Naming is clear and self-explanatory
- [ ] Necessary comments exist (complex logic, business rules, hack explanations)
- [ ] No redundant code (dead code, commented-out code blocks)
- [ ] Transaction control is reasonable (no long transactions, rollback handling exists)
- [ ] Concurrency safety (shared resources are protected by locks or use lock-free structures)

## Verdict criteria

| Result | Condition |
|------|------|
| **PASSED** | All "must pass" items are checked and there are no serious issues |
| **FAILED** | Any "must pass" item is unchecked, or a serious security/performance issue is found |
