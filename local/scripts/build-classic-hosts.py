#!/usr/bin/env python3
"""Build and verify Classic Cursor/Claude bundles from the reference workflow."""

import argparse
import json
import re
import shutil
from pathlib import Path
from typing import Dict


ROOT = Path(__file__).resolve().parent.parent
ROLES = (
    "architect", "code-reviewer", "developer", "knowledge-engineer",
    "leader", "solo-developer", "test-engineer",
)
HOSTS = ("cursor", "claude")


def is_runtime_artifact(relative: Path) -> bool:
    """Same rule as devflow_cli.core.is_runtime_artifact (kept stdlib-only here)."""
    parts = relative.parts
    if "__pycache__" in parts or relative.suffix in {".pyc", ".pyo"}:
        return True
    for index in range(len(parts) - 2):
        if parts[index:index + 2] == ("agent-observability", "logs"):
            return parts[-1] != ".gitkeep"
    return False


def strip_frontmatter(text: str) -> str:
    if text.startswith("---\n"):
        end = text.find("\n---\n", 4)
        if end >= 0:
            return text[end + 5:].lstrip()
    return text


def description(text: str, fallback: str) -> str:
    match = re.match(r"---\n(.*?)\n---\n", text, re.DOTALL)
    if not match:
        return fallback
    value = re.search(r'^description:\s*["\']?(.*?)["\']?\s*$', match.group(1), re.MULTILINE)
    return value.group(1) if value else fallback


def adapt(text: str, host: str) -> str:
    hidden = f".{host}"
    result = text.replace(".codebuddy", hidden).replace(".codex", hidden)
    result = result.replace("Codex", "Cursor" if host == "cursor" else "Claude Code")
    if host == "cursor":
        result = result.replace("multi_agent_v1.spawn_agent", "Task")
        result = result.replace("spawn_agent", "Task")
        result = result.replace("subagent_name=", "subagent_type=")
    else:
        result = result.replace("multi_agent_v1.spawn_agent", "Agent")
        result = result.replace("spawn_agent", "Agent")
        result = result.replace("Task(", "Agent(")
        result = result.replace("subagent_name=", "subagent_type=")
    result = re.sub(r"\bTeam[ -]mode\b", "isolated Subagent mode", result)
    result = result.replace("team-async", "isolated-subagent")
    result = re.sub(r"\b([Tt])eam member", lambda m: ("S" if m.group(1) == "T" else "s") + "tage subagent", result)
    result = result.replace("Check inbox", "Check the full stage prompt")
    # Runs after the "team member" rewrite above, so it matches the rewritten wording.
    result = re.sub(
        r"keep the stage subagent resident,? (?:and )?waiting for the next wake-?up",
        "finish here; the main Agent decides whether to resume",
        result,
    )
    result = re.sub(r',?\s*team_name="[^"]*"', "", result)
    result = re.sub(r',?\s*mode="bypassPermissions"', "", result)
    result = re.sub(r'`use_skill\("([^"]+)"\)`', r'`/\1`', result)
    tool = "Task" if host == "cursor" else "Agent"
    result = re.sub(
        r'`send_message\(recipient="?<?([a-zA-Z0-9-]+)>?"?[^`]*\)`',
        rf'`{tool}(subagent_type="devflow-\1", prompt=<full stage prompt>)`',
        result,
    )
    result = re.sub(r'subagent_type="(?!devflow-)([a-z][a-z0-9-]+)"', r'subagent_type="devflow-\1"', result)
    return result


def command_frontmatter(source: str) -> Dict[str, str]:
    match = re.match(r"---\n(.*?)\n---\n", source, re.DOTALL)
    values = {}
    if not match:
        return values
    for key in ("description", "argument-hint"):
        found = re.search(rf'^{re.escape(key)}:\s*["\']?(.*?)["\']?\s*$', match.group(1), re.MULTILINE)
        if found:
            values[key] = found.group(1)
    return values


def render_command(source: Path, host: str) -> str:
    raw = source.read_text(encoding="utf-8")
    meta = command_frontmatter(raw)
    if source.name == "start-devflow.md":
        runtime = (ROOT / ".codex/runtime/start-workflow.md").read_text(encoding="utf-8")
        body = "# /start-devflow\n\nStart the user-provided requirement using the Classic workflow below.\n\n" + adapt(runtime, host)
    elif source.name == "resume-devflow.md":
        body = adapt("""# /resume-devflow

Read `artifacts/<task-slug>/workflow-state.json` and keep the existing artifacts and task_slug.
Use `current_stage`, `last_event` and `next_target` to find the first unfinished stage, use the host
Agent tool to create a brand-new `devflow-<role>` subagent for that stage, and put the state path,
allowed inputs, required outputs and failure details into the full stage prompt in one go. When the
stage returns, update the state and continue routing.

Do not scan or resume subagents of other tasks, do not delete existing artifacts, and do not mark a failed stage as complete.
""", host)
    elif source.name == "abort-devflow.md":
        body = """# /abort-devflow

Locate the `workflow-state.json` of the given task, set `summary.status` to `aborted`, record the time
and the reason the user gave, and stop dispatching new stages. Keep the state and existing artifacts
for audit; do not delete project files or other tasks' data. If the host still has a subagent
running for this task, stop only that exact task.
"""
    else:
        body = adapt(strip_frontmatter(raw), host)
    if host == "cursor":
        return body.rstrip() + "\n"
    lines = ["---"]
    if "description" in meta:
        lines.append("description: " + json.dumps(meta["description"], ensure_ascii=False))
    if "argument-hint" in meta:
        lines.append("argument-hint: " + json.dumps(meta["argument-hint"], ensure_ascii=False))
    lines.extend(["---", "", body.rstrip(), ""])
    return "\n".join(lines)


