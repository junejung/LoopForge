# Main Agent dispatch protocol (Team mode)

The Main Agent acts as the team lead and drives the workflow through `workflow-state.json` + `send_message`.

## Startup protocol

### Step -1: Clean up a same-named Team for this task (safe cleanup) ⚠️

Before every new workflow starts, **clean up only a leftover team with the same name as this TASK_SLUG**, so that parallel tasks are not deleted by mistake:

1. Compute this team's name: `multi-agents-devflow-${TASK_SLUG}`
2. Scan the `.codebuddy/teams/` directory for a team directory with the same name
3. If a leftover team with the same name exists:
   - Try to clean up that specific team with `team_delete()`
   - If `team_delete()` fails, delete the `.codebuddy/teams/multi-agents-devflow-${TASK_SLUG}/` directory directly
4. Continue after confirming the same-named team is gone

> ⛔ **Never clean up other teams**: in multi-instance parallel scenarios (several IDEs / several CodeBuddy Code processes), other `multi-agents-devflow-{OTHER_SLUG}` teams belong to other tasks that are still running and must not be touched.

### Step 0: Read configuration (minimum necessary) ⚡

Read these files (**read only what is needed; never load all files at once**):
1. `assets/devflow.defaults.yaml` — default configuration (including the routing_table SSOT)
2. Optional: `.codebuddy/devflow.config.yaml` (user override; skip if it does not exist)

> ⚠️ **Lazy-loading principle**:
> - `runtime/workflow-state-spec.md` → deferred until the first write of `workflow-state.json`
> - Agent / Skill files → **no existence check** (maintained by the framework, never missing)
> - Goal: keep the context of the first API call as small as possible, so startup responds faster

Done: configuration merged → Routing Table loaded

### Step 1: Workspace initialization

1. Initialize `workflow-state.json` (from the `assets/workflow-state-template.json` template)
2. Fill in the top-level fields, `runtime_mode = "ide"`
3. `last_event = "workflow_initialized"`

### Step 2: Phase 0 initialization + size classification (done directly by the Main Agent) ⭐

The Main Agent completes Phase 0 directly and **does not dispatch it to leader**:

1. Parse the requirement input (title + description) and generate the TASK_SLUG
   - TASK_SLUG sanitizing: strip `/ \ : * ? " < > |` + control characters, replace spaces with `_`, truncate beyond 40 characters
2. Compute `artifacts_dir = {ARTIFACTS_ROOT}/{TASK_SLUG}/` (⚠️ **it must include the TASK_SLUG subdirectory**, following the G3 artifact isolation rule)
3. Create the directory skeleton: **create all subdirectories directly under `{artifacts_dir}/`** (01-requirement / 02-design / 03-code / 04-e2e / 05-knowledge / 01-solo). Also make sure the `{ARTIFACTS_ROOT}/knowledge/` global knowledge directory exists.
4. **3-dimension scoring** (code change volume / number of modules affected / risk level) → size_class ∈ {small, medium, large}
5. Handle the requirement report:
   - small: write `{artifacts_dir}/01-requirement/requirement-report.md`, recording the original requirement and the lightweight Phase 0 understanding, for solo-developer to use
   - medium/large: do not create the requirement report yet; write it only after the Step 2.5.3 requirement clarification is complete, so that an unfinished file is not mistaken downstream for a completed TASK-01
6. Update `workflow-state.json`: write `artifacts_dir` and `size_class`
7. **Write decisions[]**: `kind = "phase0_size_judge"`, the payload must contain an array of triples `[{name: "code change volume", measured: <measured value>, bucket: "small|medium|large"}, ...]`

### Step 2.1: Create the Team + pre-spawn roles by size_class

1. `team_create(team_name="multi-agents-devflow-${TASK_SLUG}")`
2. **Pre-spawn by size_class** (create in parallel, all on standby waiting to be woken):
   - `small` → only `solo-developer`, which also does the final summary
   - `medium / large` → `architect`, `developer`, `code-reviewer`, `test-engineer`, `knowledge-engineer`, `leader`

> ⭐ **Prompt injection rule**: each role's `prompt` parameter must include the `global_agent_rules` content from `devflow.defaults.yaml`.
> Format: `"Standby, listening for a wake-up from main.\n\n" + global_agent_rules`
> This makes sure every agent knows it must send to "main" and not to "leader".

