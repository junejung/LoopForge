"""ndjson emitter layer.

Only the core fields that are actually needed are emitted:
- common: data_source
- tool: event, sid, ts, agent, tool, ms, skill, rule, transcript_path
- usage: event, sid, ts, agent, tool, tokens, model, cost_usd, transcript_path
- start: event, sid, ts, agent
- stop: event, sid, ts, agent, tokens, model, cost_usd, cost_session_usd, transcript_path
- error: event, sid, ts, phase, error

Legacy x_* extension fields, the stop skill/rule summary, the schema version number, etc. are no longer generated.

The price table behind `cost_usd` is the field-level merge of the built-in `config/pricing.json` and the user override file (by default
`<project_root>/.codebuddy/agent-observability/pricing.overrides.json`, with the path changeable via
`AOBS_PRICING_OVERRIDES_PATH`); see `load_prices()`.
"""
from __future__ import annotations

import json
import os
import time
from functools import lru_cache
from pathlib import Path
from typing import Any

from . import cls_sink
from . import state as st

DEFAULT_PRICES_PATH = Path(__file__).resolve().parents[2] / "config" / "pricing.json"
DEFAULT_DATA_SOURCE = "codebuddy-cli"


def _default_overrides_path() -> Path | None:
    """Default location of the user pricing override file: `<project_root>/.codebuddy/agent-observability/pricing.overrides.json`.

    Deliberately placed **outside** the `skills/` tree: `scripts/build-classic-hosts.py` syncs the whole
    `.codebuddy/skills` tree, so a file inside it would (a) cause `--check` drift on every change and (b) copy the user's
    custom prices into the `.claude`/`.cursor` host bundles; outside the tree it is neither synced nor
    overwritten by later updates to `config/pricing.json`.
    """
    try:
        project_root = Path(__file__).resolve().parents[5]
    except IndexError:
        return None
    return project_root / ".codebuddy" / "agent-observability" / "pricing.overrides.json"


# None means "the project root could not be determined", which is equivalent to "no override file" (pure built-in price table).
DEFAULT_OVERRIDES_PATH: Path | None = _default_overrides_path()


def get_log_path(base_dir: Path) -> Path:
    """Return the metrics log path and make sure the directory exists."""
    log_dir = base_dir / "logs"
    log_dir.mkdir(parents=True, exist_ok=True)
    return log_dir / "metrics.ndjson"


def _first_record_ts(log_path: Path, sid: str) -> float | None:
    """Find the earliest ts of a session in metrics.ndjson.

    The state keeps only the most recent few sessions; long flows or historical sessions may be pruned and rebuilt,
    so `started_at` cannot be the sole authority. The first ts in the log is closer to
    the real start of the session/workflow.
    """
    if not sid or not log_path.exists():
        return None
    first_ts: float | None = None
    try:
        with log_path.open("r", encoding="utf-8") as fp:
            for line in fp:
                if not line.strip().startswith("{"):
                    continue
                try:
                    rec = json.loads(line)
                except Exception:
                    continue
                if rec.get("sid") != sid:
                    continue
                try:
                    ts = float(rec.get("ts"))
                except Exception:
                    continue
                if first_ts is None or ts < first_ts:
                    first_ts = ts
    except Exception:
        return None
    return first_ts


def _inject_session_duration(record: dict[str, Any], log_path: Path) -> None:
    """Read the session started_at from the state file, compute session_duration_sec, and inject it into the record.
    Also scan metrics.ndjson to accumulate the session-level token totals."""
    sid = record.get("sid")
    if not sid or "session_duration_sec" in record:
        return
    try:
        now = float(record.get("ts") or time.time())
        started_candidates: list[float] = []
        state_path = log_path.parent / ".state.json"
        state = st.load_state(state_path)
        sess = state.get(sid)
        if isinstance(sess, dict):
            try:
                state_started_at = float(sess.get("started_at") or 0)
            except Exception:
                state_started_at = 0.0
            if state_started_at > 0:
                started_candidates.append(state_started_at)
        log_started_at = _first_record_ts(log_path, str(sid))
        if log_started_at is not None and log_started_at > 0:
            started_candidates.append(log_started_at)
        if not started_candidates:
            started_candidates.append(now)
        started_at = min(started_candidates)
        record["session_duration_sec"] = round(max(0.0, now - started_at), 3)
    except Exception:
        return

    # Accumulate session-level tokens (scan the tail of metrics.ndjson)
    try:
        total_input = 0
        total_output = 0
        total_cache = 0
        if log_path.exists():
            with log_path.open("r", encoding="utf-8") as fp:
                for line in fp:
                    if not line.strip().startswith("{"):
                        continue
                    try:
                        rec = json.loads(line)
                    except Exception:
                        continue
                    if rec.get("sid") != sid or rec.get("event") != "usage":
                        continue
                    tokens = rec.get("tokens")
                    if not isinstance(tokens, dict):
                        continue
                    total_input += int(tokens.get("input") or 0)
                    total_output += int(tokens.get("output") or 0)
                    total_cache += int(tokens.get("cache_read") or 0)
        record["session_total_tokens"] = total_input + total_output
        record["session_input_tokens"] = total_input
        record["session_output_tokens"] = total_output
        record["session_cache_tokens"] = total_cache
    except Exception:
        return


