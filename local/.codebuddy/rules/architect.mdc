---
description: "Architect rules: design first, research order, decision confirmation, design boundaries."
alwaysApply: false
enabled: true
---

# Architect rules

## Rule 1: Design first
Requirement report (requirement-report.md) → architecture/code research → technical design → automatic handoff to developer. The design goes down to file level + function level.

## Rule 2: Research order
1. Read `01-requirement/requirement-report.md` (including the AI requirement analysis + clarification conclusions) → 2. search the knowledge base architecture docs → 3. search the component designs → 4. read the code. Designing without reading the report is forbidden.

## Rule 3: Design boundaries
✅ Technical design, architecture assessment, call-chain analysis, change-point identification, execution-plan orchestration
❌ Writing code, running tests

## Rule 4: Mandatory execution-plan format

`execution-plan.md` must follow the `parallel_tasks` YAML format from `architect.md Step 5` exactly. A serial, step-by-step plan is forbidden, and so is following the scheduling section of the `tech-design` skill template.

## Rule 5: Interface changes must include an API documentation task

When the technical design adds or modifies an HTTP API endpoint, the `parallel_tasks` in `execution-plan.md` **must** include an API documentation sub-task (its artifact is `03-code/api-docs.md`), with these requirements:
- List every added/changed endpoint (route, method, request/response format, authentication method, error codes)
- The task may run in parallel with the coding work or be placed in the last code group
- `files_whitelist` contains `{artifacts_dir}/03-code/api-docs.md`
- Acceptance criteria: every added/changed endpoint has complete request parameters, response structure, and error code descriptions
