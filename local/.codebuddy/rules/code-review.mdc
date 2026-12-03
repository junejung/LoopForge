---
description: "Code review rules: review dimensions, severity classification, report format. Loaded by the code-reviewer agent in the CODE-REVIEW stage."
globs: "**/*.md"
alwaysApply: false
---

# Code review rules

## R1: Review dimensions and priorities

| Priority | Dimension | Description |
|--------|------|------|
| P0-critical | Security vulnerabilities | SQL injection, XSS, CSRF, hard-coded credentials, unauthorized access |
| P0-critical | Data security | Sensitive data stored/transmitted in plaintext, sensitive information leaked in logs |
| P1-major | Performance | N+1 queries, missing indexes, full table scans on large data, memory leaks |
| P1-major | Error handling | Uncaught exceptions, swallowed errors, missing fallback strategy |
| P2-suggestion | Code standards | Poor naming, overly long functions, excessive cyclomatic complexity |
| P2-suggestion | Maintainability | Magic numbers, duplicated code, missing comments |

## R2: Severity classification

- **P0 (critical)**: must be fixed; the review result is FAILED. Includes: security vulnerabilities, data-loss risk, production-incident hazards
- **P1 (major)**: must be fixed; the review is FAILED when there are ≥1 P1 issues. Includes: performance problems, error-handling defects, functional defects
- **P2 (suggestion)**: optional to fix; does not affect the review conclusion

**Verdict rule**: any P0 or P1 → FAILED (send back to developer to fix); only P2 or no issues → PASSED

## R3: SQL review points

Following the `sql-standard.mdc` rule, check in particular:
- All SQL must be parameterized (string concatenation is forbidden)
- New queries need index support (WHERE / JOIN / ORDER BY columns)
- No SELECT * (an explicit column list is required)
- Paginated queries need sensible limits (unbounded deep paging is forbidden)
- Keep the transaction scope minimal (long transactions are forbidden)

## R4: Review report format

The review report must contain:
1. **Review conclusion**: PASSED / FAILED + statistics
2. **Issue list**: grouped by severity; each issue includes the file path, line number, category, description, and suggested fix
3. **Improvement suggestions**: optional architecture/design improvement suggestions

## R5: Behavior constraints

- ✅ Only review and produce the report
- ❌ Do not modify code, run tests, or refactor
- ❌ Do not skip P0 issues
- ❌ Do not lower the review standard because of time pressure

## R6: Plan completeness check (P1)

code-reviewer must check each PT's `acceptance` items in `execution-plan.md` against the **Acceptance verification results** table in `change-report.md`:
- Every acceptance item must be present and its result must be PASS
- Missing acceptance verification → P1 issue
- Acceptance verification result is FAIL → P1 issue
- The number of acceptance items differs from execution-plan → P1 issue