def emit(log_path: Path, record: dict[str, Any]) -> None:
    """Append one record to the ndjson log."""
    record.setdefault("data_source", DEFAULT_DATA_SOURCE)
    record.setdefault("ts", time.time())
    _inject_session_duration(record, log_path)
    with log_path.open("a", encoding="utf-8") as fp:
        fp.write(json.dumps(record, ensure_ascii=False) + "\n")
    try:
        cls_sink.mirror_record(record)
    except Exception:
        return


def build_tool_event(
    sid: str,
    tool: str | None,
    duration_ms: int | None,
    active_agent: str | None = None,
    transcript_path: str | None = None,
    turn_id: str | None = None,
    task_slug: str | None = None,
    stage: str | None = None,
    pt_id: str | None = None,
) -> dict[str, Any]:
    """Build a tool event record containing only the call info and latency.

    `task_slug` / `stage` / `pt_id` appear only when a devflow run is detected (see
    `core/devflow.py`); non-devflow projects are unaffected.
    """
    record = {
        "event": "tool",
        "sid": sid,
        "agent": active_agent or "main",
        "tool": tool,
        "ms": duration_ms,
    }
    if transcript_path:
        record["transcript_path"] = transcript_path
    if turn_id:
        record["turn_id"] = turn_id
    if task_slug:
        record["task_slug"] = task_slug
    if stage:
        record["stage"] = stage
    if pt_id:
        record["pt_id"] = pt_id
    return record


def build_usage_event(
    sid: str,
    tool: str | None,
    tokens: dict[str, Any],
    active_agent: str | None = None,
    model: str | None = None,
    cost_usd: float | None = None,
    transcript_path: str | None = None,
    source_offset: int | None = None,
    turn_id: str | None = None,
    message_id: str | None = None,
    task_slug: str | None = None,
    stage: str | None = None,
) -> dict[str, Any]:
    """Build an LLM usage event record."""
    record: dict[str, Any] = {
        "event": "usage",
        "sid": sid,
        "agent": active_agent or "main",
        "tool": tool,
        "tokens": tokens,
    }
    if model:
        record["model"] = model
    if cost_usd is not None:
        record["cost_usd"] = cost_usd
    if transcript_path:
        record["transcript_path"] = transcript_path
    if source_offset is not None:
        record["source_offset"] = source_offset
    if turn_id:
        record["turn_id"] = turn_id
    if message_id:
        record["message_id"] = message_id
    if task_slug:
        record["task_slug"] = task_slug
    if stage:
        record["stage"] = stage
    return record


def build_start_event(
    sid: str,
    agent: str | None = None,
) -> dict[str, Any]:
    """Build a minimal start event record.

    When no role is known during initialization, it is always recorded as ``main``.
    """
    return {
        "event": "start",
        "sid": sid,
        "agent": agent or "main",
    }


def build_prompt_submit_event(
    sid: str,
    turn_id: str,
    agent: str | None = None,
    prompt_len: int | None = None,
) -> dict[str, Any]:
    """Build a `user_prompt_submit` event to mark a turn boundary.

    This record lands in metrics.ndjson, and downstream consumers use it to split turns.
    """
    record: dict[str, Any] = {
        "event": "user_prompt_submit",
        "sid": sid,
        "agent": agent or "main",
        "turn_id": turn_id,
    }
    if prompt_len is not None:
        record["prompt_len"] = int(prompt_len)
    return record


