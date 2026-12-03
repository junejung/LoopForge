# DevFlow — multi-agent development workflow

## Start command

```
/start-devflow {requirement description}
```

Resume after an interruption: `/resume-devflow {TASK_SLUG}`

---

## Command list

### 1. Workflow control

| Command | Purpose |
|------|------|
| `/start-devflow {requirement description}` | Start a complete workflow (automatically classified as small/medium/large) |
| `/resume-devflow {TASK_SLUG}` | Resume from the breakpoint after an interruption; existing artifacts are not redone |
| `/status-devflow {TASK_SLUG\|TASK_ID}` | Show current progress (read-only) |
| `/abort-devflow {TASK_SLUG\|TASK_ID}` | Gracefully abort the workflow and keep existing artifacts |

### 2. Single-stage commands (advanced)

> Use these to rerun one stage's artifacts or to use just one capability. Prerequisite: the upstream stage artifacts already exist.

| Command | Stage | Executing role |
|------|---------|---------|
| `/analyze-requirement {requirement description}` | TASK-01 Requirement analysis | Main Agent (including brainstorming) |
| `/design-solution [TASK_SLUG]` | TASK-02 Technical design | architect |
| `/develop-code [TASK_SLUG]` | TASK-03 Coding | developer |
| `/review-code [TASK_SLUG]` | CODE-REVIEW Review | code-reviewer |
| `/run-tests [TASK_SLUG]` | TASK-04 Testing | test-engineer |
| `/distill-knowledge [TASK_SLUG]` | TASK-05 Knowledge distillation | knowledge-engineer |

### 3. Companion Git commands

| Command | Purpose |
|------|------|
| `/git-prepare {branch name} [base branch]` | Pull the latest code and switch to a new branch (use before starting devflow) |
| `/git-commit ["commit message"]` | Stage + commit with Conventional Commits + push |

> ⚠️ Command format: a slash command and its arguments **must be separated by exactly one space**, or the command is not recognized.

---

## Medium and large requirements (change ≥ 3 files) → multi-agent mode

**Human interaction**: only the requirement clarification stage (brainstorming) talks to the user; the rest of the flow runs automatically.

**Flow**: requirement clarification → technical design → coding → code review → testing → knowledge distillation → final summary

**Artifact path**: `artifacts/{task_slug}/`

| Artifact | Path |
|------|------|
| Requirement analysis report | `01-requirement/requirement-report.md` |
| Technical design + execution plan | `02-design/tech-design.md` + `execution-plan.md` |
| Code change report + review report | `03-code/change-report.md` + `review-report.md` |
| Test report and added cases | `04-e2e/` |
| Knowledge distillation | `{artifacts_root}/knowledge/{task_slug}.md` |
| Final summary | `workflow-summary.md` |

---

## Small requirements (change ≤ 2 files) → single-agent mode

**Human interaction**: none; the whole flow runs automatically (requirement understanding → coding → self-check → knowledge distillation).

**Artifact path**: `artifacts/{task_slug}/`

| Artifact | Path |
|------|------|
| Solo full-flow artifacts | `01-solo/` |
| Knowledge distillation | `{artifacts_root}/knowledge/{task_slug}.md` |
| Final summary | `workflow-summary.md` |

---

## Notes

1. **Command format**: `/start-devflow` and the requirement description **must be separated by exactly one space**, or the command is not recognized.

2. **Noisy startup log**: when multi-agent mode starts, CodeBuddy prints a lot of initialization output (role spawns, team creation, and so on). Scroll to the bottom and ignore it.

3. **Slow code research**: the requirement analysis stage researches the codebase on its own. CodeBuddy IDE ships a built-in Code Explorer Agent to assist, but it is slow. If it feels too slow, turn it off manually: IDE top-right Settings → Agent → User Agent, then disable Code Explorer.
