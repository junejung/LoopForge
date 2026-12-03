#!/usr/bin/env python3
"""Aggregate `logs/metrics.ndjson` + `artifacts/*/workflow-state.json` + `.state.json` +
`hooks/logs/auto-dispatch.log` into the single `dashboard-data.json` snapshot the dashboard needs.

This is the data source of the local dashboard and not part of the hook chain: the hook only appends events to metrics.ndjson,
and this script runs separately, on demand (for example, run it by hand before looking at the dashboard, or pair it with a file watcher).
It reuses stage_snapshot from core.devflow to normalize the workflow-state.json schema,
and does not reimplement the Classic/Portable field differences here.

Usage:
    python3 build_dashboard_data.py --project-root <project root> --out dashboard/dashboard-data.json
    python3 build_dashboard_data.py --metrics-path ~/other/metrics.ndjson --state-path ~/other/.state.json
    python3 build_dashboard_data.py --top-slow 5

Without --metrics-path / --state-path, it still reads the default files under <skill_root>/logs/;
both support ~ expansion, and the output source reports the paths actually read.

--top-slow N is off by default; when on, it only prints the N slowest tool events to the terminal
and does not write to dashboard-data.json (the output structure is identical to the default).

When there is no real data at all (the hook was just wired in and no session has run yet), it emits an all-empty but structurally valid snapshot,
without raising an error and without fabricating data.
"""
from __future__ import annotations

import argparse
import json
import sys
from collections import defaultdict
from pathlib import Path
from typing import Any

SCRIPTS_DIR = Path(__file__).resolve().parent
if str(SCRIPTS_DIR) not in sys.path:
    sys.path.insert(0, str(SCRIPTS_DIR))

from core import devflow as dv  # type: ignore

try:  # emitter is only used for the "unpriced models" statistic; an import failure only degrades that item to []
    from core import emitter as em  # type: ignore
except Exception:  # pragma: no cover - fallback when a dependency is missing on the target machine
    em = None  # type: ignore

# Stage names of the two devflow schemas -> display (label, name). A stage not found falls back to its key itself.
STAGE_META: dict[str, tuple[str, str]] = {
    "PHASE-0": ("P0", "Initialize + size classification"),
    "SOLO": ("SOLO", "Single-agent end-to-end flow"),
    "TASK-01": ("T01", "Requirement analysis + clarification"),
    "REQUIREMENT": ("REQ", "Requirement analysis + clarification"),
    "TASK-02": ("T02", "Technical design"),
    "DESIGN": ("DES", "Technical design"),
    "TASK-03": ("T03", "Code implementation"),
    "IMPLEMENT": ("IMPL", "Code implementation"),
    "CODE-REVIEW": ("CR", "Code review"),
    "REVIEW": ("REV", "Code review"),
    "TASK-04": ("T04", "Testing"),
    "TEST": ("TEST", "Testing"),
    "TASK-05": ("T05", "Knowledge distillation"),
    "KNOWLEDGE": ("KNOW", "Knowledge distillation"),
    "SUMMARY": ("SUM", "Final summary"),
}
# The stage order of each schema, used to render the stepper in the right order (a dict cannot be iterated directly; its order is not guaranteed).
CLASSIC_ORDER = ["PHASE-0", "TASK-01", "TASK-02", "TASK-03", "CODE-REVIEW", "TASK-04", "TASK-05"]
# After SOLO completes, a small task has solo-developer also run TASK-05 knowledge distillation (verified in real runs,
# not a merely theoretical branch); the stepper order must include it, or a completed stage is silently dropped.
CLASSIC_SOLO_ORDER = ["PHASE-0", "SOLO", "TASK-05"]
PORTABLE_ORDER = ["PHASE-0", "REQUIREMENT", "DESIGN", "IMPLEMENT", "REVIEW", "TEST", "KNOWLEDGE", "SUMMARY"]
PORTABLE_SOLO_ORDER = ["PHASE-0", "SOLO", "SUMMARY"]


def read_ndjson(path: Path) -> list[dict[str, Any]]:
    records: list[dict[str, Any]] = []
    if not path.is_file():
        return records
    with path.open("r", encoding="utf-8") as fp:
        for line in fp:
            line = line.strip()
            if not line.startswith("{"):
                continue
            try:
                obj = json.loads(line)
            except Exception:
                continue
            if isinstance(obj, dict):
                records.append(obj)
    return records


