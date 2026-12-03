# Agent Compatibility and Verification

> **Deprecated: planned sunset (Local only).** LoopForge Local (`loopforge-cli`) is planned to be sunset and is no longer maintained; the self-hosted **LoopForge platform** is unaffected. See the [LoopForge Local usage guide](usage.md).

This document is about LoopForge Local; source paths and development commands all start from `local/`.

## Supported surface

| Host | Classic | Portable |
| --- | --- | --- |
| CodeBuddy | Full `.codebuddy/` bundle | `.codebuddy/skills/devflow` + Team adapter |
| Codex | `.codex/` + `.agents/skills` | `.agents/skills/devflow` |
| Cursor | Full `.cursor/` bundle | `.cursor/skills` + two executors |
| Claude Code | Full `.claude/` bundle | `.claude/skills` + two executors |
| Pi | None (Portable only) | `.pi/skills` + `subagent` adapter (needs `npm:pi-subagents`) |
| DeepSeek Harness | None (Portable only) | `.dsh/skills` + `subagent` adapter (provided by the DSH base by default) |
| Hermes Agent | None (Portable only) | `.hermes/skills` + `delegate_task` adapter; first use needs `hermes skills trust .`; the optional `hermes-plugin/` provides the `/loopforge` control command |

The Cursor/Claude directories of Classic are generated output; the source of truth for Portable lives only in `skills/`.
The two share only the explicit behavior contracts and tests, not host runtime files.

## Verification layers

1. **Structure gate**: validates JSON/YAML, Skill frontmatter, manifest references, and links.
2. **Drift gate**: `build-classic-hosts.py --check` compares the generated Classic bundles byte for byte.
3. **Install gate**: the unified CLI covers 7 hosts × 2 editions (Pi, DSH, and Hermes are Portable only), and verifies repeated installs, updates, uninstalls,
   rejection of mixed editions, and protection of user files.
4. **Flow regression**: standard-library unit tests and CLI E2E verify the state machine, gates, artifacts, and the recovery protocol.
5. **Real host canary**: before a release or after a major host upgrade, run one small and one medium flow with each real
   Cursor/Claude/Codex/CodeBuddy CLI against an isolated fixture repository, and save the host
   version, the invocation trace, the final state, and the diff. This layer needs each host's credentials and runtime environment, and should not be disguised as an
   ordinary unit test that needs no credentials.

Hermes and DSH are not tied to private version numbers: the current stable release and later ones must provide the public capabilities listed in the manifest.
When a capability is missing, Hermes must not fake an isolated executor, and both DSH and Hermes must record the reason and degrade to
`single-context` per the adapter contract; this capability policy is the version boundary.

The first four layers run in ordinary PR CI. For the fifth layer, a protected manual or scheduled pipeline is recommended; any host
change should first update the verification info in the manifest and then run the canary. When a host canary fails, do not just update the
snapshot; first decide whether it is a field protocol change, a missing tool, a permission change, or a model behavior regression.

## Update steps

1. First decide whether the change belongs to Classic, Portable, or the shared behavior contract.
2. For a Classic change, run `python3 scripts/build-classic-hosts.py --write`; for Portable, edit only `skills/`.
3. Run `bash scripts/validate.sh`, `bash scripts/smoke-install.sh`, and the secret scan.
4. If the change touches host fields, scheduling, or lifecycle, check the official documentation and run the real host canary.
5. In the PR, list `passed`, `failed`, `blocked`, or `not-run` for each host; do not let one
   host's pass stand for all hosts.
