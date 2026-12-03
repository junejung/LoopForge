---
description: "Git commit: stage, commit, and push code changes"
argument-hint: [commit message]
allowed-tools: ["execute_command", "ask_followup_question", "read_file"]
---

# /git-commit

## Usage
```
/git-commit "feat: add comment API endpoints"
/git-commit
```

Stages all changes, generates a commit message, and pushes to the remote. Independent of the main devflow flow; can be used after the flow completes.

## Arguments

| Argument | Required | Default | Description |
|------|------|--------|------|
| commit message | No | Auto-generated | The commit message (follows the Conventional Commits format) |

## Main Agent actions

### Step 1: Check the current state

```bash
git status
git diff --stat
```

- No changes → say "There are no changes to commit" and finish
- Changes exist → continue

### Step 2: Generate a commit message (when none was passed)

If the user did not provide a commit message:
1. Read `git diff --stat` to analyze the scope of the changes
2. If `workflow-state.json` exists, read the task_slug and the requirement description
3. Generate a Conventional Commits style message automatically
4. Show it to the user for confirmation

### Step 3: Stage and commit

```bash
git add -A
git commit -m "{commit message}"
```

### Step 4: Push to the remote

```bash
git push origin HEAD
```

- If it is a new branch (it does not exist on the remote), use `git push -u origin HEAD`
- Push fails → ask the user to resolve the conflicts

### Completion message

Output: Committed and pushed to the remote branch `{current branch}`. Change summary: {N} files changed.

## Notes

- Use `requires_approval: false` for `git add` and `git commit`
- Use `requires_approval: true` for `git push` (pushing to the remote needs confirmation)
- Commit messages follow the Conventional Commits format: `type(scope): description`
  - type: feat / fix / docs / style / refactor / test / chore