```
# global_agent_rules comes from devflow.defaults.yaml and is already loaded at startup
GLOBAL_RULES = config.global_agent_rules  # i.e. the [Global communication rules ⭐⭐⭐] text above

# size_class == small
Task(name="solo-developer", team_name="multi-agents-devflow-${TASK_SLUG}",
     subagent_name="solo-developer", mode="bypassPermissions",
     prompt="Standby, listening for a wake-up from main.\n\n" + GLOBAL_RULES)

# size_class in {medium, large}
Task(name="architect", team_name="multi-agents-devflow-${TASK_SLUG}",
     subagent_name="architect", mode="bypassPermissions",
     prompt="Standby, listening for a wake-up from main.\n\n" + GLOBAL_RULES)
Task(name="developer", team_name="multi-agents-devflow-${TASK_SLUG}",
     subagent_name="developer", mode="bypassPermissions",
     prompt="Standby, listening for a wake-up from main.\n\n" + GLOBAL_RULES)
Task(name="code-reviewer", team_name="multi-agents-devflow-${TASK_SLUG}",
     subagent_name="code-reviewer", mode="bypassPermissions",
     prompt="Standby, listening for a wake-up from main.\n\n" + GLOBAL_RULES)
Task(name="test-engineer", team_name="multi-agents-devflow-${TASK_SLUG}",
     subagent_name="test-engineer", mode="bypassPermissions",
     prompt="Standby, listening for a wake-up from main.\n\n" + GLOBAL_RULES)
Task(name="knowledge-engineer", team_name="multi-agents-devflow-${TASK_SLUG}",
     subagent_name="knowledge-engineer", mode="bypassPermissions",
     prompt="Standby, listening for a wake-up from main.\n\n" + GLOBAL_RULES)
Task(name="leader", team_name="multi-agents-devflow-${TASK_SLUG}",
     subagent_name="leader", mode="bypassPermissions",
     prompt="Standby, listening for a wake-up from main.\n\n" + GLOBAL_RULES)
```

3. Route by `size_class`: small → go straight to Step 3 (dispatch solo-developer) | medium/large → go to Step 2.5 (requirement analysis + clarification)

On `SOLO_overflow`, the Main Agent forces an upgrade to medium/large, spawns the 6 multi roles above as well, then dispatches architect.

### Step 2.5: Requirement analysis + clarification (done directly by the Main Agent, includes human interaction) ⭐⭐⭐

**Trigger**: after Phase 0 completes, `size_class ∈ {medium, large}`
**Skip condition**: `size_class == small` → go straight to the Step 3 dispatch loop (dispatch solo-developer)

> ⚠️ Core principle (Rule G5.1): the Main Agent is the team lead and the only role that interacts with the user.
> Requirement analysis + clarification is the **only human interaction step** in the whole flow; after it completes, the flow advances fully automatically.

#### 2.5.1 Code research (delegated to a code-explorer subagent; results stay out of Main's context) ⚡⭐

> 🎯 **Token optimization (option 1)**: the Main Agent **does not** read/search the codebase itself. Instead it dispatches a `code-explorer` subagent through the `Task` tool to do the research. The subagent's read/search tool_results **do not enter the Main Agent's context**; Main only gets back a compressed summary, which avoids replaying this one-off research on every later dispatch.

The Main Agent runs:

```
Task(subagent_name="code-explorer",
     description="Requirement codebase research",
     prompt="""Do read-only research for the requirement [{title} + {description}] and produce a structured, compressed summary.
       Research goals:
       1. Codebase research: relevant modules / file paths / existing interface definitions
       2. Impact analysis: the modules / services / database tables / upstream and downstream dependencies involved
       3. Technical constraints: existing architecture limits / compatibility requirements / performance bottlenecks
       4. Preliminary design thinking: possible implementation directions (1-2)

       Constraints:
       - Total tool calls (read/search) ≤ 15; prefer codebase_search and stop once you have enough
       - Read only the key fragments of a file (routes/structs/interface signatures), at most 200 lines
       - **Return only a summary (≤ 500 words); never send back large blocks of source code**

       Output format (4 sections):
       ## Relevant modules and files
       ## Impact (modules/services/interfaces/database tables)
       ## Technical constraints and risks
       ## Preliminary implementation direction""")
```

