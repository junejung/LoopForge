# IMPLEMENT stage rules

1. Read the execution plan, project rules, and target files first, and implement only the behavior in the plan. When the plan is missing something, the evidence conflicts, or product scope would have to widen, stop and report; do not quietly design on your own.
2. Protect the user's existing changes: read the current state before editing, avoid overwriting unrelated diffs, and do not refactor, unify style, or upgrade dependencies on the side.
3. Execute tasks in dependency order and by target file, at most 3 related tasks per batch. Run shared files, migrations, or generation steps that depend on each other in sequence.
4. Follow the project's existing error handling, configuration, logging, testing, and dependency conventions; never hard-code credentials, internal addresses, or environment-specific values.
5. Implement together with the unit, integration, contract, or E2E tests the execution plan explicitly requires; do not push in-plan tests wholesale to the TEST stage. For each batch, run the narrowest validation first, then the static checks, tests, or builds the plan requires, and record only actual results.
6. The change report maps item by item to the actual changes, validation evidence, deviations from the plan, and remaining risks; do not approve your own implementation.
7. Judge from the actual diff whether an HTTP API was added, changed, or removed. If so, copy `templates/api-docs.md` to generate and fill `03-code/api-docs.md`, and write "Generated: `03-code/api-docs.md`" in the change report. If not, write "No API changes" explicitly.
