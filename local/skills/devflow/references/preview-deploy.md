# Preview and deployment

Run only when the user explicitly asks.

1. Discover the project's existing preflight, build, and release scripts and CI configuration; when there is no reliable entry point, stop and state what information is missing.
2. Check the current branch, working tree, and remote. Never clean up changes, switch branches, or bypass protection rules automatically.
3. Before committing, pushing, creating an MR, triggering a pipeline, or deploying, show the external write operations that will happen and obtain explicit authorization.
4. Get the environment, pipeline identifier, and URL rules from the current project's CI configuration or user input; the generic flow stores no business IDs, intranet addresses, or credentials.
5. Return only the real build ID, logs, and preview URL from the tool or CI; do not infer success from a branch name.

When you need a generic Git preflight, run this skill's bundled [scripts/preflight_preview.sh](../scripts/preflight_preview.sh) with the current directory as its argument; when Bash is unavailable, check manually against the Git checklist in [manual-runtime.md](manual-runtime.md). Do not run it if the project is not a Git repository.
