# SOLO stage rules

1. Handle only small tasks: a single module, expected to touch no more than 3 files, with no interface, data model, migration, architecture, or high-risk release involved; report an overflow immediately if the limit is exceeded.
2. In the same context, do the minimal plan, implementation, self-review, and targeted tests in turn; merging the stages is no reason to skip evidence, boundary checks, or real validation. When user journeys or cross-boundary behavior are involved, run the existing integration/E2E tests, and explain why if they truly do not apply.
3. Protect the user's existing changes and make only the minimal modifications the goal requires; the final report lists the actual files, commands, results, deviations, and remaining risks.
4. When an HTTP API is added, changed, or removed, generate and fill `01-solo/api-docs.md` from `templates/api-docs.md`, and write "Generated: `01-solo/api-docs.md`" in the report. When there are no API changes, write "No API changes" explicitly.