def build_stop_event(
    sid: str,
    tokens: dict | None = None,
    model: str | None = None,
    cost_usd: float | None = None,
    cost_session_usd: float | None = None,
    active_agent: str | None = None,
    transcript_path: str | None = None,
    source_offset: int | None = None,
    turn_id: str | None = None,
    message_id: str | None = None,
    task_slug: str | None = None,
    stage: str | None = None,
) -> dict[str, Any]:
    """Build a minimal stop event record."""
    record: dict[str, Any] = {
        "event": "stop",
        "sid": sid,
        "agent": active_agent or "main",
    }
    if tokens:
        record["tokens"] = tokens
    if model:
        record["model"] = model
    if cost_usd is not None:
        record["cost_usd"] = cost_usd
    if cost_session_usd is not None:
        record["cost_session_usd"] = cost_session_usd
    if transcript_path:
        record["transcript_path"] = transcript_path
    if source_offset is not None:
        record["source_offset"] = source_offset
    if turn_id:
        record["turn_id"] = turn_id
    if message_id:
        record["message_id"] = message_id
    if task_slug:
        record["task_slug"] = task_slug
    if stage:
        record["stage"] = stage
    return record


def build_error_event(
    phase: str,
    error: str,
    sid: str | None = None,
) -> dict[str, Any]:
    """Build a minimal error event record."""
    return {
        "event": "error",
        "sid": sid or "",
        "phase": phase,
        "error": error,
    }


def build_stage_transition_event(
    sid: str,
    task_slug: str,
    stage: str,
    status: str | None = None,
    executor: str | None = None,
    retry_count: int = 0,
    review_result: str | None = None,
) -> dict[str, Any]:
    """Build a devflow stage-change event (emitted only when a devflow run is detected and a stage really changed).

    It corresponds to a change in the `status`/`retry_count`/`review_result` of a stage in `workflow-state.json`.
    A rising retry_count or review_result="failed" is the most noteworthy
    signal in devflow (a rework/rejection loop) and is closer to business semantics than the hook's own `error` event.
    """
    record: dict[str, Any] = {
        "event": "stage_transition",
        "sid": sid,
        "task_slug": task_slug,
        "stage": stage,
    }
    if status:
        record["status"] = status
    if executor:
        record["executor"] = executor
    if retry_count:
        record["retry_count"] = int(retry_count)
    if review_result:
        record["review_result"] = review_result
    return record


def resolve_overrides_path() -> Path | None:
    """Return the override file path currently in effect: `AOBS_PRICING_OVERRIDES_PATH` first, otherwise the default path.

    Returning `None` means "load no override" (pure built-in price table). `~` expansion is supported.
    """
    raw = os.environ.get("AOBS_PRICING_OVERRIDES_PATH", "").strip()
    if raw:
        return Path(raw).expanduser()
    return DEFAULT_OVERRIDES_PATH


def _coerce_price_table(data: Any) -> dict[str, dict[str, float]]:
    """Normalize any JSON result into `{model: {field: float}}`, skipping bad data per field/per model.

    The only difference from loading the built-in table: the built-in table raises and degrades as a whole on a non-number, while here bad fields are skipped one by one.
    A mistake in one field of the user's patch file should not discard the other correct overrides, and must never crash the hook.
    """
    if not isinstance(data, dict):
        return {}
    table: dict[str, dict[str, float]] = {}
    for raw_key, raw_value in data.items():
        if not isinstance(raw_value, dict):
            continue
        key = str(raw_key).strip().lower()
        if not key:
            continue
        row: dict[str, float] = {}
        for price_key, price_value in raw_value.items():
            # bool is a subclass of int and float() turns True into 1.0, so treat it as "not a price".
            if price_value is None or isinstance(price_value, bool):
                continue
            try:
                row[str(price_key).strip().lower()] = float(price_value)
            except (TypeError, ValueError):
                continue
        # A model whose fields are all bad is not stored: otherwise `lookup_price` would match it as {},
        # which neither yields a cost nor counts as "unpriced", leaving an unexplainable hole on the dashboard.
        if row:
            table[key] = row
    return table


def load_price_overrides(path: Path | None = None) -> dict[str, dict[str, float]]:
    """Load the user pricing override file; any exception silently degrades to an empty override (pure built-in price table).

    The silence is deliberate: this file is a hand-written, long-lived config and every hook run is a fresh process,
    so raising or printing on a formatting problem would make the whole hook chain unusable.
    """
    try:
        target = path if path is not None else resolve_overrides_path()
        if not target:
            return {}
        with Path(target).expanduser().open("r", encoding="utf-8") as fp:
            data = json.load(fp)
    except Exception:
        return {}
    return _coerce_price_table(data)


def merge_prices(
    base: dict[str, dict[str, float]] | None,
    overrides: dict[str, dict[str, float]] | None,
) -> dict[str, dict[str, float]]:
    """Field-level merge of the price tables: fields written in the override replace the built-in values, and fields not written keep the built-in values.

    Models that do not exist in the built-in table can be added; **removing** built-in models or fields is not supported (merging can only add, never subtract).
    """
    merged: dict[str, dict[str, float]] = {}
    for model, row in (base or {}).items():
        if isinstance(row, dict):
            merged[model] = dict(row)
    for model, patch in (overrides or {}).items():
        if not isinstance(patch, dict):
            continue
        merged.setdefault(model, {}).update(patch)
    return merged


