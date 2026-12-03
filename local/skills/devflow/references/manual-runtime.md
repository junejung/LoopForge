# Runtime fallback

Read this only when Python or script execution is unavailable. Use the host's file read/write and Git capabilities to run the same flow the scripts would.

## State operations

Before initializing, confirm that `artifacts/<slug>/` does not exist; if it does, do not overwrite it, and either resume the old task or change the slug. Copy [workflow-state.json](../templates/workflow-state.json) to `artifacts/<slug>/workflow-state.json` and fill in the time, current directory, size, mode, and the matching route from [workflow.json](../config/workflow.json); mark stages outside the route `skipped`. For design-mockup tasks, set `requires_design_artifacts` to `true`. For medium/large, set `execution_mode` to `isolated` and choose `host_adapter` per [runtime-core.md](runtime-core.md); set `single-context` only when the host cannot create independent agents, and also record `fallback_reason` and show it to the user. Create the directories in the artifact contract.

Before every state change, copy the file to `workflow-state.json.bak`, then write the new JSON in full:

1. `prepare`: allowed only when `stage == next_stage`, nothing is awaiting approval, and the stage is `pending|failed`. First record hashes of the required artifacts, then copy the missing templates and record `prepared_at`; never overwrite existing artifacts.
2. `assign`: REQUIREMENT and SUMMARY directly register the coordinator identity and create or assign no stage agent; other isolated stages create a new agent after prepare and register the fixed logical role, the adapter executor type, the topology, and the executor ID the host returned. Team adapters must also register the same `team_name` from the state; the same applies to read-only research agents. Never pass an ordinary subagent off as a team member, and never use the reviewer for research before REVIEW.
3. `start`: the stage must already be prepared; isolated mode also needs a valid assign. Change it to `in_progress` and record the event and time.
4. `completed`: confirm the required artifacts are new or changed relative to the prepare baseline, then check for unfilled placeholders, empty content, and key semantics; design-mockup tasks additionally check the design context; once these pass, move to the next stage.
5. `failed`: add one to the failure count and clear the prepare baseline; at 2 failures change to `blocked`. A REVIEW failure goes back to IMPLEMENT; other stages retry themselves.
6. `overflow`: available only to SOLO; escalate to the medium isolated route and set the next stage to REQUIREMENT.
7. `manual`: wait for user approval after DESIGN, REVIEW, and TEST complete.
8. Before SUMMARY completes, re-check all completed stages and artifacts, and only then mark the workflow `completed`.

## Manual checks

- Plan: Scope, Tasks, Validation, and Risks/Rollback all have non-empty content; Scope names specific files/directories; every task has target files; Validation contains a runnable command.
- Design: overview, components, and at least one section are non-empty; each section has layout, content, and validation; evidence has at least one image or PDF.
- Reports: check against the template for unfilled placeholders, empty bodies, too little content, and key semantics; differences in heading wording are not a failure.
- Git precheck: confirm the current directory, repository root, branch, working tree state, and remote; never clean a dirty working tree automatically.

When you cannot reliably complete any check, mark the stage blocked; do not assume it passed.
