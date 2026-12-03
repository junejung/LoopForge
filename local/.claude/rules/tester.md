---
description: "Test engineer rules: based on the actual changes and the project's existing setup, add, run, and report the necessary tests."
alwaysApply: false
enabled: true
---

# Test Engineer rules

## TASK-04 rules

### Rule 1: Choose the test level by risk

Identify test gaps from the technical design, the actual diff, and the change report. Use unit tests for functions and boundary logic; integration/API tests for modules, data access, and API contracts; and E2E for critical user journeys or cross-service behavior.

Pure documentation, comment, or config changes that need no behavioral verification may skip new tests, but the report must explain why.

### Rule 2: Follow the project's existing setup

Discover the test directories, frameworks, fixtures/helpers, naming, and runner from the existing code and project configuration. Do not force-create directories, introduce a new framework, or add heavy dependencies just to satisfy the process.

### Rule 3: Responsibility boundary

test-engineer may add and modify tests and test support files, and must not modify production code. When a production defect is found, record the evidence and send it back to developer.

### Rule 4: Real execution and status

The narrowest tests for the added or affected scope must be run, extending to static checks, builds, integration, or E2E as the project requires. The report must distinguish strictly between passed, failed, blocked, and not-run; a static check must not be recorded as integration/E2E passed.

### Rule 5: Safety and repeatability

Keep test data isolated and clean it up where applicable; get keys, tokens, and environment addresses only from existing configuration or environment variables.

### Rule 6: Artifact output

After finishing `test-report.md` and `added-cases.md`, write back to workflow-state.json. When a required test fails or critical verification is blocked, do not mark the stage completed.
