"""Standalone installer shipped to the user's machine; bootstrap uses stdlib only."""

from __future__ import annotations

import base64
import fcntl
import hashlib
import io
import json
import os
from pathlib import Path, PurePosixPath
import re
import shlex
import shutil
import subprocess
import sys
import tempfile
import urllib.error
import urllib.request
import uuid
import zipfile


def prompt(label: str, variable: str) -> str:
    value = os.environ.get(variable, "").strip()
    if value:
        return value
    try:
        with open("/dev/tty", "w") as tty:
            tty.write(label)
            tty.flush()
            with open("/dev/tty", "r") as input_tty:
                value = input_tty.readline().strip()
    except OSError:
        raise ValueError(f"no interactive terminal; export {variable} before running the install command") from None
    if not value:
        raise ValueError(f"{variable} must not be empty")
    return value


def extract_package(data: bytes, destination: Path) -> Path:
    with zipfile.ZipFile(io.BytesIO(data)) as archive:
        members = archive.infolist()
        roots = set()
        total = 0
        for member in members:
            path = PurePosixPath(member.filename)
            if (path.is_absolute() or ".." in path.parts or "\\" in member.filename
                    or not path.parts or (member.external_attr >> 16) & 0o170000 == 0o120000):
                raise ValueError("install package contains an unsafe path")
            roots.add(path.parts[0])
            total += member.file_size
        if len(roots) != 1 or total > 100 * 1024 * 1024:
            raise ValueError("install package has an invalid layout or size")
        root = destination / roots.pop()
        archive.extractall(destination)
    for name in ("pyproject.toml", "config.yaml", "run.sh"):
        if not (root / name).is_file():
            raise ValueError(f"install package is missing {name}")
    return root


def config_path(client: str) -> Path:
    override = os.environ.get("TCMCP_CLIENT_CONFIG")
    if override:
        return Path(override).expanduser().resolve()
    if client == "codex":
        return Path(os.environ.get("CODEX_HOME", str(Path.home() / ".codex"))).expanduser() / "config.toml"
    if client not in ("cursor", "codebuddy", "workbuddy"):
        raise ValueError("unsupported client")
    return Path.home() / f".{client}" / "mcp.json"


def merge_config(client: str, previous: str, name: str, entry: dict) -> str:
    if client == "codex":
        import tomlkit

        document = tomlkit.parse(previous)
        servers = document.setdefault("mcp_servers", tomlkit.table())
        if not isinstance(servers, dict):
            raise ValueError("mcp_servers must be a table")
        servers[name] = entry
        return tomlkit.dumps(document)
    import json5

    document = json5.loads(previous) if previous.strip() else {}
    if not isinstance(document, dict) or not isinstance(document.get("mcpServers", {}), dict):
        raise ValueError("the MCP config and mcpServers must be JSON objects")
    document.setdefault("mcpServers", {})[name] = {"type": "stdio", **entry}
    return json.dumps(document, indent=2, ensure_ascii=False) + "\n"


def empty_config(client: str) -> bytes:
    return b"" if client == "codex" else b'{\n  "mcpServers": {}\n}\n'


def write_rollback_artifacts(
    root: Path,
    client: str,
    path: Path,
    backup: Path,
    before_existed: bool,
    updated: bytes,
) -> Path:
    helper = root / ".tcmcp-installer.py"
    helper.write_text(Path(__file__).read_text(), encoding="utf-8")
    os.chmod(helper, 0o600)
    metadata = root / ".tcmcp-rollback.json"
    metadata.write_text(
        json.dumps(
            {
                "client": client,
                "config": str(path),
                "backup": str(backup),
                "beforeExisted": before_existed,
                "installedSha256": hashlib.sha256(updated).hexdigest(),
            },
            indent=2,
            ensure_ascii=False,
        )
        + "\n",
        encoding="utf-8",
    )
    os.chmod(metadata, 0o600)
    script = root / "rollback.sh"
    script.write_text(
        """#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
exec "$ROOT/.venv/bin/python" "$ROOT/.tcmcp-installer.py" --rollback "$ROOT/.tcmcp-rollback.json"
""",
        encoding="utf-8",
    )
    os.chmod(script, 0o700)
    return script


def atomic_write(path: Path, data: bytes) -> None:
    descriptor, temporary = tempfile.mkstemp(prefix=".tcmcp-rollback-", dir=path.parent)
    try:
        with os.fdopen(descriptor, "wb") as output:
            output.write(data)
            output.flush()
            os.fsync(output.fileno())
        os.replace(temporary, path)
    finally:
        Path(temporary).unlink(missing_ok=True)