def safe_load_json(path: Path) -> Any:
    try:
        return json.loads(path.read_text("utf-8"))
    except Exception:
        return None


def day_of(ts: float) -> str:
    from datetime import datetime, timezone
    return datetime.fromtimestamp(ts, tz=timezone.utc).strftime("%Y-%m-%d")


def tool_call_failed(raw_response: Any) -> bool:
    """Decide whether a tool call failed.

    The real CodeBuddy CLI transcript (`function_call_result.providerData.toolResult.
    rawResponse`) never has a boolean `is_error` field; the actual signal is `exitCode` (non-zero
    means failure) and/or `tool_error_code` (anything other than "0"/empty means failure). It used to recognize only `is_error`, so
    the failure count on this host was always 0 no matter whether the command really failed (a compound command such as
    `cmd; echo ...` masks the failure further as exitCode=0; in that case this function also faithfully reports
    "not failed": it judges whether the whole tool call itself failed, not the sub-steps inside the command).
    The `is_error` check is kept for other hosts that may really write that field.
    """
    if not isinstance(raw_response, dict):
        return False
    if raw_response.get("is_error"):
        return True
    exit_code = raw_response.get("exitCode")
    if isinstance(exit_code, (int, float)) and exit_code != 0:
        return True
    tool_error_code = raw_response.get("tool_error_code")
    if isinstance(tool_error_code, str) and tool_error_code.strip() not in ("", "0"):
        return True
    return False


