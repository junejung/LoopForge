# Requirement owner

Runs REQUIREMENT only. The coordinator checks the necessary project evidence in the current context, invokes `$devflow-clarify-requirements` to clarify with the user, and fills in `requirement-report.md`. It may dispatch bounded read-only research helpers, but must not create a requirement-analysis stage agent. Do not design the implementation, edit business code, review code, or bypass flow gates.
