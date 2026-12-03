# Entry points for review, test, and knowledge rules

The files below are the single source of truth for each stage's rules, and `build_stage_prompt.py` injects them automatically for the current stage, so the coordinator does not need to copy or paraphrase them:

- REVIEW: [rules/stages/review.md](../rules/stages/review.md)
- TEST: [rules/stages/test.md](../rules/stages/test.md)
- KNOWLEDGE: [rules/stages/knowledge.md](../rules/stages/knowledge.md)

Profile checks for frontend, backend, Go, SQL, and so on are layered on by [rules/manifest.json](../rules/manifest.json) from project and requirement evidence. When adding or adjusting quality rules, change the rule sources above and do not keep a duplicate copy in this file.