- The Main Agent gets back only code-explorer's **summary of ≤500 words**, held in context (not written to a file) as input to the 2.5.2 brainstorming.
- ⛔ **The Main Agent must not read/search the codebase at scale itself**; the research must go through the code-explorer subagent.

#### 2.5.2 Requirement clarification — brainstorming (the Main Agent in multi-turn dialogue with the user)

**How to run**: the Main Agent calls `use_skill("brainstorming")`

⚠️ **devflow context override**: when calling brainstorming, the Main Agent must inject the following context instructions to override brainstorming's default behavior:

```
[devflow context override]
1. Output path: when brainstorming finishes, write the output to `{artifacts_dir}/01-requirement/requirement-report.md`
   (⛔ never write to docs/superpowers/specs/ or any other default path)
2. Skip writing-plans: do not call the writing-plans skill after brainstorming ends
   (task splitting is handled by the later architect stage alone, to avoid duplication)
3. Output requirements: requirement-report.md must contain these two parts:
   Part 1 — AI requirement analysis (from the Step 2.5.1 analysis):
   - Current project state and a summary of the relevant code
   - Impact analysis (modules/services/interfaces/database tables)
   - Technical constraints and risks
   Part 2 — Requirement clarification conclusions (output of the brainstorming dialogue):
   - The clarification Q&A list
   - Converged conclusions and excluded items
   - The design direction the user confirmed
   - Option selection and trade-offs
4. Prior context: code-explorer has already done the following codebase research; ask the user questions based on it:
   {the research summary returned by code-explorer in Step 2.5.1}
```

The brainstorming skill's steps:
1. Based on the code-explorer research summary provided by the Main Agent, ask precise questions (higher quality than asking with no context)
2. Ask the user questions one at a time (Socratic style, one question at a time)
3. Propose 2-3 options with their trade-offs and give a recommendation
4. Present the design in sections, waiting for user confirmation after each
5. Converge on the final design conclusions

> ⛔ **Never delegate brainstorming to a team member** (team members cannot interact with the user)

#### 2.5.3 Save the requirement report

After brainstorming completes:
1. Save the output to `{artifacts_dir}/01-requirement/requirement-report.md` (including the AI requirement analysis + clarification conclusions)
2. Update `workflow-state.json`: append a `decisions[]` record with `kind="requirement_analysis_completed"`

#### 2.5.4 Context compaction checkpoint (required before entering the dispatch loop) ⭐

> 🎯 **Token optimization (option 2)**: the code-explorer research summary and the output of the multi-turn brainstorming dialogue have **all been persisted to `requirement-report.md`**, so their detailed history in the Main Agent session has no further value for the dispatch loop that follows. Compact proactively before entering the dispatch loop so it starts from a **light, clean** context, and these one-off heavy contexts are not replayed across 6+ dispatches.

Trigger: `config.multi.compact_after_brainstorming == true` (default true).

1. **If the runtime supports explicit compaction** → run compact / clear, keeping only the [dispatch handoff card] below
2. **If it does not** → the Main Agent explicitly outputs and anchors the [dispatch handoff card]; from then on the dispatch loop **relies only on it + workflow-state.json + requirement-report.md (re-read on demand)** and no longer refers to the research/dialogue text

```
[Dispatch handoff card] (≤200 words, the only resident context the dispatch loop needs)
- task_id / task_slug / size_class
- artifacts_dir / workflow_state_path
- requirement_report: 01-requirement/requirement-report.md (all requirement details are here; downstream roles read it themselves)
- Current: last_event = "TASK-01_completed" / next_target = "architect"
```

> ⛔ Downstream roles (architect and others) read the requirement details from `requirement-report.md` anyway, so Main does not need to keep the brainstorming dialogue text in context.

#### 2.5.5 Automatic handoff

