# DevFlow Skills

This directory provides a portable software delivery workflow:

- `devflow/`: task sizing, requirement clarification, design, planning, implementation, review, testing, knowledge capture, and summary.
- `devflow-clarify-requirements/`: the clarification skill used in the requirement stage, invoked by the main coordinator agent in the current session.

The scripts depend only on the Python 3.8+ standard library. Currently supported: CodeBuddy, Codex, Cursor, Claude Code, Pi, DeepSeek Harness, and Hermes Agent.

## Flow

```text
small:  SOLO → SUMMARY

medium / large:
REQUIREMENT → DESIGN → IMPLEMENT → REVIEW → TEST → [KNOWLEDGE] → SUMMARY
```

- REQUIREMENT: the main agent researches, asks the user, and fills in the requirement report, and creates no requirement-analysis agent; once the report passes validation, the user must explicitly confirm it before DESIGN can begin.
- DESIGN, IMPLEMENT, REVIEW, TEST: each stage creates a new independent agent. DESIGN inventories the project's existing test capabilities once; TEST may add tests and fixtures but must not modify production code. When the project already has E2E and the change falls within its coverage, it must be updated to match; when there is no E2E, none is forced in for the process.
- KNOWLEDGE: a conditional stage. Create an agent when there are new reusable constraints, pitfalls, diagnostics, or rollback knowledge not yet covered by project documentation; with only routine results or existing knowledge, record the reason and skip.
- SUMMARY: the main agent compiles the validated artifacts and creates no leader/summarizer agent.
- Code or knowledge research may use independent read-only helpers, but the reviewer may be used only for the formal REVIEW.

Workflow artifacts are written to the project's `artifacts/<task-slug>/`, and the state is kept in `workflow-state.json`.

## Installation

Use the unified CLI that LoopForge Local provides. The source install commands below run from the repository root; the Portable edition uses its own `skills` command group:

```bash
pipx install ./local
loopforge skills install codebuddy
loopforge skills install codex
loopforge skills install cursor
loopforge skills install claude
loopforge skills install hermes
```

Hermes Agent uses the project-level `.hermes/skills/`; after installing, run
`hermes skills trust .` in the project root, then use `/devflow <software delivery request>`. Hermes's medium/large
stages create independent sub-agents through the public `delegate_task` tool; without that tool you must record the reason and downgrade to
`single-context`. The installer does not touch `~/.hermes/config.yaml` or the user profile. When you want separate
status, result, and approval commands, install the optional native plugin per [`hermes-plugin/README.md`](../hermes-plugin/README.md)
and use `/loopforge status|result|approve`; `/devflow` remains the workflow entry point.

`loopforge skills status/update/uninstall <host>` and `loopforge doctor` use
`.devflow/install-state.json` to protect user files. The adapter commands below remain only as development and
troubleshooting entry points, and are no longer the primary way for users to install.
On a conflict with an old skill file or symlink, it stops by default; after confirming the replacement, use
`loopforge skills install <host> --force`.

### CodeBuddy

Expose `devflow` as a project skill, then run the adapter installer:

```bash
mkdir -p <project-dir>/.codebuddy/skills
ln -s <absolute-path-to-this-repo>/devflow <project-dir>/.codebuddy/skills/devflow
python3 <absolute-path-to-this-repo>/devflow/adapters/codebuddy/install.py \
  --project-root <project-dir> \
  --refresh-managed
```

After installing, use `/devflow <software delivery request>`. Use only the new `/devflow` command, and do not mix it with the legacy `/start-devflow`, `architect`, or `leader` workflows. The new CodeBuddy needs only:

- `devflow-stage-executor`
- `devflow-research-helper`

For medium/large, each run creates one `multi-agents-devflow-<task-slug>-<run-id>` team, so a historical team with the same slug cannot route messages back to an old main. The stages the actual route has run by agents create independent team members on demand; the creation call must carry the full `team_name` from the state and pass the complete stage rules and task once in the initial prompt; the first run is not dispatched a second time through `send_message`. Stage results come back to main through `send_message`. An ordinary `task` subagent is not a valid CodeBuddy stage executor.

### Cursor

```bash
python3 <absolute-path-to-this-repo>/devflow/scripts/install_adapter.py \
  --adapter cursor \
  --project-root <project-dir> \
  --refresh-managed
```

