---
description: Run requirement analysis on its own (without starting the full devflow flow)
argument-hint: [requirement title] | requirement description
allowed-tools: ["use_skill", "read_file", "write_to_file", "search_content", "list_dir", "execute_command", "ask_followup_question", "codebase_search"]
---

# /analyze-requirement

## Usage
```
/analyze-requirement {requirement description}
```

Runs the requirement analysis stage (TASK-01) on its own, without starting the full devflow workflow. Use it when you want to:
- Only do requirement analysis and clarification, without moving on to design yet
- Generate requirement-report.md in advance for later use

## Main Agent actions

### Step 1: Environment setup

1. **Parse arguments**: extract title + requirement (required)
2. **Read configuration**: `assets/devflow.defaults.yaml`
3. **Confirm workflow-state.json exists**:
   - Exists → read task_slug / artifacts_dir
   - Does not exist → tell the user to run `/start-devflow` first to initialize (or run the Phase 0 initialization automatically)

### Step 2: Autonomous AI requirement analysis

The Main Agent does this on its own (no user interaction):
1. Read the project structure, the relevant module code, and the existing interface definitions
2. Identify the modules, services, database tables, and upstream/downstream dependencies the requirement touches
3. Work out technical constraints, compatibility requirements, and architectural limits
4. Hold the analysis result in context

### Step 3: Requirement clarification — brainstorming

The Main Agent calls `use_skill("brainstorming")` and injects the devflow context override:
- Write the output to `{artifacts_dir}/01-requirement/requirement-report.md`
- Skip the writing-plans call
- The output includes: the AI requirement analysis + the clarification Q&A + the converged conclusions

### Step 4: Save the artifact

1. Save `requirement-report.md` (with YAML front matter)
2. Update `workflow-state.json`:
   - `stages.TASK-01.status = "completed"`
   - `last_event = "TASK-01_completed"`
   - Append a `decisions[]` record with `kind="requirement_analysis_completed"`

### Completion message

Output: Requirement analysis is complete. Run `/design-solution` to move on to the design stage.
