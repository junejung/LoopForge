# Flow contract

## Root directory and state

A full flow uses `artifacts/<task-slug>/` in the current directory. `task-slug` may contain only letters, digits, dots, underscores, and hyphens; when none is given, generate one from the task first and show it to the user.

Run the skill's bundled `scripts/workflow_state.py` with Python 3.8+; the script depends only on the standard library. In the commands below, `<PYTHON>` should prefer `python3`, and use `python` only after confirming its version meets the requirement:

- Initialize: `<PYTHON> <SKILL_ROOT>/scripts/workflow_state.py init --project-root . --slug <slug> --size <small|medium|large> --mode <auto|manual> [--require-design-artifacts] [--execution-mode <isolated|single-context>] [--host-adapter <adapter-id>]`
- Prepare a stage: `prepare --state artifacts/<slug>/workflow-state.json --stage <stage>`
- Prepare and generate the stage prompt: `<PYTHON> <SKILL_ROOT>/scripts/workflow_state.py prepare --state ... --stage <stage> --emit-prompt [--request <user goal>] [--input <extra path>] [--profile <confirmed profile rule>]`. This is a single call; run `build_stage_prompt.py` separately only when resuming a stage that has already been prepared. Downstream prompts hand off through the confirmed upstream artifacts and no longer embed the raw requirement text; the raw requirement is still used only for profile rule matching.
- Register a stage executor: `assign --state ... --stage <stage> --role <required-role> --executor-type <adapter-stage-executor> --executor-id <host-agent-id> --dispatch-tool <adapter-dispatch-tool> [--team-name <workflow-team>]` (not run for coordinator stages; team adapters must pass the team_name from the state)
- Register a read-only research helper: `helper --state ... --stage <stage> --role <helper-role> --executor-type <adapter-research-executor> --executor-id <host-agent-id> --purpose <bounded-purpose> --dispatch-tool <adapter-dispatch-tool> [--team-name <workflow-team>]`
- Start a stage: `start --state artifacts/<slug>/workflow-state.json --stage <stage>`
- Finish a stage: `finish --state ... --stage <stage> --result <completed|failed|overflow>`
- Approve a user/manual gate: `approve --state ... --stage <stage> [--user-confirmed]`. REQUIREMENT must pass `--user-confirmed` only after the user has explicitly confirmed the requirement report; the agent must never infer confirmation itself.
- Resume advice: `resume --project-root . --slug <slug> [--fresh-team]`; `resume --state ...` is also supported (read-only, returns the next action, does not re-initialize)
- Upgrade a legacy CodeBuddy state: `upgrade-team --state ...` (allowed only for policy v2 with no intermediate-stage agent registered or run yet; switches in place to team v3)
- Change the team owner: `rotate-team --state ...` (on team-topology resume, drops the old executor bindings, restores the old in-progress stage to pending, and returns the new team name)
- Check: `status|validate --state ...`

`init` refuses to overwrite when the slug already exists; to resume a task, run `resume` against the existing state and follow the returned action; never `init` again. Pass `--require-design-artifacts` for design-mockup tasks. medium/large default to `isolated` and must choose the `--host-adapter` that matches the real lifecycle tools.

In the team topology, `team_name` is a run-instance identifier that the state machine assigns at initialization from the task slug and a random `run_id`. Callers may use only the full name returned in the state file; do not rebuild the name from the slug alone or attach to a historical team of the same name; a new flow with the same slug must have a different name from the old team.
To resume in a different CodeBuddy main session, use `resume --fresh-team`. The result gives `delete_team_name`: delete exactly that team without reading its configuration, members, inbox, or state, then call `rotate-team` and create a new team. When the state file does not exist, it returns `restart-required`; delete the old team name it returns and stop resuming, without retrying.

## Fixed routes

```text
small:  PHASE-0 -> SOLO -> SUMMARY
medium/large: PHASE-0 -> REQUIREMENT -> DESIGN -> IMPLEMENT -> REVIEW
              -> TEST -> [KNOWLEDGE] -> SUMMARY
```