After reopening the Cursor session, use `/devflow <request>`. The current session must actually provide `Task`.
The installer generates two host agents from the Cursor manifest and links `.cursor/skills/`
to the canonical `skills/`; do not edit the generated agent files directly.

### Claude Code

```bash
python3 <absolute-path-to-this-repo>/devflow/scripts/install_adapter.py \
  --adapter claude \
  --project-root <project-dir> \
  --refresh-managed
```

After `.claude/skills` or `.claude/agents` is first created, restart Claude Code, then use `/devflow <request>`.
Claude Code agents are generated with their own permission fields, but the executor body shares
the same source as Cursor.

On platforms that cannot create symlinks, add `--copy-skills` to the install command. A copy install records a managed manifest in the host
directory; after the upstream skill is updated, running the install command again with `--copy-skills` and
`--refresh-managed` refreshes it deterministically, and same-named directories not managed by the installer are always kept.

### Codex

Copy or link the two skill directories into `${CODEX_HOME:-~/.codex}/skills/`, then ask Codex to use `$devflow` in the project. The Codex adapter uses dynamically created independent agents and needs no project-level agent files.

## Run modes

- `auto`: continue to the next stage once the stage gate passes.
- `manual`: wait for human approval after DESIGN, REVIEW, and TEST.
- `isolated`: the default mode for medium/large; intermediate stages use independent agents.
- `single-context`: a downgrade used only when the host truly cannot create independent agents, with the reason recorded.

In both `auto` and `manual`, medium/large pause after the REQUIREMENT report is complete and wait for the user to confirm the goal, scope, exclusions, key decisions, and acceptance criteria. This confirmation is a mandatory gate and is not part of automatic progression.

Frontend, backend, and mixed tasks share one state machine and artifact contract. DevFlow loads `references/frontend-workflow.md`, `backend-workflow.md`, or the design-mockup reference per task; do not split it into two duplicate skills.

## Resuming a task

Do not run `init` again for an existing slug. In CodeBuddy, just enter:

```text
/devflow resume <task-slug>
```

<!-- i18n:zh-compat - the Chinese resume keyword 继续 stays recognized -->
The Chinese form is also supported: `/devflow 继续 <task-slug>`. You do not need to supply the `workflow-state.json` path. The script call is:

```bash
python3 <skill-path>/scripts/workflow_state.py resume \
  --project-root <project-dir> \
  --slug <task-slug> \
  --fresh-team
```

`resume` returns a JSON action:

- `prepare`: prepare the next stage.
- `spawn-and-assign`: create the stage agent per the adapter topology and register the real ID; CodeBuddy creates a new member under the same team.
- `start-assigned`: start the registered executor.
- `continue-executor`: continue the existing in-progress agent without creating a new ID.
- `upgrade-team`: when a legacy CodeBuddy v2 state has not registered intermediate-stage executors yet, first upgrade it in place to team v3.
- `rotate-team`: when CodeBuddy resumes from a new main session, first delete the same-named old team that is returned, then assign a new team and drop the old executor bindings.
- `restart-required`: the state file does not exist; delete the returned old team of the same name, stop resuming, and resubmit the original request.
- `approve`: handle user confirmation or a manual gate; REQUIREMENT uses `--user-confirmed` only after explicit user confirmation.
- `assess-knowledge`: judge from the final diff, review, and test evidence whether to run KNOWLEDGE; decide by knowledge value, not task size.
- `completed`: the flow is complete.

For advanced use, you can still specify the full path with `--state <workflow-state.json>`.

State and artifact checks:

```bash
python3 <skill-path>/scripts/workflow_state.py status --state <state-path>
python3 <skill-path>/scripts/workflow_state.py validate --state <state-path>
```

## Self-tests and evaluation

After changing the skill, run:

```bash
python3 devflow/scripts/validate_config.py
python3 -m unittest discover -s devflow/tests -v
python3 <skill-creator-path>/scripts/quick_validate.py devflow
```

The regression tests cover: headings misread inside Markdown code blocks, the execution-plan contract, project-instruction discovery, stage-prompt self-checks, rejection of the wrong host agent, resume advice, and a full medium lifecycle that creates no requirement/summary sub-agents. The CLI E2E cases additionally cover a real temporary project, code tests, stage prompt generation, artifact gates, and flow completion. After a real task finishes, run `validate` against its `workflow-state.json` to check the actual artifacts and host handoffs.
