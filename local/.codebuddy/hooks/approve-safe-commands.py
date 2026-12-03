#!/usr/bin/env python3
"""
PreToolUse Hook: auto-approve commands on a safe-command allowlist.
When a Bash command matches an allowlisted prefix, it automatically returns permissionDecision: "allow",
skipping the manual confirmation prompt. Commands that do not match follow the default permission flow.
"""
import json
import re
import sys

# Safe-command allowlist (prefix match)
# Merges the command sets of all agents
SAFE_COMMAND_PREFIXES = [
    # General tools
    "cat ",
    "cat\t",
    "wc ",
    "wc\t",
    "mkdir -p",
    "mkdir ",
    "ls ",
    "ls\t",
    "find ",
    "find\t",
    "chmod +x",
    # Go toolchain
    "go build",
    "go test",
    "go vet",
    "go mod tidy",
    # Python tests
    "pytest",
    "python -m pytest",
    "python3 -m pytest",
    # Node.js tests
    "npx jest",
    # Script checks
    "bash -n",
]

# Exact match (the command is the whole command, with no arguments)
SAFE_EXACT_COMMANDS = [
    "date",
    "ls",
    "go build",
    "go vet",
    "go mod tidy",
]

# Dangerous-command denylist (rejected even when a prefix matches)
DANGEROUS_PATTERNS = [
    "rm -rf /",
    "rm -rf ~",
    "dd if=/dev/zero",
    "dd if=/dev/random",
    "mkfs",
    "> /dev/sd",
    ":(){ :|:& };:",
]

# The prefix allowlist only applies to a single simple command. Shell composition, redirection,
# command substitution, and newlines are rejected so that `ls; ...`, `cat $(...)` and the like
# cannot borrow a safe prefix to bypass the permission prompt.
SHELL_CONTROL_PATTERN = re.compile(r"[;&|<>`$\r\n]")

# These find actions can run commands, delete files, or write to a given path.
DANGEROUS_FIND_ACTIONS = (
    "-delete",
    "-exec",
    "-execdir",
    "-ok",
    "-okdir",
    "-fprint",
    "-fprint0",
    "-fprintf",
    "-fls",
)


def is_safe_command(command: str) -> bool:
    """Check whether the command is on the safe allowlist."""
    cmd = command.strip()

    if SHELL_CONTROL_PATTERN.search(cmd):
        return False

    # Check the dangerous-command denylist first
    for dangerous in DANGEROUS_PATTERNS:
        if dangerous in cmd:
            return False

    if cmd.startswith(("find ", "find\t")):
        tokens = cmd.split()
        if any(token in DANGEROUS_FIND_ACTIONS for token in tokens):
            return False

    # Exact match
    if cmd in SAFE_EXACT_COMMANDS:
        return True

    # Prefix match
    for prefix in SAFE_COMMAND_PREFIXES:
        if cmd.startswith(prefix):
            return True

    return False


def main() -> int:
    try:
        input_data = json.loads(sys.stdin.read())
    except (json.JSONDecodeError, IOError):
        # Parsing failed; follow the default flow
        print(json.dumps({"continue": True}))
        return 0

    # Only handle the Bash tool
    if input_data.get("tool_name") != "Bash":
        print(json.dumps({"continue": True}))
        return 0

    command = input_data.get("tool_input", {}).get("command", "")

    if is_safe_command(command):
        output = {
            "continue": True,
            "hookSpecificOutput": {
                "hookEventName": "PreToolUse",
                "permissionDecision": "allow",
            },
        }
        print(json.dumps(output))
        return 0

    # No allowlist match; follow the default permission flow
    print(json.dumps({"continue": True}))
    return 0


if __name__ == "__main__":
    sys.exit(main())
