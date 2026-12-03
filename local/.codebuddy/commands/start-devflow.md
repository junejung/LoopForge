---
description: Start the devflow multi-agent development workflow
argument-hint: [requirement title] | requirement description
allowed-tools: ["use_skill", "task", "team_create", "send_message", "read_file", "write_to_file", "search_content", "list_dir", "execute_command", "ask_followup_question", "codebase_search"]
---

# /start-devflow

## Usage
```
/start-devflow {requirement description}
/start-devflow Requirement title: {title}\nRequirement description: {description}
```

`TASK_ID` or `TASK_SLUG` may be passed in; when no TASK_ID is passed, the Main Agent generates one automatically in Phase 0.

## Main Agent actions (strict order)

### Step 0: Clean up a same-named Team for this task (safe cleanup) ⚠️

Before starting a new workflow, **clean up only a leftover team with the same name as this task**, so that other parallel tasks that are running are not deleted by mistake:

1. Resolve this task's `TASK_SLUG` (from the arguments or generated in Phase 0)
2. Compute this team's name: `multi-agents-devflow-${TASK_SLUG}`
3. Scan the `.codebuddy/teams/` directory for a team directory with the **same name**
4. If a leftover team with the same name exists:
   - Try to clean up that specific team with `team_delete()`
   - If `team_delete()` fails, delete the `.codebuddy/teams/multi-agents-devflow-${TASK_SLUG}/` directory directly
5. Only after confirming the same-named team is gone may you continue

> ⛔ **Never clean up other teams**: several IDE instances or CodeBuddy Code processes may be running different tasks at the same time, and each task has its own team.
> Only a team that exactly matches this `TASK_SLUG` may be cleaned up; do not touch any other team.

**Exception handling**:
- If the `.codebuddy/teams/` directory does not exist → skip this step
- If a directory without the `multi-agents-devflow-` prefix exists → ignore it (not a devflow team)
- If another `multi-agents-devflow-{OTHER_SLUG}` directory exists → do not clean it up (it belongs to another task)

### Step 1: Parse arguments + read configuration

1. **Parse arguments**: extract title (may be empty) + requirement (required; stop if empty) + TASK_ID (optional)
2. **Read configuration** (only `assets/devflow.defaults.yaml`; optionally `devflow.config.yaml`)

> ⛔ **Do not check that the agent/skill files exist before starting**: these files are maintained by the framework and do not vanish.
> Unnecessary read_file calls noticeably increase the first-response latency.

### Step 2: Phase 0 initialization + size classification (done directly by the Main Agent)

The Main Agent completes Phase 0 directly and **does not dispatch it to leader**:
1. Parse the requirement input and generate the TASK_SLUG
2. Create the `artifacts_dir` directory skeleton
3. Score on 3 dimensions → decide `size_class`
4. Initialize `workflow-state.json`

### Step 2 (continued): Create the Team + pre-spawn roles by size_class

1. `team_create(team_name="multi-agents-devflow-${TASK_SLUG}")` creates the team
2. Branch on the `size_class` decided in Phase 0 and pre-spawn the roles that mode needs in a single assistant message:
   - `small` → spawn 1 role: `solo-developer` (it does the final summary itself; do not spawn leader)
   - `medium / large` → spawn 6 roles: `architect` / `developer` / `code-reviewer` / `test-engineer` / `knowledge-engineer` / `leader` (do not spawn `solo-developer`)
   - Each role's prompt must inject the `global_agent_rules` from `devflow.defaults.yaml`
   - Format: `"Standby, listening for a wake-up from main.\n\n" + global_agent_rules`
   - `mode="bypassPermissions"`

> ⭐ `global_agent_rules` makes sure every agent knows exactly: on completion it must `send_message(recipient="main")`, and must never send to "leader" or any other member.
> After the Main Agent finishes Phase 0 it continues directly, without waiting for leader.
> On `SOLO_overflow`, spawn the 6 multi roles as well, then dispatch architect.

### Step 3: Requirement analysis + clarification (done directly by the Main Agent) ⭐⭐⭐

**Trigger**: `size_class ∈ {medium, large}` (small skips this step and goes straight to the Step 4 dispatch loop to dispatch solo-developer)

**Procedure**:

#### 3.1 Autonomous AI requirement analysis
The Main Agent does this on its own (no user interaction):
1. Read the project structure, the relevant module code, and the existing interface definitions
2. Identify the modules, services, database tables, and upstream/downstream dependencies the requirement touches
3. Work out technical constraints, compatibility requirements, and architectural limits
4. Hold the analysis result in context as input to brainstorming

#### 3.2 Requirement clarification — brainstorming
The Main Agent calls `use_skill("brainstorming")` and injects the devflow context override:
- Write the output to `{artifacts_dir}/01-requirement/requirement-report.md` (⛔ never write to the default path)
- Skip the writing-plans call (task splitting is handled by architect alone)
- The output includes: the AI requirement analysis + the clarification Q&A + the converged conclusions + the excluded items

#### 3.3 Automatic handoff
When done, go straight into the Step 4 dispatch loop and dispatch architect to execute TASK-02.
(⛔ Do not show a planning summary for user confirmation again; the brainstorming multi-turn dialogue has already provided enough confirmation)

### Step 4: Enter the dispatch loop

Wake the team member with `send_message(recipient=<role>)` and drive by the Routing Table (SSOT: `devflow.defaults.yaml`):

| event | Action |
|-------|------|
| `size_class == small` | `send_message(recipient="solo-developer", ...)` wakes Solo |
| `size_class ∈ {medium, large}` | Step 3 runs requirement analysis + clarification (TASK-01) |
| `TASK-01_completed` | `send_message(recipient="architect", ...)` dispatches the solution design (TASK-02) directly |
| `TASK-02_completed` | `send_message(recipient="developer", ...)` dispatches coding (TASK-03) directly |
| `TASK-02_failed` | `send_message(recipient="architect", ...)` retry |
| `TASK-03_completed` | `send_message(recipient="code-reviewer", ...)` dispatches the code review directly (out-of-scope + acceptance pre-checks) |
| `TASK-03_failed` | `send_message(recipient="developer", ...)` retry |
| `CODE-REVIEW_passed` | `send_message(recipient="test-engineer", ...)` dispatches testing (TASK-04) directly |
| `CODE-REVIEW_failed` | `send_message(recipient="developer", ...)` sends back for fixes (with the review comments) |
| `TASK-04_completed` | `send_message(recipient="knowledge-engineer", ...)` dispatches knowledge distillation (TASK-05) directly |
| `TASK-04_failed` | `send_message(recipient="test-engineer", ...)` retry |
| `TASK-05_completed` | `send_message(recipient="leader", ...)` final summary |
| `TASK-05_failed` | `send_message(recipient="knowledge-engineer", ...)` retry |
| `SOLO_failed` | `send_message(recipient="solo-developer", ...)` retry |
| `SOLO_overflow` | The Main Agent reruns Phase 0 directly (forced to medium/large) → spawns the 6 multi roles → dispatches architect |
| `workflow_completed` | Run cleanup (shutdown_request → team_delete) |

> ⚠️ There is no leader gate review: when each stage completes, the flow goes directly to the next stage's executing role. The leader only produces the final summary at the end of the flow.

The whole flow advances automatically; there are no manual checkpoints after brainstorming.

After an interruption, resume with `/resume-devflow {TASK_SLUG}`.
