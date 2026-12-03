---
name: devflow
description: Use when the user explicitly asks for a structured, resumable, multi-stage software delivery flow, or asks to continue an existing task with devflow. Covers task sizing, requirements, design, planning, implementation, design-mockup fidelity, code review, testing, fixed artifact archiving, knowledge capture, and preview deployment; works across agents, languages, frameworks, and repositories. Ordinary one-off small edits, standalone Q&A, or code operations that need no flow orchestration should not trigger it just because they are software development.
---

# DevFlow

## Required steps

1. Set the user's current directory as `PROJECT_ROOT`; do not look in parent directories or switch projects automatically. First read the host project instructions, then run `python3 <SKILL_ROOT>/scripts/inspect_context.py .` to discover the project's actual conventions.
2. Before starting any stage, read [rules/core.md](rules/core.md). `rules/` is not loaded automatically by the host; `build_stage_prompt.py` deterministically injects the core rules, the current stage rules, and any profile rules matched by project evidence, according to [rules/manifest.json](rules/manifest.json).
3. For the full flow, read [references/workflow-contract.md](references/workflow-contract.md). For medium/large, also read [references/agent-execution.md](references/agent-execution.md) and [references/runtime-core.md](references/runtime-core.md), and load only one matching `adapters/` implementation.
4. For each stage, prefer `workflow_state.py prepare ... --emit-prompt` to prepare the templates and generate the prompt in one step, then run `start → finish`; call `build_stage_prompt.py` separately only for a resumed state that has already been prepared. REQUIREMENT and SUMMARY are run by the coordinator in the current context and create no stage agent; for the other route stages in isolated mode, add `spawn → assign` after the prompt and before start. Run `assign` only after the host has actually returned an executor ID, and register the `executor_type` the adapter requires.
5. REQUIREMENT invokes `$devflow-clarify-requirements` to complete the evidence analysis, user interaction, and requirement report. Once the report passes content validation, show the user a summary and wait for explicit confirmation; only after that may you run `approve --stage REQUIREMENT --user-confirmed` and enter DESIGN. DESIGN and the later isolated stages read only the upstream artifacts the manifest allows and the evidence currently needed, and the coordinator must not write them on their behalf.

The scripts depend only on the Python 3.8+ standard library. When Python is unavailable, read [references/manual-runtime.md](references/manual-runtime.md) and run the equivalent gates; do not skip them.

## Read on demand

- Frontend, backend, Go, SQL, and design-mockup profile rules are selected automatically by the stage prompt; when the classification is unclear but the user or project has confirmed it, add one explicitly with `build_stage_prompt.py --profile <id>`.
- Review, test, and knowledge-capture rules are injected automatically per stage; see [references/quality.md](references/quality.md) for the entry points.
- When the user explicitly asks for a preview or deployment: [references/preview-deploy.md](references/preview-deploy.md)

When you cannot classify, check the project evidence first; do not inject every profile rule just because it "might be relevant". Mixed projects can combine several profiles.

## Non-negotiables

- `agents/manifest.json` is the single source of truth for logical roles, responsibilities, and upstream stages; `templates/manifest.json` is the single source of truth for artifacts. Adapters map only a few host executors and must not duplicate the logical role list.
- `prepare` only generates missing templates and records a baseline; it does not overwrite existing artifacts. Stage executors fill in the templates and delete every `{{...}}`; do not rework repeatedly over heading wording or layout.
- For medium/large, REQUIREMENT and SUMMARY are run by the coordinator; DESIGN, IMPLEMENT, REVIEW, and TEST each use an independent agent. KNOWLEDGE is a conditional stage: create an agent only when there is new reusable knowledge, otherwise skip it and leave the rationale with `decide-knowledge --decision skip --reason ...`; do not apply a one-size-fits-all rule by size. Only when the host truly does not support it may you downgrade to `single-context`, with a specific reason.
- The user-confirmation gate in REQUIREMENT cannot be skipped in either `auto` or `manual` mode; without explicit user confirmation, do not create the DESIGN executor.
- Protect the user's existing changes; never stash, commit, push, deploy, or perform other unauthorized external write operations automatically.
- Declare completion only on the basis of real commands, observations, and artifacts, and clearly distinguish passed, failed, blocked, and not-run.
