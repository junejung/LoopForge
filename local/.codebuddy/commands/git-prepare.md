---
description: "Git prepare: pull the latest code and create a new branch"
argument-hint: [branch name] [base branch (auto-detected by default)]
allowed-tools: ["execute_command", "ask_followup_question"]
---

# /git-prepare

## Usage
```
/git-prepare feat/my-feature
/git-prepare feat/my-feature develop
```

Pulls the latest code and creates a new development branch. Independent of the main devflow flow; can be used before `/start-devflow`.

## Arguments

| Argument | Required | Default | Description |
|------|------|--------|------|
| branch name | Yes | — | Name of the new branch (such as `feat/xxx`, `fix/xxx`) |
| base branch | No | Auto-detected | Which branch to pull from and branch off (such as `develop`, `main`, `master`) |

## Main Agent actions

### Step 1: Parse arguments

1. Extract the branch name (required; if missing, ask the user to enter one)
2. Extract the base branch; if not passed, mark it as "pending auto-detection"

### Step 2: Check the working tree state

```bash
git status --porcelain
```

- Uncommitted changes → ask the user to choose: stash / commit / abort
- No changes → continue

### Step 3: Fetch the remote and determine the base branch

```bash
git fetch origin
git symbolic-ref --quiet --short refs/remotes/origin/HEAD
```

- The user passed a base branch → use the user's value
- Otherwise prefer the branch that `origin/HEAD` points to, with the `origin/` prefix stripped
- If the remote has no HEAD configured → check local `main`, then `master`, in that order
- Still cannot determine it → stop and ask the user; do not guess another branch

### Step 4: Update the base branch

```bash
git checkout {base branch}
git pull origin {base branch}
```

### Step 5: Create the new branch

```bash
git checkout -b {branch name}
```

### Completion message

Output: Created and switched to the new branch `{branch name}` from `{base branch}`. You can start developing or run `/start-devflow`.

## Notes

- Use `requires_approval: false` for all git commands (safe operations inside the working tree)
- The new branch is not pushed to the remote automatically (it is created locally only)
