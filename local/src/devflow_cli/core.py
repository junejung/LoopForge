import hashlib
import json
import os
import shutil
import stat
import subprocess
import sys
import tempfile
from pathlib import Path
from typing import Dict, List, Optional, Tuple

from . import __version__
from .editions import EDITIONS, HOSTS, hosts_for, source_for


STATE_VERSION = 1
STATE_PATH = Path(".devflow/install-state.json")


class DevFlowError(RuntimeError):
    pass


def is_runtime_artifact(relative: Path) -> bool:
    """Local run output (logs, caches) that must never be installed or packaged.

    agent-observability writes metrics, state and debug logs under its ``logs/``
    directory; only the ``.gitkeep`` placeholder belongs to the asset bundle.
    """
    parts = Path(relative).parts
    if "__pycache__" in parts or Path(relative).suffix in {".pyc", ".pyo"}:
        return True
    for index in range(len(parts) - 2):
        if parts[index:index + 2] == ("agent-observability", "logs"):
            return parts[-1] != ".gitkeep"
    return False


def digest(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def file_mode(path: Path) -> int:
    mode = stat.S_IMODE(path.stat().st_mode)
    if path.suffix == ".sh":
        mode |= 0o111
    return mode


def apply_mode(path: Path, mode: int) -> None:
    mode = stat.S_IMODE(mode)
    if path.suffix == ".sh":
        mode |= 0o111
    path.chmod(mode)


def write_payload(path: Path, data: bytes, mode: int) -> None:
    path.write_bytes(data)
    apply_mode(path, mode)


def asset_root() -> Path:
    override = os.environ.get("DEVFLOW_ASSET_ROOT")
    candidates = []
    if override:
        candidates.append(Path(override))
    candidates.extend([
        Path(__file__).resolve().parents[2],
        Path(sys.prefix) / "share/devflow",
    ])
    for candidate in candidates:
        if (candidate / "skills/devflow/SKILL.md").is_file() and (candidate / ".codebuddy").is_dir():
            return candidate.resolve()
    raise DevFlowError("DevFlow install assets not found; run from the source directory or reinstall the loopforge CLI package")


def load_state(project: Path) -> dict:
    path = project / STATE_PATH
    if not path.is_file():
        return {"version": STATE_VERSION, "installer_version": __version__, "installations": {}}
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except json.JSONDecodeError as exc:
        raise DevFlowError(f"install state is corrupt: {path}: {exc}") from exc
    if data.get("version") != STATE_VERSION or not isinstance(data.get("installations"), dict):
        raise DevFlowError(f"unsupported install state version: {path}")
    return data


def save_state(project: Path, state: dict) -> None:
    path = project / STATE_PATH
    path.parent.mkdir(parents=True, exist_ok=True)
    state["installer_version"] = __version__
    path.write_text(json.dumps(state, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


def snapshot(root: Path) -> Dict[str, Tuple[bytes, int]]:
    result = {}
    for path in sorted(root.rglob("*")):
        if not path.is_file() or is_runtime_artifact(path.relative_to(root)):
            continue
        relative = str(path.relative_to(root))
        if relative.endswith(".devflow-managed-skills.json"):
            continue
        result[relative] = (path.read_bytes(), file_mode(path))
    return result


def copy_skill(source: Path, destination: Path) -> None:
    shutil.copytree(source, destination, ignore=shutil.ignore_patterns("__pycache__", "*.pyc"))


def copy_skills_manifest(skills_root: Path, destination: Path) -> None:
    destination.mkdir(parents=True, exist_ok=True)
    shutil.copy2(skills_root / "manifest.json", destination / "manifest.json")


def materialize_portable(host: str, stage: Path) -> None:
    assets = asset_root()
    skills_root = assets / source_for("portable", host)
    if host in {"cursor", "claude"}:
        installer = skills_root / "devflow/scripts/install_adapter.py"
        command = [
            sys.executable, str(installer), "--adapter", host,
            "--project-root", str(stage), "--copy-skills", "--refresh-managed",
        ]
        subprocess.run(command, check=True, capture_output=True, text=True)
        return
    if host == "codebuddy":
        skill_target = stage / ".codebuddy/skills/devflow"
        skill_target.parent.mkdir(parents=True, exist_ok=True)
        copy_skills_manifest(skills_root, skill_target.parent)
        copy_skill(skills_root / "devflow", skill_target)
        installer = skills_root / "devflow/adapters/codebuddy/install.py"
        subprocess.run(
            [sys.executable, str(installer), "--project-root", str(stage), "--refresh-managed"],
            check=True, capture_output=True, text=True,
        )
        clarifier = stage / ".codebuddy/skills/devflow-clarify-requirements"
        if clarifier.is_symlink():
            clarifier.unlink()
            copy_skill(skills_root / "devflow-clarify-requirements", clarifier)
        return
    if host == "codex":
        target = stage / ".agents/skills"
        target.mkdir(parents=True, exist_ok=True)
        manifest = json.loads((skills_root / "manifest.json").read_text(encoding="utf-8"))
        copy_skills_manifest(skills_root, target)
        for name in manifest["skill_sets"]["portable"]:
            copy_skill(skills_root / name, target / name)
        return
    if host == "pi":
        target = stage / ".pi/skills"
        target.mkdir(parents=True, exist_ok=True)
        manifest = json.loads((skills_root / "manifest.json").read_text(encoding="utf-8"))
        copy_skills_manifest(skills_root, target)
        for name in manifest["skill_sets"]["portable"]:
            copy_skill(skills_root / name, target / name)
        return
    if host == "dsh":
        target = stage / ".dsh/skills"
        target.mkdir(parents=True, exist_ok=True)
        manifest = json.loads((skills_root / "manifest.json").read_text(encoding="utf-8"))
        copy_skills_manifest(skills_root, target)
        for name in manifest["skill_sets"]["portable"]:
            copy_skill(skills_root / name, target / name)
        return
    if host == "hermes":
        # Hermes discovers project skills under .hermes/skills after the user
        # explicitly trusts the repository. Keep installation project-local;
        # never mutate ~/.hermes/config.yaml or the user's profile skills.
        target = stage / ".hermes/skills"
        target.mkdir(parents=True, exist_ok=True)
        manifest = json.loads((skills_root / "manifest.json").read_text(encoding="utf-8"))
        copy_skills_manifest(skills_root, target)
        for name in manifest["skill_sets"]["portable"]:
            copy_skill(skills_root / name, target / name)
        return
    raise DevFlowError(f"unsupported host: {host}")


def materialize_classic(host: str, stage: Path) -> None:
    source_relative = source_for("classic", host)
    source = asset_root() / source_relative
    if not source.is_dir():
        raise DevFlowError(f"Classic host bundle does not exist: {host}")
    shutil.copytree(source, stage / source_relative)
    if host == "codex":
        links = stage / ".agents/skills"
        links.mkdir(parents=True, exist_ok=True)
        mapping = {
            "devflow-codex": stage / ".codex/skills/devflow-codex",
            "knowledge-distillation": stage / ".codex/skills/knowledge-distillation",
            "superpowers-brainstorming": stage / ".codex/skills/superpowers/brainstorming",
        }
        for name, source_dir in mapping.items():
            copy_skill(source_dir, links / name)


def build_plan(host: str, edition: str) -> Dict[str, Tuple[bytes, int]]:
    from .targets import load

    with tempfile.TemporaryDirectory(prefix="devflow-install-") as temporary:
        stage = Path(temporary)
        load(host).materialize(edition, stage)
        return snapshot(stage)


def installation_key(host: str, edition: str) -> str:
    return f"{edition}:{host}"


def validate_choice(host: str, edition: str) -> None:
    if host not in HOSTS:
        raise DevFlowError(f"unknown host {host}; choose from: {', '.join(HOSTS)}")
    if edition not in EDITIONS:
        raise DevFlowError(f"unknown edition {edition}; choose from: {', '.join(EDITIONS)}")
    if host not in hosts_for(edition):
        available = [item for item in EDITIONS if host in hosts_for(item)]
        hint = (
            f"; Pi has only Portable, run: loopforge skills install {host}"
            if host == "pi" and "portable" in available
            else f"; editions available for {host}: {', '.join(available)}"
        )
        raise DevFlowError(f"the {edition} edition does not support host {host}{hint}")


def path_present(path: Path) -> bool:
    return path.exists() or path.is_symlink()


def blocking_parent(project: Path, destination: Path) -> Optional[Path]:
    current = project
    for part in destination.relative_to(project).parts[:-1]:
        current = current / part
        if current.is_symlink() or (current.exists() and not current.is_dir()):
            return current
    return None


def remove_path(path: Path) -> None:
    if path.is_symlink() or path.is_file():
        path.unlink()
    elif path.is_dir():
        shutil.rmtree(path)


def prepare_forced_destination(project: Path, destination: Path) -> None:
    current = project
    for part in destination.relative_to(project).parts[:-1]:
        current = current / part
        if current.is_symlink() or (current.exists() and not current.is_dir()):
            remove_path(current)
        current.mkdir(exist_ok=True)
    if path_present(destination):
        remove_path(destination)


def apply_install(
    project: Path,
    host: str,
    edition: str,
    update_only: bool = False,
    force: bool = False,
) -> Tuple[int, int]:
    validate_choice(host, edition)
    project = project.resolve()
    if not project.is_dir():
        raise DevFlowError(f"project directory does not exist: {project}")
    state = load_state(project)
    key = installation_key(host, edition)
    other_edition = "classic" if edition == "portable" else "portable"
    other = installation_key(host, other_edition)
    if other in state["installations"]:
        if update_only:
            raise DevFlowError(
                f"{host} currently has the {other_edition} edition installed; "
                f"update cannot switch editions, use install --force"
            )
        if not force:
            raise DevFlowError(
                f"{host} currently has the {other_edition} edition installed; "
                f"to switch to {edition}, add --force"
            )
        # Materialize the target before removing the current edition so a broken
        # installer package cannot destroy an otherwise healthy installation.
        plan = build_plan(host, edition)
        uninstall(project, host, other_edition)
        state = load_state(project)
    else:
        plan = build_plan(host, edition)
    previous = state["installations"].get(key)
    if update_only and previous is None:
        raise DevFlowError(f"{edition}/{host} is not installed")
    old_files = {item["path"]: item for item in (previous or {}).get("files", [])}
    conflicts = []
    for relative, (data, _mode) in plan.items():
        destination = project / relative
        parent_conflict = blocking_parent(project, destination)
        if parent_conflict is not None:
            conflicts.append(str(parent_conflict.relative_to(project)))
            continue
        if not path_present(destination):
            continue
        current = destination.read_bytes() if destination.is_file() and not destination.is_symlink() else None
        old = old_files.get(relative)
        if old:
            if current is None or digest(current) != old["sha256"]:
                if current != data:
                    conflicts.append(relative)
        elif current != data:
            conflicts.append(relative)
    for relative, old in old_files.items():
        if relative in plan:
            continue
        destination = project / relative
        parent_conflict = blocking_parent(project, destination)
        if parent_conflict is not None:
            conflicts.append(str(parent_conflict.relative_to(project)))
            continue
        if not path_present(destination):
            continue
        current = destination.read_bytes() if destination.is_file() and not destination.is_symlink() else None
        if current is None or digest(current) != old["sha256"]:
            conflicts.append(relative)
    conflicts = sorted(set(conflicts))
    if conflicts and not force:
        preview = ", ".join(conflicts[:8])
        raise DevFlowError(f"detected conflicts with user files; nothing was changed: {preview}")
    installed = unchanged = 0
    records = []
    for relative, old in old_files.items():
        if relative in plan:
            continue
        destination = project / relative
        parent_conflict = blocking_parent(project, destination)
        if force and parent_conflict is not None:
            remove_path(parent_conflict)
        elif force and path_present(destination):
            remove_path(destination)
        elif destination.is_file() and not destination.is_symlink() and digest(destination.read_bytes()) == old["sha256"]:
            destination.unlink()
    for relative, (data, mode) in sorted(plan.items()):
        destination = project / relative
        if (
            blocking_parent(project, destination) is None
            and destination.is_file()
            and not destination.is_symlink()
            and destination.read_bytes() == data
        ):
            apply_mode(destination, mode)
            unchanged += 1
        else:
            if force:
                prepare_forced_destination(project, destination)
            else:
                destination.parent.mkdir(parents=True, exist_ok=True)
            write_payload(destination, data, mode)
            installed += 1
        records.append({"path": relative, "sha256": digest(data)})
    state["installations"][key] = {
        "host": host, "edition": edition, "package_version": __version__, "files": records,
    }
    save_state(project, state)
    return installed, unchanged


def uninstall(project: Path, host: str, edition: Optional[str] = None) -> Tuple[int, List[str]]:
    project = project.resolve()
    state = load_state(project)
    matches = [
        key for key, item in state["installations"].items()
        if item.get("host") == host and (edition is None or item.get("edition") == edition)
    ]
    if not matches:
        raise DevFlowError(f"{host} is not installed")
    removed = 0
    preserved = []
    for key in matches:
        item = state["installations"].pop(key)
        for record in reversed(item["files"]):
            path = project / record["path"]
            if not path.exists():
                continue
            if path.is_symlink() or not path.is_file() or digest(path.read_bytes()) != record["sha256"]:
                preserved.append(record["path"])
                continue
            path.unlink()
            removed += 1
            parent = path.parent
            while parent != project and parent.name != ".devflow":
                try:
                    parent.rmdir()
                except OSError:
                    break
                parent = parent.parent
    if state["installations"]:
        save_state(project, state)
    else:
        state_path = project / STATE_PATH
        if state_path.is_file():
            state_path.unlink()
        try:
            state_path.parent.rmdir()
        except OSError:
            pass
    return removed, preserved


def status_rows(project: Path, host: Optional[str] = None) -> List[dict]:
    state = load_state(project.resolve())
    rows = []
    for key, item in sorted(state["installations"].items()):
        if host and item.get("host") != host:
            continue
        changed = missing = 0
        for record in item["files"]:
            path = project.resolve() / record["path"]
            if not path.is_file():
                missing += 1
            elif digest(path.read_bytes()) != record["sha256"]:
                changed += 1
        rows.append({
            "key": key, "host": item["host"], "edition": item["edition"],
            "files": len(item["files"]), "changed": changed, "missing": missing,
        })
    return rows


def doctor(project: Path) -> List[str]:
    problems = []
    try:
        root = asset_root()
    except DevFlowError as exc:
        return [str(exc)]
    for required in ("skills/manifest.json", "skills/devflow/SKILL.md", ".codebuddy", ".codex", ".cursor", ".claude"):
        if not (root / required).exists():
            problems.append(f"install asset is missing: {required}")
    for row in status_rows(project):
        if row["changed"] or row["missing"]:
            problems.append(f"{row['key']}: changed={row['changed']} missing={row['missing']}")
    return problems
