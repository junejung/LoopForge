# LoopForge Local: Classic / Portable

> **Deprecated: planned sunset (Local only).** LoopForge Local (`loopforge-cli`) is planned to be sunset and is no longer maintained; the self-hosted **LoopForge platform** is unaffected. See the [LoopForge Local usage guide](usage.md).

LoopForge Local ships two built-in workflows, with the source in `local/`. To keep one host from loading both workflows at once, and to keep their state and
artifacts from conflicting, the installer allows only one edition per host in each project; to switch, use
`install --force`. This distinction is a release contract and does not mean an extra copy of the runtime files.

| Edition | Source of truth in the repo | Entry point | Maintenance |
| --- | --- | --- | --- |
| Portable | `skills/` | CodeBuddy/Cursor/Claude/DeepSeek Harness/Hermes use `/devflow`, Codex uses `$devflow`, Pi uses `/skill:devflow` | Edit the canonical Skill and the adapter manifest |
| Classic (default) | `.codebuddy/`, `.codex/`, `.cursor/`, `.claude/` | CodeBuddy/Cursor/Claude use `/start-devflow`, Codex uses `$devflow-codex` | `.codebuddy` is the reference behavior; Cursor/Claude are produced by the generator |

All paths in the table are relative to `local/`. The installer puts the corresponding assets into the host-native directories of the target project,
for example `.codebuddy/` or `.agents/skills/`. Run the install command in the target project where you want to use the workflow;
cloning the LoopForge platform repository does not enable the local workflows by itself.

## Check before installing

```bash
loopforge editions
loopforge plan claude
loopforge plan claude --edition portable
loopforge skills install claude
```

`plan` only reads the install assets and does not modify the target project. After an actual install, the edition and the
digest of every managed file are recorded in the project's `.devflow/install-state.json`.

Portable's Pi adapter is declarative: `skills install pi` installs only `.pi/skills/`, and isolated
(medium/large) mode also needs the public extension `pi install npm:pi-subagents` to provide the `subagent` tool.

DeepSeek Harness is installed into `.dsh/skills/` with `skills install dsh`. The DSH base profile provides the
`subagent` tool by default; if the current profile does not have it, the plugin records the specific reason and degrades the medium/large flow to
`single-context`, and does not fake an isolated executor.

Hermes Agent is installed into the project's `.hermes/skills/` with `skills install hermes`. When Hermes first discovers project skills, it
requires you to trust the repository explicitly: run `hermes skills trust .` in the project root. The medium/large stages use Hermes'
`delegate_task` to create independent sub-Agents; when the current session lacks this tool, it must record the reason and degrade to `single-context`.
To view status, artifacts, and approvals separately, you can optionally install `local/hermes-plugin/`; the plugin only calls the project's own
`workflow_state.py` and does not overwrite the Hermes profile configuration.
