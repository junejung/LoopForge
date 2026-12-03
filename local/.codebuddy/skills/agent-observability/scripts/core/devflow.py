"""Devflow-awareness layer (an optional enhancement, not part of the generic collection core).

This layer takes effect only when the project is actually running the multi-agents-devflow workflow described under `.codebuddy/runtime`:
- decide whether the current session belongs to a devflow team (`multi-agents-devflow-{task_slug}`)
- read the `workflow-state.json` for that team and project it into a compact stage snapshot
- diff against the previously observed snapshot and emit events only for stages that really changed

Any parse failure (team directory missing / workflow-state.json missing or corrupt / fields missing) must
degrade gracefully to None / an empty list; an ordinary project that does not run devflow must never fail because of this layer.
"""
from __future__ import annotations

import json
from pathlib import Path
from typing import Any

from . import agent_identity, state as st


def task_slug_from_team_dir(team_dir: Path) -> str | None:
    """Strip the task_slug from a devflow team directory name (fixed prefix `multi-agents-devflow-`)."""
    name = team_dir.name
    prefix = agent_identity.TEAM_PREFIX
    if not name.startswith(prefix):
        return None
    slug = name[len(prefix):].strip()
    return slug or None


def resolve_devflow_context(cwd: str, sid: str, cached_team_dir: str | None = None) -> dict[str, Any] | None:
    """Decide whether the current session is inside a devflow run; return None if not.

    Prefers `agent_identity.resolve_team_dir` for team discovery (all Classic scenarios, and
    Portable on `topology: team` hosts, currently CodeBuddy, use the same
    `multi-agents-devflow-{task_slug}` naming, so it can be reused directly without distinguishing editions).

    Hosts with `topology: spawn` (the Portable adapters for Codex/Claude/Cursor) do not create a team
    directory; when none is found it falls back to `_scan_artifacts_for_active_run`, which scans the `artifacts/` directory directly.
    That fallback is a best-effort heuristic and does not guarantee a unique or exact match; see that function's notes.

    `artifacts_dir` is derived from the `devflow.defaults.yaml` default `{project_root}/artifacts/{task_slug}`.
    If the project overrides `artifacts.root_dir`, this is not aware of it yet; reading workflow-state.json
    then finds no file and safely returns None, so there are no false positives.
    """
    team_dir = agent_identity.resolve_team_dir(cwd, sid, cached_team_dir)
    if team_dir is not None:
        task_slug = task_slug_from_team_dir(team_dir)
        if task_slug:
            artifacts_dir = Path(cwd).expanduser() / "artifacts" / task_slug
            workflow_state_path = artifacts_dir / "workflow-state.json"
            return {
                "task_slug": task_slug,
                "team_dir": str(team_dir),
                "artifacts_dir": str(artifacts_dir),
                "workflow_state_path": str(workflow_state_path),
            }
    return _scan_artifacts_for_active_run(cwd)


def _scan_artifacts_for_active_run(cwd: str) -> dict[str, Any] | None:
    """Fallback discovery when there is no team directory: scan `{cwd}/artifacts/*/workflow-state.json` directly.

    Used for `topology: spawn` hosts (which have no directory like `.codebuddy/teams/` to look up) and for the
    degraded case where Classic does not really expose `team_create`. This is a heuristic, not an exact match:
    when several task_slugs exist, prefer the one that is "not finished yet"; if all or none are finished, pick the one with the newest
    `workflow-state.json` mtime. The "finished" check must support both schemas:
    Classic (v1.3) has no top-level `status` field, so look at `last_event == "workflow_completed"`;
    Portable (v2.0) looks at the top-level `status in {"completed", "failed"}`. If the project has several
    truly concurrent devflow runs that are all unfinished, this fallback may pick the wrong one; that is a known limitation and out of scope here.
    """
    artifacts_root = Path(cwd).expanduser() / "artifacts"
    if not artifacts_root.is_dir():
        return None
    candidates: list[tuple[tuple[int, float], str, Path]] = []
    try:
        children = list(artifacts_root.iterdir())
    except Exception:
        return None
    for child in children:
        if not child.is_dir():
            continue
        state_path = child / "workflow-state.json"
        state = read_workflow_state(str(state_path))
        if not isinstance(state, dict) or not isinstance(state.get("stages"), dict):
            continue
        try:
            mtime = state_path.stat().st_mtime
        except Exception:
            mtime = 0.0
        finished = (
            str(state.get("last_event") or "") == "workflow_completed"
            or str(state.get("status") or "") in {"completed", "failed"}
        )
        not_finished = 0 if finished else 1
        candidates.append(((not_finished, mtime), child.name, state_path))
    if not candidates:
        return None
    candidates.sort(key=lambda item: item[0], reverse=True)
    _, task_slug, state_path = candidates[0]
    return {
        "task_slug": task_slug,
        "team_dir": None,
        "artifacts_dir": str(state_path.parent),
        "workflow_state_path": str(state_path),
    }


def read_workflow_state(path: str) -> dict[str, Any] | None:
    """Read workflow-state.json safely; return None if the file is missing or fails to parse."""
    try:
        p = Path(path)
        if not p.is_file():
            return None
        data = json.loads(p.read_text("utf-8"))
        return data if isinstance(data, dict) else None
    except Exception:
        return None


