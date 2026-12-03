# Execution context model

## Required topology

medium/large default to `isolated`: REQUIREMENT is done in the coordinator context; DESIGN, IMPLEMENT, REVIEW, and TEST each create a fresh, independent execution context just in time. After TEST, run the knowledge-value gate first, and create a KNOWLEDGE agent only when there is new reusable knowledge; SUMMARY is done by the coordinator. The coordinator must not produce intermediate isolated-stage artifacts itself, and must not have one agent take on several stages in a row. small defaults to `single-context`.

| Stage | Required role | Responsibility boundary |
|---|---|---|
| REQUIREMENT | `devflow-requirement-owner` | The coordinator researches the necessary evidence, invokes `$devflow-clarify-requirements` to run the interaction, and writes the requirement report; no stage agent is created |
| DESIGN | `devflow-architect` | Designs the approach and plan from the requirement report |
| IMPLEMENT | `devflow-developer` | Implements only in-plan changes and writes the change report |
| REVIEW | `devflow-code-reviewer` | Reviews only the completed implementation and the actual diff |
| TEST | `devflow-test-engineer` | Independently adds the necessary tests and runs risk-tiered validation; writes tests only and does not change production code |
| KNOWLEDGE | `devflow-knowledge-engineer` | Conditional: distills new, cross-task reusable knowledge from the final evidence |
| SUMMARY | `devflow-summarizer` | The coordinator plays this logical role, compiles the validated artifacts, and completes the final gate; no leader/summarizer agent is created |

The names in the table are the workflow's logical roles and do not require the host to have an agent definition with the same name. The REQUIREMENT logical role is bound to the coordinator; adapters should use a small number of generic host executors and inject the logical role into the other stages through `build_stage_prompt.py`. DESIGN and later stages must still create fresh instances on demand, and must not pre-create roles for stages not yet entered during initialization. A CodeBuddy instance must be an independent member of the same workflow team, carrying `team_name`, and must not be an ordinary task subagent.

Coordinator stage execution: `prepare --emit-prompt` → `start` → the coordinator fills in the artifacts → `finish`. Other isolated stage execution: `prepare --emit-prompt` → create the agent through the adapter → `assign` with the real host ID and executor type → `start` → wait for the artifacts → `finish`. A stage agent must first run the self-check command in the prompt and fix its own artifacts; it must not hand template or format repairs to the coordinator. Never hand-write, guess, or reuse IDs across stages.

Only when the host explicitly does not support independent agents may medium/large use `single-context`; initialization must supply a specific `--fallback-reason` and tell the user that isolation has been downgraded; never degrade silently. IMPLEMENT runs at most 3 tasks in parallel whose file sets do not overlap, and runs serially when there are shared files, ordering dependencies, or migration dependencies.

## Research helpers

A stage executor or the coordinator may start a helper agent for bounded read-only research, but it may be registered only as:

- `devflow-code-explorer`: locates code, call chains, data structures, APIs, and tests; gives no review verdict, does not modify code, and does not write the main stage artifact.
- `devflow-knowledge-retriever`: searches project documents, past decisions, and the knowledge base; does not modify code and does not write the main stage artifact.

Create a new instance with the adapter's generic read-only executor, and register it with `devflow-code-explorer` or `devflow-knowledge-retriever` as the audit role; do not copy a host definition for every logical helper, and do not substitute a stage role instead.

Do not start a helper for a simple `rg`, a single-file read, or a question the current agent can already answer. When a large body of research context needs isolating, first merge the related questions of the same scope into one helper; start a second only when the two scopes truly do not overlap and parallelism helps. Use `scripts/build_helper_prompt.py --role ... --purpose ... [--scope ...]` to generate a prompt with the scope and stop conditions. Never use `devflow-code-reviewer` for any research before REVIEW.

## Context handoff

Upstream inputs are defined by the exact artifact list in `agents/manifest.json`. The prompt generator extracts only the sections the current role needs as a compact handoff, and downstream stages do not reopen the full reports by default; SUMMARY receives only the final delivery, review, test, and optional knowledge evidence. Pass only the code, diff, or helper fact summaries the current stage strictly needs, and not the full conversation, full tool logs, or unrelated reasoning.

`executor_role`, `executor_type`, `executor_id`, `executor_topology`, `team_name`, and `helpers` in `workflow-state.json` are the isolation audit evidence. When a field is missing, the logical role, host type, or topology does not match, the team name is inconsistent, or the same executor ID is reused across stages, the isolated state must not start or pass.