def render_agent(role: str, host: str) -> str:
    source = ROOT / ".codex/agents" / f"{role}.md"
    raw = source.read_text(encoding="utf-8")
    body = adapt(strip_frontmatter(raw), host)
    desc = description((ROOT / ".codebuddy/agents" / f"{role}.md").read_text(encoding="utf-8"), role)
    fields = [
        "---",
        f"name: devflow-{role}",
        "description: " + json.dumps(desc, ensure_ascii=False),
        "model: inherit",
    ]
    if host == "cursor":
        fields.append("readonly: false")
    else:
        fields.append("permissionMode: acceptEdits")
    fields.extend(["---", "", "<!-- generated-by: build-classic-hosts.py -->", body.rstrip(), ""])
    return "\n".join(fields)


def add_tree(files: Dict[str, bytes], source: Path, target_prefix: str, host: str) -> None:
    for path in sorted(source.rglob("*")):
        if not path.is_file() or is_runtime_artifact(path.relative_to(source)):
            continue
        relative = path.relative_to(source)
        target = str(Path(target_prefix) / relative)
        data = path.read_bytes()
        if path.suffix in {".md", ".mdc", ".json", ".yaml", ".yml"}:
            try:
                data = adapt(data.decode("utf-8"), host).encode("utf-8")
            except UnicodeDecodeError:
                pass
        files[target] = data


def expected(host: str) -> Dict[str, bytes]:
    files: Dict[str, bytes] = {}
    for role in ROLES:
        files[f"agents/devflow-{role}.md"] = render_agent(role, host).encode("utf-8")
    for command in sorted((ROOT / ".codebuddy/commands").glob("*.md")):
        files[f"commands/{command.name}"] = render_command(command, host).encode("utf-8")
    add_tree(files, ROOT / ".codex/assets", "assets", host)
    add_tree(files, ROOT / ".codex/checklists", "checklists", host)
    add_tree(files, ROOT / ".codex/runtime", "runtime", host)
    add_tree(files, ROOT / ".codex/workflows", "workflows", host)
    add_tree(files, ROOT / ".codebuddy/skills", "skills", host)
    for rule in sorted((ROOT / ".codex/rules").glob("*.mdc")):
        suffix = ".mdc" if host == "cursor" else ".md"
        files[f"rules/{rule.stem}{suffix}"] = adapt(rule.read_text(encoding="utf-8"), host).encode("utf-8")
    host_name = "Cursor" if host == "cursor" else "Claude Code"
    readme = f"""# DevFlow Classic for {host_name}

This directory is the {host_name} host bundle generated from the `.codebuddy` reference workflow
and the shared Classic contract. It belongs to the Classic edition and does not depend on the
`skills/devflow` Portable edition. Do not edit it directly; after changing the reference workflow
or the adaptation rules, run `python3 scripts/build-classic-hosts.py --write`.

## Common commands

- Start: `/start-devflow <requirement>`
- Resume: `/resume-devflow <task_slug>`
- Status: `/status-devflow <task_slug>`
- Abort: `/abort-devflow <task_slug>`

See `commands/` for the single-stage commands and `runtime/` for the state and artifact protocol.
"""
    files["README.md"] = readme.encode("utf-8")
    marker = {"version": 1, "edition": "classic", "host": host, "generator": "scripts/build-classic-hosts.py"}
    files[".devflow-generated.json"] = (json.dumps(marker, ensure_ascii=False, indent=2) + "\n").encode("utf-8")
    return files


def safe_to_replace(target: Path) -> bool:
    if not target.exists():
        return True
    if (target / ".devflow-generated.json").is_file():
        return True
    entries = {item.name for item in target.iterdir()}
    return entries.issubset({"agents", "skills"})


def write_host(host: str) -> None:
    target = ROOT / f".{host}"
    if not safe_to_replace(target):
        raise SystemExit(f"refusing to overwrite a directory that was not generated: {target}")
    if target.exists():
        shutil.rmtree(target)
    for relative, data in expected(host).items():
        destination = target / relative
        destination.parent.mkdir(parents=True, exist_ok=True)
        destination.write_bytes(data)


def check_host(host: str) -> list:
    target = ROOT / f".{host}"
    wanted = expected(host)
    # __pycache__/*.pyc files are a normal side effect of running Python tools (for
    # example py_compile in validate.sh), not part of the host bundle itself.
    # add_tree() already excludes them when it builds the expected list (see above),
    # so scanning "what is actually there" must use the same exclusion rule;
    # otherwise any Python syntax check run under .claude/.cursor would make these
    # cache files show up as "unmanaged extra".
    actual = {
        str(path.relative_to(target)): path.read_bytes()
        for path in target.rglob("*")
        if path.is_file() and not is_runtime_artifact(path.relative_to(target))
    } if target.is_dir() else {}
    errors = []
    for name in sorted(set(wanted) | set(actual)):
        if name not in actual:
            errors.append(f".{host}/{name}: missing")
        elif name not in wanted:
            errors.append(f".{host}/{name}: unmanaged extra")
        elif actual[name] != wanted[name]:
            errors.append(f".{host}/{name}: drift")
    return errors


def main() -> int:
    parser = argparse.ArgumentParser(description="Generate or check the DevFlow Classic Cursor/Claude host bundles")
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--write", action="store_true")
    mode.add_argument("--check", action="store_true")
    args = parser.parse_args()
    if args.write:
        for host in HOSTS:
            write_host(host)
    errors = [error for host in HOSTS for error in check_host(host)]
    if errors:
        print("ERROR:\n- " + "\n- ".join(errors))
        return 1
    print("OK: Classic Cursor/Claude bundles match their generator")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