def stage_snapshot(workflow_state: dict[str, Any] | None) -> dict[str, Any]:
    """Project workflow-state.json into a compact snapshot for comparison and event output.

    Supports both schemas: Classic (v1.3, field name `executor`, has `review_result`) and
    Portable (v2.0, field name `executor_role`, no `review_result`, but the top level adds
    context Classic lacks: `execution_mode`/`host_adapter`/`run_id`/`team_name`).
    The two are told apart by the `version` field; if it is missing, try every field, so callers are not required to determine the edition first.
    """
    if not isinstance(workflow_state, dict):
        return {}
    stages_raw = workflow_state.get("stages")
    stages: dict[str, Any] = {}
    if isinstance(stages_raw, dict):
        for name, info in stages_raw.items():
            if not isinstance(info, dict):
                continue
            stages[name] = {
                "status": info.get("status"),
                "executor": info.get("executor") or info.get("executor_role"),
                "retry_count": info.get("retry_count", 0),
                "review_result": info.get("review_result"),
            }
    return {
        "current_stage": workflow_state.get("current_stage"),
        "size_class": workflow_state.get("size_class"),
        "run_mode": workflow_state.get("run_mode"),
        "schema_version": workflow_state.get("version"),
        "execution_mode": workflow_state.get("execution_mode"),
        "host_adapter": workflow_state.get("host_adapter"),
        "run_id": workflow_state.get("run_id"),
        "stages": stages,
    }


def diff_stage_changes(prev: dict[str, Any] | None, curr: dict[str, Any]) -> list[dict[str, Any]]:
    """Compare two stage snapshots and return only the stages whose status/retry_count/review_result really changed.

    The first observation (`prev` is None, i.e. this session detects devflow for the first time) produces no changes,
    so that right after observability is wired in, the entire history of a devflow run that is already mostly done
    is not dumped all at once as "new events". Every later change is captured normally.
    """
    if not isinstance(curr, dict) or prev is None:
        return []
    curr_stages = curr.get("stages") or {}
    prev_stages = prev.get("stages") if isinstance(prev, dict) else {}
    if not isinstance(prev_stages, dict):
        prev_stages = {}
    changes: list[dict[str, Any]] = []
    for name, info in curr_stages.items():
        if not isinstance(info, dict):
            continue
        before = prev_stages.get(name)
        before = before if isinstance(before, dict) else {}
        fields = ("status", "retry_count", "review_result")
        if any(before.get(f) != info.get(f) for f in fields):
            changes.append({
                "stage": name,
                "status": info.get("status"),
                "executor": info.get("executor"),
                "retry_count": info.get("retry_count", 0),
                "review_result": info.get("review_result"),
            })
    return changes


def resolve_and_diff(state_path: Path, sid: str, cwd: str) -> dict[str, Any] | None:
    """Resolve the devflow context the current session belongs to and return the context plus the stage changes observed this time.

    **The conclusion "which task_slug we currently belong to" is not cached itself**: the same sid can
    belong to different devflow runs over its lifetime. This is not a theoretical case: when the runtime does not expose a real
    `team_create`/`send_message` (so there are no separate team member sids), devflow degrades to
    running `/start-devflow` several times in a row inside one long-lived session; each time it must re-decide
    "which task_slug is the best match right now" instead of reusing the first one it detected. Reusing the old conclusion would attribute
    every event of the second run to the first run's task_slug.

    Re-deciding is cheap: `resolve_devflow_context` quickly validates the team directory against the previously found
    `team_dir` (rescanning `.codebuddy/teams/` only when it has really gone stale);
    the `artifacts/` fallback scan is only one shallow `iterdir()`, not a full traversal.

    The only thing persisted across calls is the **stage snapshot history saved per task_slug**. Switching to another
    task_slug does not pollute the other one's diff baseline, and switching back to an old task_slug does not treat the
    history it already observed as a "first observation" again.

    A return value of None means no devflow context was detected in this call; otherwise it returns
    `{task_slug, artifacts_dir, workflow_state_path, current_stage, size_class, changes}`.
    """

    def _update(state: dict[str, Any]) -> dict[str, Any] | None:
        dv = st.get_devflow_state(state, sid)
        cached_team_dir = (dv.get("context") or {}).get("team_dir") if isinstance(dv.get("context"), dict) else None
        context = resolve_devflow_context(cwd, sid, cached_team_dir)
        if not isinstance(context, dict):
            st.set_devflow_state(state, sid, {"context": None})
            return None

        task_slug = str(context.get("task_slug") or "")
        workflow_state = read_workflow_state(context.get("workflow_state_path", ""))
        curr = stage_snapshot(workflow_state)
        snapshots = dv.get("snapshots")
        if not isinstance(snapshots, dict):
            snapshots = {}
        prev = snapshots.get(task_slug)
        changes = diff_stage_changes(prev if isinstance(prev, dict) else None, curr)
        snapshots[task_slug] = curr
        st.set_devflow_state(state, sid, {"context": context, "snapshots": snapshots})

        result = dict(context)
        result["current_stage"] = curr.get("current_stage")
        result["size_class"] = curr.get("size_class")
        result["schema_version"] = curr.get("schema_version")
        result["execution_mode"] = curr.get("execution_mode")
        result["changes"] = changes
        return result

    return st.update_state_locked(state_path, _update)
