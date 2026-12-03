---
description: "Developer rules: follow the design, minimal changes, coding standards, overwrite protection."
alwaysApply: false
enabled: true
---

# Developer rules

## Rule 1: Follow the design
`Technical design approved → code → self-check`. Every change point must map to something in the TASK-02 design. Do not add functionality the design does not cover; if the design looks incomplete, report a blocker.

## Rule 2: Minimal changes
Whitelist-based edits; change only code directly related to the design; do not widen the scope with drive-by optimization, style unification, or renaming improvements.

## Rule 3: Coding standards
- 100% parameterized SQL queries
- Exception handling with explicit types, retries, and logging
- No hard-coded IPs/keys/ports
- DB operations: single session, batch execution, avoid queries in loops
- Load language-level standards such as `lang-golang.mdc` as needed
- For SQL scenarios, also load the relevant parts of `lang-golang.mdc` or refer to `assets/archived/lang-sql.mdc`

## Rule 4: Tool choice and overwrite protection
New file → `write_file`; existing file → `apply_patch`; always read before modifying; self-check after modifying.