`SOLO` must still complete the plan, implementation, self-review, and targeted tests; they are merely merged into one stage. When the host supports sub-agents, delegate by responsibility; otherwise run in sequence. After a stage fails twice cumulatively, automatic progression stops.

Sizing uses impact scope rather than line count: a single module with an expected 3 files or fewer and no interface/data/architecture impact is small; cross-module or roughly 4-10 files is medium; anything larger, or involving interfaces, the data model, migrations, architecture, or high-risk releases, is large. When `SOLO` finds the limit exceeded, it ends with `overflow` and escalates to the medium route.

REQUIREMENT must wait for the user to confirm the requirement report in both `auto` and `manual` modes, and no DESIGN agent may be created before confirmation. Beyond that, `auto` flows continuously; `manual` also waits for approval after DESIGN, REVIEW, and TEST complete. A REVIEW failure goes back to IMPLEMENT for fixes; a failure in any other stage retries the current stage.

## Artifact contract

```text
artifacts/<task-slug>/
├── workflow-state.json
├── 01-requirement/requirement-report.md
├── 02-design/tech-design.md
├── 02-design/execution-plan.md
├── 02-design/design-context/           # design-mockup tasks only
├── 03-code/change-report.md
├── 03-code/api-docs.md                  # when IMPLEMENT changes an API
├── 03-code/review-report.md
├── 04-test/test-report.md
├── 05-knowledge/knowledge-report.md
├── 01-solo/solo-report.md               # small route only
├── 01-solo/api-docs.md                   # when SOLO changes an API
└── workflow-summary.md
```

Each stage receives only the exact artifacts the manifest declares. The prompt generator deterministically extracts the sections the current role needs from validated artifacts as a compact handoff; agents do not reopen the full upstream text by default, and read the source files only when the handoff is missing or contradictory.

[templates/manifest.json](../templates/manifest.json) is the single source of truth for fixed artifacts and conditional blueprints; the actual templates live in `templates/`. `prepare` copies only the fixed artifacts and does not overwrite existing files. When an HTTP API changes, the executor generates `api-docs.md` at its fixed path from the `api-docs-*` blueprint in the manifest. Stage executors delete every `{{...}}`, and any new artifact must be registered in the manifest.

The validator blocks missing contract sections, unfilled placeholders, empty content, too little content, and key semantic errors; it adds no extra gates for heading style or layout preferences.

## Stage gates

- `REQUIREMENT`: scope, exclusions, acceptance criteria, and open questions are clear; once content validation passes, show the user a summary and enter the mandatory confirmation gate.
- `DESIGN`: approach, affected files, risks, rollback, and validation commands are clear; `finish` runs execution-plan validation automatically.
- `IMPLEMENT`: at most 3 planned tasks per batch; mark a batch complete only after its validation passes.
- `REVIEW`: zero blocking findings; otherwise go back to `IMPLEMENT`. When the actual diff has HTTP API changes, missing API documentation or documentation that disagrees with the contract is blocked as P1.
- `TEST`: reuse the project's existing test capabilities inventoried in DESIGN. When E2E already exists and the change falls within its coverage, add the corresponding cases; when it does not, do not force it in. Tests may be added but production code must not be modified, and failed, blocked, and not-run results are distinguished.
- `KNOWLEDGE`: a conditional stage. After TEST, first judge whether the knowledge is worth recording; run it when there are new module/interface constraints, unexpected failure modes, diagnostic methods, compatibility/data/security/operations pitfalls, or reusable recovery methods. When there are only routine results, one-off processes, or things existing documentation already covers, skip with `decide-knowledge --decision skip --reason ...`. Do not decide by size.
- `SUMMARY`: `finish` automatically re-validates all completed stages and required artifacts in the actual route, without mixing the small and medium/large contracts.

Each `prepare` records a baseline of the required artifacts. `finish --result completed` accepts only artifacts that were newly created or changed after prepare; an old report cannot pass the gate directly.

External write operations still require explicit user authorization and cannot be triggered automatically by the state machine.