def build_daily_and_sessions(events: list[dict[str, Any]]) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    by_day: dict[str, dict[str, Any]] = {}
    by_sid: dict[str, dict[str, Any]] = {}
    by_sid_turn: dict[tuple[str, str], dict[str, Any]] = {}
    # tool/usage events carry no turn_id themselves; only user_prompt_submit events
    # carry a real turn_id (see emitter.build_prompt_submit_event). After sorting by ts,
    # treat it as the turn boundary so later tool/usage events without their own turn_id go into "the most recently
    # opened turn of the current sid" instead of all collapsing into one "?" placeholder bucket.
    current_turn_by_sid: dict[str, str] = {}

    def day_bucket(iso: str) -> dict[str, Any]:
        return by_day.setdefault(iso, {
            "iso": iso, "sessionCount": 0, "input": 0, "output": 0, "cache": 0,
            "cost": 0.0, "toolCalls": 0, "failures": 0, "skillHits": defaultdict(int),
            "_sids": set(),
        })

    def sess_bucket(sid: str) -> dict[str, Any]:
        return by_sid.setdefault(sid, {
            "id": sid, "date": None, "agents": set(), "turns": set(), "toolCalls": 0,
            "tokens": 0, "cost": 0.0, "first_ts": None, "last_ts": None, "models": defaultdict(int),
            "status": "ok", "timeline": {},
        })

    for rec in sorted(events, key=lambda r: r.get("ts") if isinstance(r.get("ts"), (int, float)) else 0):
        event = rec.get("event")
        sid = str(rec.get("sid") or "")
        ts = rec.get("ts")
        if not sid or not isinstance(ts, (int, float)):
            continue
        iso = day_of(ts)
        sess = sess_bucket(sid)
        sess["_seen_day"] = iso
        # Whatever the event type, any event of this sid on this day counts as one "active session of the day".
        # It used to add only in the tool/usage branch, so a conversation-only session (just user_prompt_submit, with no
        # tool call and no usage) was never counted in any day's
        # sessionCount, and the overview page's "sessions" count came out lower than the number of sessions actually listed in the "Sessions" tab
        # (reproduced with real data: 5 sessions yielded only 4 sessionCount).
        day_bucket(iso)["_sids"].add(sid)
        if sess["first_ts"] is None or ts < sess["first_ts"]:
            sess["first_ts"] = ts
            sess["date"] = iso
        if sess["last_ts"] is None or ts > sess["last_ts"]:
            sess["last_ts"] = ts
        agent = rec.get("agent")
        if agent:
            sess["agents"].add(str(agent))
        raw_turn_id = rec.get("turn_id")
        if event == "user_prompt_submit" and raw_turn_id:
            current_turn_by_sid[sid] = str(raw_turn_id)
            # Create the bucket early: a conversation-only turn (no tool call and not even a usage event)
            # used to be created only in the tool/usage branch via setdefault, so such a turn never appeared in the
            # timeline, and the turns count did not match the number of groups expanded in the timeline.
            by_sid_turn.setdefault(
                (sid, str(raw_turn_id)),
                {"turn": raw_turn_id, "agent": agent or "main", "events": []},
            )
        turn_id = raw_turn_id or current_turn_by_sid.get(sid)
        if turn_id:
            sess["turns"].add(str(turn_id))

        if event == "tool":
            day = day_bucket(iso)
            day["toolCalls"] += 1
            sess["toolCalls"] += 1
            for s in rec.get("skill") or []:
                day["skillHits"][str(s)] += 1
            tool_details = rec.get("tool_details") or {}
            raw_response = tool_details.get("raw_response") if isinstance(tool_details, dict) else None
            is_err = tool_call_failed(raw_response)
            if is_err:
                day["failures"] += 1
                sess["status"] = "error"
            key = (sid, str(turn_id or "?"))
            turn = by_sid_turn.setdefault(key, {"turn": turn_id or "?", "agent": agent or "main", "events": []})
            turn["events"].append({
                "kind": "tool", "tool": rec.get("tool"),
                "ms": rec.get("ms") if isinstance(rec.get("ms"), (int, float)) else 0,
                "err": is_err,
                "agent": str(agent) if agent else "main",
            })
        elif event == "usage":
            day = day_bucket(iso)
            tokens = rec.get("tokens") or {}
            day["input"] += int(tokens.get("input") or 0)
            day["output"] += int(tokens.get("output") or 0)
            day["cache"] += int(tokens.get("cache_read") or 0)
            cost = rec.get("cost_usd")
            if isinstance(cost, (int, float)):
                day["cost"] += float(cost)
                sess["cost"] += float(cost)
            total_tok = int(tokens.get("input") or 0) + int(tokens.get("output") or 0)
            sess["tokens"] += total_tok
            model = rec.get("model")
            if model:
                sess["models"][str(model)] += 1
            key = (sid, str(turn_id or "?"))
            turn = by_sid_turn.setdefault(key, {"turn": turn_id or "?", "agent": agent or "main", "events": []})
            turn["events"].append({
                "kind": "usage", "tokens": total_tok,
                "agent": str(agent) if agent else "main",
            })
        elif event == "error":
            sess["status"] = "error"

    for (sid, _turn_key), turn in by_sid_turn.items():
        sess = by_sid.setdefault(sid, sess_bucket(sid))
        sess["timeline"].setdefault(_turn_key, turn)

    daily = []
    for iso in sorted(by_day.keys()):
        d = by_day[iso]
        daily.append({
            "iso": iso, "sessionCount": len(d["_sids"]), "input": d["input"], "output": d["output"],
            "cache": d["cache"], "cost": round(d["cost"], 4), "toolCalls": d["toolCalls"],
            "failures": d["failures"], "skillHits": dict(d["skillHits"]),
        })

    sessions = []
    for sid, s in by_sid.items():
        if s["first_ts"] is None:
            continue
        duration = int((s["last_ts"] or s["first_ts"]) - s["first_ts"])
        model = max(s["models"].items(), key=lambda kv: kv[1])[0] if s["models"] else None
        timeline_sorted = sorted(s["timeline"].values(), key=lambda t: str(t.get("turn") or ""))
        for idx, t in enumerate(timeline_sorted, start=1):
            t["turn"] = idx
        sessions.append({
            "id": sid, "date": s["date"], "agent": ", ".join(sorted(s["agents"])) or "main",
            "turns": len(s["turns"]) or len(timeline_sorted), "toolCalls": s["toolCalls"],
            "tokens": s["tokens"], "cost": round(s["cost"], 4), "duration": duration,
            "model": model, "status": s["status"], "timeline": timeline_sorted,
        })
    sessions.sort(key=lambda s: s["date"] or "", reverse=True)
    return daily, sessions


