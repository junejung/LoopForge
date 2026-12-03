# DevFlow Classic for Claude Code

This directory is the Claude Code host bundle generated from the `.codebuddy` reference workflow
and the shared Classic contract. It belongs to the Classic edition and does not depend on the
`skills/devflow` Portable edition. Do not edit it directly; after changing the reference workflow
or the adaptation rules, run `python3 scripts/build-classic-hosts.py --write`.

## Common commands

- Start: `/start-devflow <requirement>`
- Resume: `/resume-devflow <task_slug>`
- Status: `/status-devflow <task_slug>`
- Abort: `/abort-devflow <task_slug>`

See `commands/` for the single-stage commands and `runtime/` for the state and artifact protocol.