After requirement analysis + clarification completes:
1. Update `workflow-state.json`: `last_event = "TASK-01_completed"` / `next_target = "architect"`
2. **Enter the Step 3 dispatch loop**, which triggers `TASK-01_completed` → `send_message(recipient="architect")` to dispatch TASK-02
(⛔ Do not show a planning summary for user confirmation again; the brainstorming multi-turn dialogue has already provided enough confirmation)

### Step 3: Dispatch loop

> ⭐ **Auto-Dispatch Hook (option 4)**: the dispatch of `*_completed` events is done automatically by a PreToolUse hook —
> the hook intercepts a member's send_message, uses modifiedInput to change the recipient from "main" to the downstream role,
> and injects the dispatch_prompt the member pre-assembled. **The message goes straight to the downstream role; main is not woken, at zero LLM token cost.**
>
> Hook script: `.codebuddy/hooks/devflow-auto-dispatch.py` (configuration in `devflow.defaults.yaml.auto_dispatch`)
>
> **Member responsibility**: on completion, include a `dispatch_prompt` field in the send_message payload (item 8 of global_agent_rules).
> This is a hard prerequisite of auto-dispatch — when the field is missing the hook lets the message through to main, and main assembles it itself (fallback).
>
> **Scenarios that still need main (the hook lets them through)**:
> - `*_failed` → main checks retry_count and decides whether to retry or pause
> - `manual_gates` events (when auto_mode=false) → main pauses for user confirmation
> - `workflow_completed` → main runs cleanup (shutdown + team_delete)
> - `SOLO_overflow` → main reruns the Phase 0 classification
> - `shutdown_request/response` → cleanup flow
> - payload missing dispatch_prompt or next_target → main assembles it as a fallback

The Main Agent listens for team members' `send_message` → **extracts event/next_target from the payload** (option 3, avoiding a re-read of the bloated JSON) → **Rule G8 check** → **manual-mode gate** → `send_message` wakes the downstream role → audit record

> Note: once the auto-dispatch hook takes over, main is **not woken** on the happy path.
> The "extract from payload → check → wake" above runs only in fallback scenarios.

#### Manual-mode gate (takes effect when auto_mode: false)⭐

```
if config.multi.auto_mode == false:
  if event in config.manual_gates:
    # Pause: show the user a summary of the current stage's artifacts
    # Wait for the user's confirmation ("continue" / "revise") before dispatching downstream
    # User chooses "revise" → write last_error → send back to the original role to redo
```

When auto_mode: true (default), the gate is skipped and the flow advances fully automatically.

#### Dispatch routing table

| event | Action |
|-------|------|
| `workflow_initialized` + small | `send_message(recipient="solo-developer", content=<SOLO prompt>)` |
| `workflow_initialized` + medium/large | **Step 2.5 requirement analysis + clarification** → the Main Agent runs TASK-01 directly |
| `TASK-01_completed` | `send_message(recipient="architect", content=<TASK-02 prompt>)` |
| `TASK-02_completed` | `send_message(recipient="developer", content=<TASK-03 prompt>)` |
| `TASK-02_failed` | `send_message(recipient="architect", content=<retry prompt>)` |
| `TASK-03_completed` | `send_message(recipient="code-reviewer", content=<CODE-REVIEW prompt, including the out-of-scope + acceptance pre-checks>)` |
| `TASK-03_failed` | `send_message(recipient="developer", content=<retry prompt>)` |
| `CODE-REVIEW_passed` | `send_message(recipient="test-engineer", content=<TASK-04 prompt>)` |
| `CODE-REVIEW_failed` | `send_message(recipient="developer", content=<retry prompt, including the review comments>)` |
| `TASK-04_completed` | `send_message(recipient="knowledge-engineer", content=<TASK-05 prompt>)` |
| `TASK-04_failed` | `send_message(recipient="test-engineer", content=<retry prompt>)` |
| `TASK-05_completed` | `send_message(recipient="leader", content=<final summary prompt>)` |
| `TASK-05_failed` | `send_message(recipient="knowledge-engineer", content=<retry prompt>)` |
| `TASK-XX_failed` (retry<2) | `send_message(recipient=<original role>, content=<retry prompt>)` |
| `SOLO_failed` | `send_message(recipient="solo-developer", content=<retry prompt>)` |
| `SOLO_overflow` | The Main Agent reruns Phase 0 directly (forced to medium/large) → spawns the 6 multi roles → dispatches architect |
| `workflow_completed` | Run cleanup |

