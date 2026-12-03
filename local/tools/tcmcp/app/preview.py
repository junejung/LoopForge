"""Materialize MCP tools/list from a Selection. Used by UI and the generated server."""

from __future__ import annotations

from typing import Any

from app.catalog import TOOL_WARN_THRESHOLD, ToolSpec, tools_for_products
from app.models import BoundResources, Selection


def aliases_for(resources: BoundResources, kind: str) -> list[str]:
    if kind == "redis":
        return [r.alias for r in resources.redis if r.alias]
    if kind == "cdb":
        return [r.alias for r in resources.cdb if r.alias]
    if kind == "tdsqlc":
        return [r.alias for r in resources.tdsqlc if r.alias]
    if kind == "tke":
        return [r.alias for r in resources.tke if r.alias]
    if kind == "cos":
        return [r.alias for r in resources.cos if r.alias]
    if kind in ("cls", "topics"):
        out: list[str] = []
        for logset in resources.cls:
            for topic in logset.topics:
                if topic.alias:
                    out.append(topic.alias)
        return out
    return []


def has_resources(resources: BoundResources, kind: str) -> bool:
    return bool(aliases_for(resources, kind))


def tool_ready(tool: ToolSpec, products: list[str], resources: BoundResources) -> tuple[bool, str]:
    if tool.requires_products:
        missing = [p for p in tool.requires_products if p not in products]
        if missing:
            return False, f"Also requires these products to be enabled: {', '.join(missing)}"
    for kind in tool.requires_resources:
        if not has_resources(resources, kind):
            return False, f"No bound {kind} resource; the tool is not registered at generation time"
    if tool.name in ("k8s_events", "k8s_audit"):
        topics = aliases_for(resources, "topics")
        need = "events" if tool.name == "k8s_events" else "audit"
        if need not in topics:
            return False, f"Requires a CLS topic bound with the alias {need}"
    return True, ""


def input_schema(tool: ToolSpec, selection: Selection) -> dict[str, Any]:
    props: dict[str, Any] = {}
    required: list[str] = []
    target_name = selection.project.target or "prod"
    for param in tool.params:
        schema: dict[str, Any] = {"type": param.type, "description": param.description}
        if param.type == "array":
            schema["items"] = {"type": param.items_type or "string"}
        values: list[str] | None = None
        if param.enum:
            values = list(param.enum)
        elif param.enum_from == "targets":
            values = [target_name]
        elif param.enum_from:
            values = aliases_for(selection.resources, param.enum_from)
        if values:
            schema["enum"] = values
        if param.default is not None:
            schema["default"] = param.default
        props[param.name] = schema
        if param.required:
            required.append(param.name)
    out: dict[str, Any] = {"type": "object", "properties": props}
    if required:
        out["required"] = required
    return out


def materialize(selection: Selection) -> dict[str, Any]:
    """Return tools/list-shaped payload plus grouping metadata for the UI."""
    products = list(dict.fromkeys(selection.products))
    disabled = set(selection.disabled_tools)
    candidates = tools_for_products(products)
    tools: list[dict[str, Any]] = []
    skipped: list[dict[str, Any]] = []
    registered: list[str] = []

    for spec in candidates:
        ready, reason = tool_ready(spec, products, selection.resources)
        enabled = spec.name not in disabled
        item = {
            "name": spec.name,
            "description": spec.description,
            "product": spec.product,
            "inputSchema": input_schema(spec, selection),
            "annotations": {"readOnlyHint": spec.read_only},
            "enabled": enabled,
            "ready": ready,
            "skipReason": "" if ready else reason,
        }
        if enabled and ready:
            tools.append(item)
            registered.append(spec.name)
        else:
            skipped.append(item)

    grouped: dict[str, list[dict[str, Any]]] = {}
    for item in tools + skipped:
        grouped.setdefault(item["product"], []).append(item)

    instructions = _instructions(products, registered)
    return {
        "instructions": instructions,
        "tools": tools,
        "skipped": skipped,
        "grouped": grouped,
        "registered": registered,
        "counts": {
            "products": len(products),
            "resources": _resource_count(selection.resources),
            "tools": len(tools),
            "threshold": TOOL_WARN_THRESHOLD,
        },
        "warn": len(tools) > TOOL_WARN_THRESHOLD,
        "warnMessage": (
            f"This will generate {len(tools)} tools; more than {TOOL_WARN_THRESHOLD} makes the model prone to hallucinating."
            "Select fewer products, or turn off rarely used tools on the right."
            if len(tools) > TOOL_WARN_THRESHOLD
            else ""
        ),
    }


def _resource_count(resources: BoundResources) -> int:
    n = (
        len(resources.redis)
        + len(resources.cdb)
        + len(resources.tdsqlc)
        + len(resources.tke)
        + len(resources.cos)
    )
    for logset in resources.cls:
        n += len(logset.topics)
    return n


def _instructions(products: list[str], tools: list[str]) -> str:
    lines = [
        "Tencent Cloud operations MCP (read-only cloud API). Resource IDs are bound in config; tool arguments only use aliases.",
        "Use RFC3339 for time arguments. A limit above the maximum returns an error instead of being silently truncated.",
    ]
    if "tdsqlc" in products:
        lines.append(
            "TDSQL-C: use db_* for databases and tables; use tdsqlc_slow_queries for slow SQL details and "
            "dbbrain_slow_top_sqls for aggregation by SQL template. The DBBrain Product is fixed to cynosdb."
        )
    if "cdb" in products:
        lines.append("CDB: use the cdb_* tools; the DBBrain Product is fixed to mysql.")
    if "cls" in products:
        lines.append("Logs: cls_search_log / cls_histogram; topic must be a bound alias.")
    if "tke" in products:
        lines.append(
            "TKE: use tke_list_pods + tke_pod_logs for current pod logs; "
            "tke_list_nodes / tke_list_addons for nodes and add-ons."
        )
    if "tke" in products and "cls" in products:
        lines.append("Container logs and k8s events come from historical CLS data, not a live tail.")
    if "redis" in products:
        lines.append("Redis uses the read-only cloud API, not the redis-cli data plane.")
    if "cos" in products:
        lines.append("COS only returns buckets, object listings, and object metadata; it does not download object bodies.")
    if tools:
        lines.append("Registered tools: " + ", ".join(tools))
    return "\n".join(lines)
