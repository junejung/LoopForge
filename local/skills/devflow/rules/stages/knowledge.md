# KNOWLEDGE stage rules

1. This stage runs only after the gate confirms there is new reusable knowledge, regardless of task size. Distill cross-task reusable knowledge only from the final diff, confirmed decisions, and review and test evidence; do not record one-off change lists, routine commands, or anything the project's existing documentation already covers.
2. Distinguish facts, decisions, inferences, and lessons; do not record process notes that cannot be reused or have not been verified as conclusions.
3. Prefer module boundaries, interface constraints, pitfalls, diagnostic clues, verification methods, and safe rollback methods; do not copy whole upstream reports.
4. Do not overwrite the project's existing knowledge, modify the implementation, or re-adjudicate the requirement or review conclusions.