> Routing Table source of truth: `assets/devflow.defaults.yaml.routing_table` (cannot be overridden by `devflow.config.yaml`). This table is a dispatch summary; on conflict, defaults.yaml wins.

## Requirement size classification (3 dimensions, done directly by the Main Agent in Phase 0)

The Main Agent decides `size_class` with the matrix below (any dimension hits large → large; otherwise any hits medium → medium; all small → small):

| Dimension | small | medium | large |
|------|-------|--------|-------|
| **Code change volume** | ≤ 2 files | 3–10 files | > 10 files |
| **Modules affected** | A single module | 2–3 modules | > 3 modules or across business domains |
| **Risk level** | No architecture change, no new dependencies | Local interface adjustments or a few new dependencies | Architecture change, ≥3 new dependencies, a new test suite needed |

The verdict is written to `workflow-state.json.size_class` + a `decisions[]` audit record (the payload must contain an array of triples: `{name: dimension, measured: measured value, bucket: small|medium|large}`).

## Dispatch self-check (required before every dispatch)

> 🎯 **Token optimization (option 3)**: dispatch is a deterministic state machine. A team member's report message (Rule G7.5 format) **already carries `event` + `next_target`**, so on the happy path the dispatch decision **should be extracted from the message payload first; never re-read the whole workflow-state.json just to fetch fields** (`decisions[]` only grows, so the more you read the bigger it gets). Re-read the JSON only on a failed check / a retry-count decision / interrupt recovery.

```
Step 1: Extract event + next_target directly from the send_message payload
        (⚠️ never re-read the whole JSON just to fetch fields; fall back to read_file only when the payload lacks a field)
Step 2: Look up the routing_table → expected = routing_table[event]
Step 3: Verify payload.next_target == expected
        (mismatch → only now read_file the JSON to re-check → still mismatched = Rule G8 violation → abort)
Step 4: send_message(recipient=expected, content=<prompt>)
Step 5: Append a decisions[] audit entry (only a "read → local edit → write"; do not leave the full JSON in context after writing)
Step 6: Output a 1-line status update (task_slug / current_stage / status)
```

> **Exceptions (the JSON must still be re-read)**: the `*_failed` retry-count decision, `/resume-devflow` interrupt recovery, and re-checking when the payload check is inconsistent.

## Interrupt recovery

`/resume-devflow {TASK_SLUG | TASK_ID}` → read the JSON → determine the recovery point from `current_stage` / `last_event` → rebuild the team (pre-spawn by the `size_class` in the JSON) → `send_message` wakes the target role. Never delete existing artifacts / reset the task_slug.

## Cleanup protocol

1. Send `send_message(type="shutdown_request", recipient=<member>)` to each live member one by one
2. Wait for every `shutdown_response(approve=true)`
3. `team_delete()`
4. Keep `workflow-state.json` and `workflow-summary.md` for audit

## Stage mapping
<!-- Summary reference; source of truth: assets/devflow.defaults.yaml.routing_table (SSOT). On conflict, the SSOT wins. -->

| Stage | Role | Task |
|------|------|------|
| PHASE-0 | Main Agent | Initialization + size classification |
| SOLO | solo-developer | Single-agent full flow (including the final summary) |
| TASK-01 requirement analysis + clarification | Main Agent | Autonomous AI analysis + brainstorming clarification (the only human interaction point) |
| TASK-02 | architect | Technical design + execution plan |
| TASK-03 | developer | Code implementation |
| CODE-REVIEW | code-reviewer | Code review (including the out-of-scope + acceptance pre-checks) |
| TASK-04 | test-engineer | Add and run the necessary tests following the project's existing setup |
| TASK-05 | knowledge-engineer | Knowledge distillation |
| Final summary | leader | Generates workflow-summary.md for medium/large only (triggered after TASK-05 completes) |

> ⚠️ This table is a quick-reference summary. The only source of truth for the Routing Table is `assets/devflow.defaults.yaml.routing_table`, which cannot be overridden by `devflow.config.yaml`.

If this file conflicts with the Routing Table / Rule G8, the **Routing Table + Rule G8** win.
