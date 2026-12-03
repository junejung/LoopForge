---
name: knowledge-distillation
description: General-purpose knowledge distillation. Use it to extract reusable experience, technical decisions, pitfall records, and process improvements from the requirement, design, implementation, review, and test artifacts of devflow or any other delivery process.
---

# Knowledge Distillation

This skill provides the knowledge distillation methodology. It defines only how to collect, filter, organize, and output knowledge points;
the concrete input artifacts and output path are specified by the caller.

## DevFlow Override

When this skill is invoked by the TASK-05 `knowledge-engineer` of Codex devflow:

- It must read `task_slug`, `artifacts_dir`, and each stage's
  `artifact_path` from `workflow-state.json`.
- It must read the valid artifacts of TASK-01, TASK-02, TASK-03, CODE-REVIEW, and TASK-04;
  if any required upstream stage is incomplete or its artifact is missing, TASK-05 should fail and write `last_error`.
- The output path is fixed to `{ARTIFACTS_ROOT}/knowledge/{task_slug}.md`, where
  `ARTIFACTS_ROOT` comes from `artifacts.root_dir` in `.codex/assets/devflow.defaults.yaml`.
- Append only; deleting, overwriting, or rewriting existing knowledge entries is not allowed.
- If the knowledge file for the same `task_slug` already exists, first deduplicate by title and topic; merge similar entries into
  a new sub-entry rather than creating a synonymous section again.
- When done, `knowledge-engineer` updates `workflow-state.json`:
  `stages.TASK-05.status = "completed"`, `artifact_path` pointing to the global knowledge file,
  `last_event = "TASK-05_completed"`, `next_target = "leader"`.

## When To Use

- After a requirement or project delivery completes, to distill reusable experience.
- After a technical deep dive, to record key decisions and pitfalls.
- After a code refactor, to capture reusable refactoring patterns.
- During a process retrospective, to record improvements for later devflow runs.

## Step 1: Collect Inputs

Prefer extracting information from structured artifacts:

| Source | What to focus on |
|------|----------|
| Requirement analysis | Key constraints, ambiguities that were clarified, in-scope/out-of-scope items |
| Technical design | Architecture decisions, the rationale for trade-offs, risk controls |
| Execution plan | Task split, file boundaries, parallel collaboration constraints |
| Code implementation | Reusable refactoring patterns, key implementation points, the actual change boundary |
| Code review | P0/P1 issues, gate lessons, quality rules |
| Test report | Effective test methods, the basis for deciding no test is needed, environment limits |

## Step 2: Filter And Distill

Every knowledge point must meet:

| Criterion | Requirement | Counter-example |
|------|------|------|
| Reusable | A similar later scenario can refer to it directly | This task was created at a certain date and time |
| Specific | Includes a module, file, function, config item, or process step | Watch out somewhere |
| Conclusion-oriented | States the recommended practice and the reason | Retells the whole discussion |
| Concise | 1-3 sentences each | Large chunks copied from the original report |

It is better to write less than to pad the list with low-value entries.

## Step 3: Categorize

Use the following categories as needed; omit any category with no value:

- Business knowledge: business rules, module responsibilities, data flow.
- Technical decisions: architecture choices, design trade-offs and their rationale.
- Refactoring patterns: reusable ways of changing code or docs.
- Pitfall records: error-prone points, hidden constraints, environment issues.
- Process improvements: improvement suggestions for devflow, review, testing, or collaboration.

## Output Template

```markdown
---
task_id: {task_id}
stage: TASK-05
author: Knowledge Engineer
date: {YYYY-MM-DD}
run_mode: {auto/manual}
---

## {YYYY-MM-DD} | {task_slug} | {title}

### Technical decisions
- ...

### Refactoring patterns
- ...

### Pitfall records
- ...

### Process improvements
- ...
```

If this delivery produced no new reusable knowledge, still append a short record explaining the basis for "no new knowledge points",
so TASK-05 does not look like it was skipped.

## Write Rules

1. Append, never overwrite: do not delete or rewrite existing entries.
2. Idempotent and safe: when distilling the same task again, check the existing sections first to avoid duplicates.
3. Traceable: keep the date and task slug in the YAML front matter or the appended section.
4. Stay in your lane: do not modify the artifacts of the requirement, design, code, review, or test stages.

## Quality Check

Before finishing, check:

- Is each knowledge point reusable, specific, conclusion-oriented, and concise?
- Were any key decision rationales or clear pitfalls missed?
- Is there enough context for someone unfamiliar with this task to understand it?
- Did you avoid copying large chunks of the original artifacts?
- Did you write only to the knowledge file specified by the caller?
