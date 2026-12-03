"""Canonical metadata for the two independently maintained DevFlow editions."""

from typing import Dict, Tuple


DEFAULT_EDITION = "classic"
HOSTS: Tuple[str, ...] = ("codebuddy", "codex", "cursor", "claude", "pi", "dsh", "hermes")
HOST_LABELS = {
    "codebuddy": "CodeBuddy",
    "codex": "Codex",
    "cursor": "Cursor",
    "claude": "Claude Code",
    "pi": "Pi",
    "dsh": "DeepSeek Harness",
    "hermes": "Hermes Agent",
}

EDITION_SPECS: Dict[str, dict] = {
    "portable": {
        "description": "Agent Skills based portable workflow",
        "source_roots": ("skills/",),
        "hosts": ("codebuddy", "codex", "cursor", "claude", "pi", "dsh", "hermes"),
        "entrypoints": {
            "codebuddy": "/devflow",
            "codex": "$devflow",
            "cursor": "/devflow",
            "claude": "/devflow",
            "pi": "/skill:devflow",
            "dsh": "/devflow",
            "hermes": "/devflow",
        },
    },
    "classic": {
        "description": "Full host-native workflow derived from .codebuddy behavior",
        "source_roots": (".codebuddy/", ".codex/", ".cursor/", ".claude/"),
        "hosts": ("codebuddy", "codex", "cursor", "claude"),
        "entrypoints": {
            "codebuddy": "/start-devflow",
            "codex": "$devflow-codex",
            "cursor": "/start-devflow",
            "claude": "/start-devflow",
        },
    },
}

EDITIONS: Tuple[str, ...] = tuple(EDITION_SPECS)


def spec(edition: str) -> dict:
    return EDITION_SPECS[edition]


def hosts_for(edition: str) -> Tuple[str, ...]:
    """Return the set of hosts an edition supports.

    Classic covers only hosts that have a full host-native bundle; Portable covers every host
    that supports Agent Skills, including pi, which has only a declarative adapter.
    """
    return tuple(spec(edition).get("hosts", HOSTS))


def source_for(edition: str, host: str) -> str:
    if edition == "classic":
        return f".{host}/"
    return "skills/"


def entrypoint_for(edition: str, host: str) -> str:
    return str(spec(edition)["entrypoints"][host])


def host_label(host: str) -> str:
    return str(HOST_LABELS[host])
