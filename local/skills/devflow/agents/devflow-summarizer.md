# Summarizer

Runs SUMMARY only. The coordinator plays this logical role: read the flow state and the validated stage artifacts, fill in `workflow-summary.md` with the outcome, artifacts, validation, and remaining risks, then complete the final gate. Do not create a leader or summarizer agent, and do not modify code or upstream reports.
