from __future__ import annotations
"""Lightweight helpers for reading the project `.env` / `.env.local`."""

import os
from pathlib import Path


def project_root(cwd: str | None = None) -> Path:
    """Resolve the project root used to locate `.env`."""
    if cwd:
        return Path(cwd).expanduser().resolve()
    env_cwd = str(os.environ.get("CODEBUDDY_PROJECT_DIR") or "").strip()
    if env_cwd:
        return Path(env_cwd).expanduser().resolve()
    return Path.cwd().resolve()


def read_env_file(path: Path) -> dict[str, str]:
    """Parse a shell-style env file in a lightweight way, without sourcing it."""
    values: dict[str, str] = {}
    if not path.is_file():
        return values
    try:
        lines = path.read_text("utf-8").splitlines()
    except Exception:
        return values

    for raw_line in lines:
        line = raw_line.strip()
        if not line or line.startswith("#"):
            continue
        if line.startswith("export "):
            line = line[7:].strip()
        if "=" not in line:
            continue
        key, value = line.split("=", 1)
        key = key.strip()
        value = value.strip()
        if not key:
            continue
        if value and value[0] == value[-1] and value[0] in {"'", '"'}:
            value = value[1:-1]
        values[key] = value
    return values