def rollback(metadata_path: Path) -> None:
    metadata = json.loads(metadata_path.read_text(encoding="utf-8"))
    path = Path(metadata["config"])
    backup = Path(metadata["backup"])
    with path.with_name(path.name + ".tcmcp.lock").open("a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        if not path.is_file():
            raise ValueError(f"client config not found: {path}")
        current = path.read_bytes()
        if hashlib.sha256(current).hexdigest() != metadata["installedSha256"]:
            raise ValueError(f"client config changed after install; not rolling back automatically: {path}")
        recovery = path.with_name(f"{path.name}.before-rollback-{uuid.uuid4().hex}")
        if metadata["beforeExisted"]:
            if not backup.is_file():
                raise ValueError(f"pre-install backup not found: {backup}")
            with recovery.open("xb") as output:
                os.chmod(recovery, 0o600)
                output.write(current)
            atomic_write(path, backup.read_bytes())
            os.chmod(path, 0o600)
            print(f"Restored the pre-install config: {path}")
        else:
            os.replace(path, recovery)
            print(f"No client config existed before install; moved the generated config aside: {recovery}")
            recovery = None
    if recovery:
        print(f"Copy of the config before rollback: {recovery}")


def configure(client: str, root: Path) -> Path:
    if not root.is_dir():
        raise ValueError(f"install directory not found: {root}")
    path = config_path(client).resolve()
    path.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
    entry = {
        "command": str(root / ".venv" / "bin" / "python"),
        "args": ["-m", "tcmcp_server", "--config", str(root / "config.yaml"), "--transport", "stdio"],
        "env": {key: os.environ[key] for key in ("TENCENT_SECRET_ID", "TENCENT_SECRET_KEY")},
    }
    # Lock cooperating installers and detect edits by the client before replacing.
    with path.with_name(path.name + ".tcmcp.lock").open("a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        previous = path.read_bytes() if path.exists() else None
        try:
            updated = merge_config(client, (previous or b"").decode("utf-8"), f"tcmcp-{root.name}", entry)
        except Exception:
            raise ValueError(f"cannot parse the existing config {path}; the original file was not modified, fix it and retry") from None
        backup = path.with_name(f"{path.name}.bak-{uuid.uuid4().hex}")
        with backup.open("xb") as output:
            os.chmod(backup, 0o600)
            output.write(previous if previous is not None else empty_config(client))
        descriptor, temporary = tempfile.mkstemp(prefix=".tcmcp-", dir=path.parent)
        try:
            with os.fdopen(descriptor, "w", encoding="utf-8") as output:
                output.write(updated)
                output.flush()
                os.fsync(output.fileno())
            current = path.read_bytes() if path.exists() else None
            if current != previous:
                raise ValueError("client config changed during install; rerun the install command")
            rollback_script = write_rollback_artifacts(
                root, client, path, backup, previous is not None, updated.encode("utf-8")
            )
            os.replace(temporary, path)
        finally:
            Path(temporary).unlink(missing_ok=True)
    print(f"Pre-install config snapshot: {backup}")
    print(f"Configured {client}: {path}")
    print(f"Rollback command: bash {shlex.quote(str(rollback_script))}")
    return path


def install(settings: dict) -> None:
    token = settings["project"] or prompt("Install ID from the page: ", "TCMCP_INSTALL_ID")
    if not re.fullmatch(r"[a-f0-9]{32}", token):
        raise ValueError("invalid install ID; copy the command generated on the page")
    url = f"{settings['base_url']}/api/installations/{token}/starter.zip"
    print("Downloading the selected MCP project...", flush=True)
    try:
        with urllib.request.urlopen(url, timeout=60) as response:
            data = response.read(10 * 1024 * 1024 + 1)
    except urllib.error.HTTPError as exc:
        raise ValueError(f"install package download failed (HTTP {exc.code}); generate the command again on the page") from None
    if len(data) > 10 * 1024 * 1024:
        raise ValueError("install package is too large")
    credentials = {
        "TENCENT_SECRET_ID": prompt("Tencent Cloud SecretId: ", "TENCENT_SECRET_ID"),
        "TENCENT_SECRET_KEY": prompt("Tencent Cloud SecretKey: ", "TENCENT_SECRET_KEY"),
    }
    base = Path(os.environ.get("TCMCP_INSTALL_DIR", str(Path.home() / ".local" / "share" / "tcmcp"))).expanduser().resolve()
    base.mkdir(parents=True, exist_ok=True, mode=0o700)
    release = Path(tempfile.mkdtemp(prefix="install-", dir=base))
    configured = False
    try:
        root = extract_package(data, release)
        python = root / ".venv" / "bin" / "python"
        print(f"Installing dependencies: {root}", flush=True)
        subprocess.run([sys.executable, "-m", "venv", str(root / ".venv")], check=True)
        subprocess.run([str(python), "-m", "pip", "install", str(root), "tomlkit>=0.13,<1", "json5>=0.10,<1"], check=True)
        # Preflight imports/config without making cloud calls or leaving a server running.
        subprocess.run([str(python), "-c", "from tcmcp_server.server import build_mcp; import sys; build_mcp(sys.argv[1])", str(root / "config.yaml")], check=True, env={**os.environ, **credentials})
        subprocess.run([str(python), str(Path(__file__).resolve()), "--configure", settings["client"], str(root)], check=True, env={**os.environ, **credentials})
        configured = True
    finally:
        if not configured:
            shutil.rmtree(release)
    print(f"Install complete. Refresh MCP or restart {settings['client']}, and confirm the trust prompt if one appears.")


def main() -> None:
    os.umask(0o077)
    if sys.argv[1] == "--configure":
        configure(sys.argv[2], Path(sys.argv[3]))
    elif sys.argv[1] == "--rollback":
        rollback(Path(sys.argv[2]))
    else:
        install(json.loads(base64.b64decode(sys.argv[1])))


if __name__ == "__main__":
    try:
        main()
    except (ValueError, OSError, subprocess.CalledProcessError, zipfile.BadZipFile) as exc:
        print(f"tcmcp install failed: {exc}", file=sys.stderr)
        sys.exit(1)
