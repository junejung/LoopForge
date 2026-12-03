# Hermes Agent adapter

Hermes Agent loads LoopForge through the project-level Agent Skills directory: the installer writes to
`.hermes/skills/` and does not modify the Hermes user directory or `config.yaml`. The first time Hermes
runs in that project, run `hermes skills trust` as the host's trust prompt requires; only then does `/devflow` appear
in the session.

## Versions and capability boundary

The adapter supports the current stable version and later Hermes Agent versions that still provide project-level `.hermes/skills/`, `hermes skills trust`, and
`delegate_task`, and is not tied to a private version number. Hermes's plugin and skill APIs
are still evolving; LoopForge depends only on these three public capabilities and does not read Hermes private state files. If the current session has no
`delegate_task`, the medium/large workflow must record the specific reason and downgrade to
`single-context`, and must not pass off the current context as isolated.

## Capability mapping

1. `spawn(role, prompt) -> executor_id`: call
   `delegate_task(goal=<full stage prompt>, context=<project path and handoff information>)`, and register the `delegation_id`
   (or the equivalent handle the host provides) from the return value as the `executor_id`.
2. `wait(executor_id)`: wait for Hermes's delegation completion notification; do not poll or guess handles.
3. `close(executor_id)`: Hermes reclaims the sub-agent once the delegation completes, so no extra close is required.
4. `spawn_helper(role, bounded_prompt) -> executor_id`: likewise call
   `delegate_task` and limit the read-only scope in the prompt; register the helper with the returned delegation handle.

REQUIREMENT and SUMMARY are still run by the coordinator. Each DESIGN, IMPLEMENT, REVIEW, and TEST
stage must create a new independent delegation; a sub-agent gets context only through the full stage prompt and the allowed upstream artifacts.

## Installation and entry points

Run in the project root:

```bash
loopforge skills install hermes
hermes skills trust .
```

After restarting or reopening the Hermes session, use `/devflow <request>`. Task state and artifacts are stored in
`artifacts/<task_slug>/`, the same as the other Portable hosts; to uninstall, use
`loopforge skills uninstall hermes`, which removes only the managed files LoopForge owns and that are unmodified.