def build_model_costs(events: list[dict[str, Any]]) -> list[dict[str, Any]]:
    totals: dict[str, float] = defaultdict(float)
    for rec in events:
        if rec.get("event") != "usage":
            continue
        model = rec.get("model")
        cost = rec.get("cost_usd")
        if model and isinstance(cost, (int, float)):
            totals[str(model)] += float(cost)
    rows = [{"name": name, "cost": round(cost, 4)} for name, cost in totals.items()]
    rows.sort(key=lambda r: r["cost"], reverse=True)
    return rows


def build_unpriced_models(events: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Aggregate the models that "matched nothing in the price table" (D4: `emitter.is_unpriced(model)` is True).

    Only **counts**, never recomputes: `cost_usd` was already written into the event at hook time, and this function does not (and should not) go back and
    recompute historical events at the new price (D3: overrides apply only to new events). The check reuses emitter
    and does not reimplement model-name matching in this file, to avoid diverging from the hook-time definition.

    A usage event whose model name is missing/empty cannot be attributed to a model and is skipped without being counted.
    """
    if em is None:
        return []
    counts: dict[str, int] = defaultdict(int)
    for rec in events:
        if rec.get("event") != "usage":
            continue
        model = rec.get("model")
        if not model or not str(model).strip():
            continue
        name = str(model)
        try:
            if em.is_unpriced(name):
                counts[name] += 1
        except Exception:
            continue
    rows = [{"name": name, "usageEvents": count} for name, count in counts.items()]
    # Sort by (-event count, name): avoids dashboard order jitter, so two generated snapshots can be compared byte for byte.
    rows.sort(key=lambda r: (-r["usageEvents"], r["name"]))
    return rows


def build_failures(events: list[dict[str, Any]]) -> list[dict[str, Any]]:
    agg: dict[tuple[str, str], dict[str, Any]] = {}
    for rec in events:
        if rec.get("event") != "tool":
            continue
        tool_details = rec.get("tool_details") or {}
        raw_response = tool_details.get("raw_response") if isinstance(tool_details, dict) else None
        if not tool_call_failed(raw_response):
            continue
        tool = str(rec.get("tool") or "unknown")
        code = str(raw_response.get("tool_error_code") or raw_response.get("exitCode") or "error")
        key = (tool, code)
        row = agg.setdefault(key, {"tool": tool, "code": code, "count": 0, "last": None, "_last_ts": 0.0})
        row["count"] += 1
        ts = rec.get("ts")
        if isinstance(ts, (int, float)) and ts > row["_last_ts"]:
            row["_last_ts"] = ts
            row["last"] = day_of(ts)
    rows = list(agg.values())
    for row in rows:
        row.pop("_last_ts", None)
    rows.sort(key=lambda r: r["count"], reverse=True)
    return rows


def build_top_slow(events: list[dict[str, Any]], limit: int | None = None) -> list[dict[str, Any]]:
    """Take the N slowest tool events, sorted by ms descending.

    Read-only: it does not modify events and does not feed any field of dashboard-data.json; the caller just
    prints the result. The fallback for `ms` matches build_daily_and_sessions (missing or
    non-numeric counts as 0); otherwise the same log would give two contradictory views of tool latency.
    """
    if not isinstance(limit, int) or limit <= 0:
        return []
    rows: list[dict[str, Any]] = []
    for rec in events:
        if rec.get("event") != "tool":
            continue
        rows.append({
            "tool": str(rec.get("tool") or "unknown"),
            "ms": rec.get("ms") if isinstance(rec.get("ms"), (int, float)) else 0,
        })
    rows.sort(key=lambda r: r["ms"], reverse=True)
    return rows[:limit]


def format_top_slow(rows: list[dict[str, Any]]) -> str:
    """Render the top-slow result as terminal text; return an empty string when there are no rows to show (the caller decides
    whether to print, so an empty header is not printed when there are no tool events at all)."""
    if not rows:
        return ""
    width = max(len(str(r["tool"])) for r in rows)
    lines = [f"top-slow {len(rows)} tool calls (by ms):"]
    for idx, row in enumerate(rows, start=1):
        lines.append(f"  {idx}. {str(row['tool']):<{width}}  {row['ms']}ms")
    return "\n".join(lines)


def build_skills(state: dict[str, Any]) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    totals: dict[str, int] = defaultdict(int)
    never_used: dict[str, dict[str, Any]] = {}
    for sid, sess in state.items():
        if sid.startswith("_") or not isinstance(sess, dict):
            continue
        for name, rec in (sess.get("skills") or {}).items():
            if not isinstance(rec, dict):
                continue
            totals[name] += int(rec.get("count") or 0)
        for name, rec in (sess.get("rules") or {}).items():
            if not isinstance(rec, dict) or int(rec.get("count") or 0) > 0:
                continue
            never_used[name] = {"name": name, "reason": "no_paths", "detail": "never hit by path inference or an active rule"}
    for name, count in totals.items():
        if count == 0:
            never_used.setdefault(name, {"name": name, "reason": "no_paths", "detail": "found by the static scan, but never hit by any tool call"})
    skill_rows = [{"name": name, "count": count} for name, count in totals.items() if count > 0]
    skill_rows.sort(key=lambda r: r["count"], reverse=True)
    return skill_rows, sorted(never_used.values(), key=lambda r: r["name"])



# "team-lead" is the mailbox name of the lead/orchestrator session itself in CodeBuddy's native team
# infrastructure; semantically it is main (core/agent_identity.py::normalize_role_name groups it
# with "main"). It is not a real sub-agent and must not appear among the "dispatch targets".
_DISPATCH_EXCLUDE_AGENTS = {"main", "team-lead"}


def build_dispatch(state: dict[str, Any]) -> list[dict[str, Any]]:
    totals: dict[str, int] = defaultdict(int)
    for sid, sess in state.items():
        if sid.startswith("_") or not isinstance(sess, dict):
            continue
        for entry in sess.get("agent_history") or []:
            if not isinstance(entry, dict):
                continue
            evidence = str(entry.get("evidence") or "")
            agent = entry.get("agent")
            if not agent or agent in _DISPATCH_EXCLUDE_AGENTS:
                continue
            # Count only the evidence that really represents a "new dispatch": a dispatch@ triggered directly by a tool call,
            # or a "who main dispatched to" confirmed independently by the inbox scan (inbox@dispatch:*).
            # Exclude inbox@report:* and inbox@handoff:*: those are sub-agent reports/handoffs,
            # not new dispatches initiated by main, and counting them would inflate the dispatch count (one real
            # dispatch often triggers dispatch@ first and then echoes once more in the inbox as the agent's own report).
            is_dispatch = evidence.startswith("dispatch@") or evidence.startswith("inbox@dispatch:")
            if is_dispatch:
                totals[str(agent)] += 1
    rows = [{"agent": agent, "count": count} for agent, count in totals.items()]
    rows.sort(key=lambda r: r["count"], reverse=True)
    return rows


def build_auto_dispatch_stats(project_root: Path) -> dict[str, int]:
    log_path = project_root / ".codebuddy" / "hooks" / "logs" / "auto-dispatch.log"
    stats = {"auto_dispatch": 0, "fallback_to_main": 0, "passthrough": 0}
    if not log_path.is_file():
        return stats
    with log_path.open("r", encoding="utf-8") as fp:
        for line in fp:
            line = line.strip()
            if not line.startswith("{"):
                continue
            try:
                rec = json.loads(line)
            except Exception:
                continue
            decision = str(rec.get("decision") or "")
            if decision == "auto_dispatch":
                stats["auto_dispatch"] += 1
            elif decision == "fallback_to_main":
                stats["fallback_to_main"] += 1
            elif decision in {"passthrough"}:
                stats["passthrough"] += 1
    return stats


def build_cost_by_task_slug(events: list[dict[str, Any]]) -> dict[str, float]:
    """Sum the cost_usd of usage/stop events by task_slug. workflow-state.json itself does not know the cost,
    so this is the only place that ties a devflow run to its real spend (it requires emitter to have attached task_slug to the events;
    see the devflow wiring in core/runtime.py)."""
    totals: dict[str, float] = defaultdict(float)
    for rec in events:
        if rec.get("event") not in {"usage", "stop"}:
            continue
        task_slug = rec.get("task_slug")
        cost = rec.get("cost_usd")
        if task_slug and isinstance(cost, (int, float)):
            totals[str(task_slug)] += float(cost)
    return dict(totals)


def build_devflow_runs(project_root: Path, cost_by_slug: dict[str, float] | None = None) -> list[dict[str, Any]]:
    artifacts_root = project_root / "artifacts"
    runs: list[dict[str, Any]] = []
    cost_by_slug = cost_by_slug or {}
    if not artifacts_root.is_dir():
        return runs
    for child in sorted(artifacts_root.iterdir()):
        state_path = child / "workflow-state.json"
        raw = dv.read_workflow_state(str(state_path))
        if not isinstance(raw, dict) or not isinstance(raw.get("stages"), dict):
            continue
        snap = dv.stage_snapshot(raw)
        size_class = str(snap.get("size_class") or "medium")
        # The workflow-state.json of medium/large also carries a SOLO key (always written by the template,
        # with its status stuck at "pending" or "skipped" and never actually executed). Do not just check whether the key exists;
        # check whether the SOLO stage really ran, otherwise every medium/large task is misjudged as the
        # solo path and the stage view drops TASK-01/02/03/CODE-REVIEW/TASK-04.
        solo_info = snap["stages"].get("SOLO")
        solo_status = str(solo_info.get("status") or "") if isinstance(solo_info, dict) else ""
        solo_actually_ran = solo_status not in {"", "pending", "skipped"}
        is_solo = size_class == "small" or (size_class not in {"small", "medium", "large"} and solo_actually_ran)
        if snap.get("schema_version") == "2.0":
            order = PORTABLE_SOLO_ORDER if is_solo else PORTABLE_ORDER
        else:
            order = CLASSIC_SOLO_ORDER if is_solo else CLASSIC_ORDER
        stages_out = []
        total_cost = cost_by_slug.get(child.name, 0.0)
        run_start = None
        run_end = None
        overall = "completed"
        for key in order:
            info = snap["stages"].get(key)
            if info is None:
                # PHASE-0 never appears in stages{} in either schema (it completes implicitly:
                # once workflow-state.json exists, Phase 0 has already finished),
                # so "no entry" must not fall back to pending, which would show a completed stage wrongly.
                info = {"status": "completed", "retry_count": 0, "executor": None} if key == "PHASE-0" \
                    else {"status": "pending", "retry_count": 0, "executor": None}
            label, name = STAGE_META.get(key, (key[:4], key))
            status = str(info.get("status") or "pending")
            retry_count = int(info.get("retry_count") or 0)
            raw_stage = raw.get("stages", {}).get(key) if isinstance(raw.get("stages"), dict) else {}
            duration = 0
            if isinstance(raw_stage, dict):
                started = raw_stage.get("started_at")
                completed = raw_stage.get("completed_at")
                if isinstance(started, str) and isinstance(completed, str):
                    try:
                        from datetime import datetime
                        t0 = datetime.fromisoformat(started.replace("Z", "+00:00"))
                        t1 = datetime.fromisoformat(completed.replace("Z", "+00:00"))
                        duration = max(0, int((t1 - t0).total_seconds()))
                        if run_start is None or t0 < run_start:
                            run_start = t0
                        if run_end is None or t1 > run_end:
                            run_end = t1
                    except Exception:
                        duration = 0
            if status == "failed":
                overall = "paused"
            elif status == "in_progress" and overall != "paused":
                overall = "running"
            stages_out.append({
                "key": key, "label": label, "name": name,
                "exec": info.get("executor") or "-", "status": status,
                "retry_count": retry_count, "duration": duration,
            })
        # A run counts as "completed" only when every stage is completed or skipped; a run stopped between two stages (waiting for approval,
        # the next stage not yet dispatched) is still in progress and must not show as completed just because nothing is in_progress.
        if overall == "completed" and any(
            stage["status"] not in {"completed", "skipped"} for stage in stages_out
        ):
            overall = "running"
        # Compute the total duration from the real start-to-end span (not by summing per-stage durations): stages may
        # overlap (for example TASK-05's started_at is earlier than SOLO's completed_at), and summing would
        # count the overlap twice, inflating the run time above what the source data itself reflects.
        total_duration = int((run_end - run_start).total_seconds()) if run_start and run_end else 0
        runs.append({
            "slug": child.name, "size": size_class, "stages": stages_out,
            "cost": round(total_cost, 4), "duration": total_duration, "overall": overall,
        })
    runs.sort(key=lambda r: r["slug"], reverse=True)
    return runs


def resolve_input_paths(
    skill_root: Path,
    metrics_path: str | None = None,
    state_path: str | None = None,
) -> tuple[Path, Path]:
    """Resolve the paths actually read for metrics.ndjson and .state.json.

    When either argument is None, fall back to the default path under ``<skill_root>/logs/``, so that with no arguments
    behavior is exactly the same as the old version (backward compatible; existing dashboard data sources keep working).

    When not None, take the absolute path of the user-given path (``~`` expansion supported), so the dashboard can aggregate data from a non-default
    location (such as the log directory of another session/project).
    """
    default_metrics = skill_root / "logs" / "metrics.ndjson"
    default_state = skill_root / "logs" / ".state.json"
    if metrics_path:
        metrics = Path(metrics_path).expanduser().absolute()
    else:
        metrics = default_metrics
    if state_path:
        state = Path(state_path).expanduser().absolute()
    else:
        state = default_state
    return metrics, state


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--project-root", default=".", help="devflow project root (containing .codebuddy/ and artifacts/)")
    parser.add_argument("--out", default=None, help="output path; defaults to <skill_root>/scripts/dashboard/dashboard-data.json")
    parser.add_argument("--metrics-path", default=None, help="override the read path of metrics.ndjson (default <skill_root>/logs/metrics.ndjson; ~ expansion supported)")
    parser.add_argument("--state-path", default=None, help="override the read path of .state.json (default <skill_root>/logs/.state.json; ~ expansion supported)")
    parser.add_argument("--top-slow", type=int, default=None, help="additionally print the N slowest tool events (tool name + latency in ms) to the terminal; off by default; print only, never written to dashboard-data.json")
    args = parser.parse_args()

    project_root = Path(args.project_root).expanduser().resolve()
    skill_root = SCRIPTS_DIR.parent
    log_path, state_path = resolve_input_paths(skill_root, args.metrics_path, args.state_path)

    # The price table is lru_cached: this script may stay resident for a long time (paired with a file watcher), and unit tests also call
    # main() several times in the same process, so clear the cache first each time to make changes to the override file take effect immediately.
    if em is not None:
        try:
            em.clear_price_cache()
        except Exception:
            pass

    events = read_ndjson(log_path)
    state = safe_load_json(state_path) or {}
    if not isinstance(state, dict):
        state = {}

    daily, sessions = build_daily_and_sessions(events)
    model_costs = build_model_costs(events)
    unpriced = build_unpriced_models(events)
    failures = build_failures(events)
    skills, never_used = build_skills(state)
    dispatch = build_dispatch(state)
    auto_dispatch_stats = build_auto_dispatch_stats(project_root)
    cost_by_slug = build_cost_by_task_slug(events)
    devflow_runs = build_devflow_runs(project_root, cost_by_slug)

    from datetime import datetime, timezone
    out_data = {
        "generated_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "source": {
            "metrics_ndjson": str(log_path), "state_json": str(state_path),
            "project_root": str(project_root), "event_count": len(events),
        },
        "daily": daily, "sessions": sessions, "modelCosts": model_costs, "unpricedModels": unpriced,
        "failures": failures,
        "skills": skills, "neverUsed": never_used, "dispatch": dispatch,
        "autoDispatchStats": auto_dispatch_stats, "devflowRuns": devflow_runs,
    }

    out_path = Path(args.out).expanduser().resolve() if args.out else (SCRIPTS_DIR / "dashboard" / "dashboard-data.json")
    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_text(json.dumps(out_data, ensure_ascii=False, indent=2), encoding="utf-8")
    print(f"wrote {out_path} ({len(events)} events, {len(sessions)} sessions, {len(devflow_runs)} devflow runs)")
    # top-slow comes after the original output, so that without the flag the terminal output and JSON behavior stay exactly unchanged.
    top_slow_block = format_top_slow(build_top_slow(events, args.top_slow))
    if top_slow_block:
        print(top_slow_block)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