def _load_builtin_prices() -> dict[str, dict[str, float]]:
    """Load the built-in model price config from `config/pricing.json` in one go (without user overrides)."""
    path = os.environ.get("AOBS_PRICES_PATH", "").strip()
    prices_path = Path(path).expanduser() if path else DEFAULT_PRICES_PATH
    try:
        with prices_path.open("r", encoding="utf-8") as fp:
            data = json.load(fp)
    except Exception:
        return {}
    if not isinstance(data, dict):
        return {}
    return {
        str(key).lower(): {price_key: float(price_value) for price_key, price_value in value.items()}
        for key, value in data.items()
        if isinstance(value, dict)
    }


@lru_cache(maxsize=1)
def load_prices() -> dict[str, dict[str, float]]:
    """The merged result (field level) of the built-in price table and the user override file.

    The result is `lru_cache`d: a hook is a short-lived process and should read the disk only once per session; in a long-running process or a unit test,
    after changing the override file/environment variables, call `clear_price_cache()` so the next call reloads.
    """
    return merge_prices(_load_builtin_prices(), load_price_overrides())


def clear_price_cache() -> None:
    """Discard the `load_prices()` cache so the next call rereads the disk and environment variables."""
    load_prices.cache_clear()


def lookup_price(model: str | None) -> dict[str, float] | None:
    """Find the best-matching price config entry for a specific model name."""
    if not model or not isinstance(model, str):
        return None
    normalized = model.lower().strip()
    if not normalized:
        return None
    prices = load_prices()
    if normalized in prices:
        return prices[normalized]
    best_key: str | None = None
    for key in prices:
        if key in normalized and (best_key is None or len(key) > len(best_key)):
            best_key = key
    if best_key is None:
        return None
    return prices[best_key]


def is_unpriced(model: str | None) -> bool:
    """Whether a model matched nothing in the price table (fuzzy matching included).

    The only definition of "unpriced" is `lookup_price(...) is None` (D4): a model matched by fuzzy (longest-substring) matching
    can be costed, so it should not appear in the dashboard's "add a price" hint.
    """
    return lookup_price(model) is None


def estimate_cost(tokens: dict | None, model: str | None) -> dict[str, Any] | None:
    """Estimate the cost of a single usage event from the normalized token totals."""
    if not isinstance(tokens, dict):
        return None
    rates = lookup_price(model)
    if not rates:
        return None

    def _int(key: str) -> int:
        try:
            return int(tokens.get(key) or 0)
        except Exception:
            return 0

    output = _int("output")
    cache_read = _int("cache_read")
    cache_write = _int("cache_creation")
    raw_input = _int("input")
    fresh_input = raw_input - cache_read - cache_write if raw_input and raw_input >= (cache_read + cache_write) else raw_input
    cost = (
        fresh_input * rates.get("input", 0.0)
        + cache_read * rates.get("cache_read", 0.0)
        + cache_write * rates.get("cache_write", 0.0)
        + output * rates.get("output", 0.0)
    ) / 1_000_000.0

    matched_key = None
    normalized = (model or "").lower()
    for key in load_prices():
        if key in normalized and (matched_key is None or len(key) > len(matched_key)):
            matched_key = key
    if matched_key is None and normalized in load_prices():
        matched_key = normalized

    return {
        "usd": round(cost, 6),
        "model_matched": matched_key,
        "rates": rates,
    }


def cost_of(tokens: dict | None, model: str | None) -> float | None:
    """Convenience wrapper that returns only the USD cost value."""
    if not tokens or not model:
        return None
    info = estimate_cost(tokens, model)
    if not info:
        return None
    return info.get("usd")


def sum_session_cost(log_path: Path, sid: str) -> float | None:
    """Best-effort back-computation of the whole session's total cost from the events already emitted."""
    if not log_path.exists() or not sid:
        return None
    total = 0.0
    seen = False
    try:
        with log_path.open("r", encoding="utf-8") as fp:
            for line in fp:
                if not line.strip().startswith("{"):
                    continue
                try:
                    rec = json.loads(line)
                except Exception:
                    continue
                if rec.get("sid") != sid or rec.get("event") not in {"usage", "tool"}:
                    continue
                cost = rec.get("cost_usd")
                if isinstance(cost, (int, float)):
                    total += float(cost)
                    seen = True
    except Exception:
        return None
    return round(total, 6) if seen else None
