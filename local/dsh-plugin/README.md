# LoopForge DSH plugin

This plugin is a host bundle for DSH 0.2.1 and later bundle-compatible versions. It connects
LoopForge Local to a DeepSeek Harness (DSH) profile. It reuses the Portable workflow in the project's
`.dsh/skills/devflow` and does not copy workflow rules or artifact templates.

## Local installation

First install the DSH Portable skill in the target project:

```bash
loopforge skills install dsh
```

Then add the bundle from the LoopForge source directory to the target DSH profile (you can replace `web` with your own
profile name):

```bash
dsh plugin --profile web add -w /path/to/LoopForge/local/dsh-plugin
```

The installer writes `@tencent/loopforge-dsh` into the profile's `dsh.profile.bundles` and inserts the plugin line through
`cordis.patch.yml`; the legacy `dsh-plugin.json` manifest is not read by the current DSH loader. After installing, use the following read-only checks to confirm the bundle is composed:

```bash
dsh --profile web --dump-config
dsh --profile web --dump-config-schema
```

The output should include `@tencent/loopforge-dsh` and `loopforge-dsh`, and the schema's
`diagnostics` should be empty.

After restarting DSH, you can use:

- `/devflow <request>`: run the full workflow directly through the skill.
- `/loopforge start <request>`: initialize a medium task and show the state file location.
- `/loopforge status`: show the latest task, its current stage, and any gate awaiting approval.
- `/loopforge result`: show the task state and artifact directory.
- `/loopforge approve [stage]`: approve the current manual gate; REQUIREMENT always requires user confirmation.
- `loopforge_status`: lets the DSH agent read the structured state.

Stage agents use DSH's `subagent` tool. Without that tool, the workflow must record the
`single-context` downgrade reason as the protocol requires, and must not fake an isolated executor.

## Uninstall

```bash
dsh plugin --profile web remove loopforge-dsh
loopforge skills uninstall dsh
```
