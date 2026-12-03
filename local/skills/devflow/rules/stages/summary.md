# SUMMARY stage rules

1. Summarize only the stage artifacts the state machine has validated and the actual results; do not re-implement, patch upstream artifacts, or create a summary sub-agent.
2. List the delivery outcome, artifact paths, actual validation, items not run, remaining risks, and blockers explicitly; do not declare the whole flow complete when any required stage has not passed.
3. Do not rewrite anything planned, inferred, or self-reported by a stage as verified fact.
