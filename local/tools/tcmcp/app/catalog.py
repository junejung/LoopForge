"""Product → tool catalog. Single source of truth for UI, preview, and zip."""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any, Literal

from app.regions import public_regions

ParamType = Literal["string", "integer", "array"]
EnumFrom = Literal[
    "targets",
    "topics",
    "redis",
    "cdb",
    "tdsqlc",
    "tke",
    "cos",
]


@dataclass(frozen=True)
class Param:
    name: str
    type: ParamType
    description: str
    required: bool = False
    enum: tuple[str, ...] | None = None
    enum_from: EnumFrom | None = None
    default: Any = None
    items_type: str | None = None


@dataclass(frozen=True)
class ToolSpec:
    name: str
    product: str
    description: str
    params: tuple[Param, ...] = ()
    requires_resources: tuple[str, ...] = ()
    requires_products: tuple[str, ...] = ()
    read_only: bool = True


@dataclass(frozen=True)
class ProductSpec:
    id: str
    name: str
    description: str
    color: str


PRODUCTS: tuple[ProductSpec, ...] = (
    ProductSpec("redis", "Redis", "Instance details, slow logs, and parameters (read-only cloud API)", "#e85d4c"),
    ProductSpec("cdb", "CDB", "Cloud Database MySQL metadata, slow SQL, and DBBrain", "#3d8bfd"),
    ProductSpec("tdsqlc", "TDSQL-C", "CynosDB cluster topology, databases and tables, and DBBrain (Product=cynosdb)", "#2ec27e"),
    ProductSpec("tke", "TKE", "Clusters, nodes, pod logs, add-ons, and log switches (TKEX / TKE)", "#c084fc"),
    ProductSpec("cls", "CLS", "Log search, index fields, and histograms", "#f5a524"),
    ProductSpec("cos", "COS", "Buckets, object listings, and object metadata (read-only; object bodies are not downloaded)", "#00a4ff"),
)

TARGET = Param(
    "target",
    "string",
    "Target environment alias (a key under targets in config)",
    required=True,
    enum_from="targets",
)

RFC_START = Param("startTime", "string", "Start time in RFC3339, for example 2026-08-04T15:00:00+08:00")
RFC_END = Param("endTime", "string", "End time in RFC3339. Defaults to the current time")
LIMIT = Param("limit", "integer", "Number of rows to return; a value above the limit returns an error instead of being silently truncated")


def _dbbrain(prefix: str, catalog_product: str, engine: str, instance_enum: EnumFrom) -> tuple[ToolSpec, ...]:
    inst = Param(
        "instance",
        "string",
        "Alias of a bound instance (instance IDs live in config; the model does not supply them)",
        required=True,
        enum_from=instance_enum,
    )
    engine_note = (
        "The DBBrain Product is fixed to "
        f"{engine} and is not a tool argument."
    )
    return (
        ToolSpec(
            f"{prefix}dbbrain_health_score",
            catalog_product,
            f"Instance health score and deductions. {engine_note}",
            (TARGET, inst, RFC_START, RFC_END),
            requires_resources=(instance_enum,),
        ),
        ToolSpec(
            f"{prefix}dbbrain_diag_events",
            catalog_product,
            f"Diagnostic event history (deadlocks, full table scans, slow SQL, and so on). Only the last 30 days are kept. {engine_note}",
            (
                TARGET,
                inst,
                RFC_START,
                RFC_END,
                Param("limit", "integer", "Number of rows to return; default 20, maximum 50"),
                Param(
                    "severities",
                    "array",
                    "Risk levels: 1 fatal, 2 critical, 3 warning, 4 notice, 5 healthy",
                    items_type="integer",
                ),
            ),
            requires_resources=(instance_enum,),
        ),
        ToolSpec(
            f"{prefix}dbbrain_diag_event_detail",
            catalog_product,
            "Details of one diagnostic event: the problem, its severity, and recommended fixes. eventId comes from diag_events.",
            (
                TARGET,
                inst,
                Param("eventId", "integer", "Event ID", required=True),
            ),
            requires_resources=(instance_enum,),
        ),
        ToolSpec(
            f"{prefix}dbbrain_process_list",
            catalog_product,
            "Current sessions and running SQL, for diagnosing lock waits and long transactions.",
            (
                TARGET,
                inst,
                Param("db", "string", "Filter by database name"),
                Param("user", "string", "Filter by account"),
                Param("host", "string", "Filter by source host"),
                Param("minSeconds", "integer", "Only sessions running longer than this many seconds"),
                Param("limit", "integer", "Number of rows to return; default 100, maximum 100"),
            ),
            requires_resources=(instance_enum,),
        ),
        ToolSpec(
            f"{prefix}dbbrain_slow_top_sqls",
            catalog_product,
            "Slow queries ranked and aggregated by SQL template. The time window must not exceed 7 days.",
            (
                TARGET,
                inst,
                Param("startTime", "string", "Start time in RFC3339. The interval must not exceed 7 days", required=True),
                Param("endTime", "string", "End time in RFC3339", required=True),
                Param("limit", "integer", "Number of rows to return; default 20, maximum 100"),
                Param(
                    "sortBy",
                    "string",
                    "Sort field; default QueryTime",
                    enum=("QueryTime", "ExecTimes", "RowsSent", "LockTime", "RowsExamined"),
                    default="QueryTime",
                ),
            ),
            requires_resources=(instance_enum,),
        ),
        ToolSpec(
            f"{prefix}dbbrain_sql_advice",
            catalog_product,
            "Index recommendations and estimated benefit for one SQL statement. The SQL is not executed.",
            (
                TARGET,
                inst,
                Param("sql", "string", "SQL to analyze", required=True),
                Param("schema", "string", "Database name"),
            ),
            requires_resources=(instance_enum,),
        ),
    )


TOOLS: tuple[ToolSpec, ...] = (
    ToolSpec(
        "ping",
        "common",
        "Connectivity self-check. Returns the service version and the configured products and resource aliases; it does not call any backend.",
        (TARGET,),
        requires_resources=(),
    ),
    # --- Redis ---
    ToolSpec(
        "redis_instance_detail",
        "redis",
        "Specification, status, network, and version of a bound Redis instance (DescribeInstances, filtered by InstanceId).",
        (
            TARGET,
            Param("instance", "string", "Instance alias", required=True, enum_from="redis"),
        ),
        requires_resources=("redis",),
    ),
    ToolSpec(
        "redis_slow_logs",
        "redis",
        "Redis slow log entries (DescribeSlowLog). The instance ID comes from config.",
        (
            TARGET,
            Param("instance", "string", "Instance alias", required=True, enum_from="redis"),
            RFC_START,
            RFC_END,
            LIMIT,
        ),
        requires_resources=("redis",),
    ),
    ToolSpec(
        "redis_params",
        "redis",
        "Current instance parameters (DescribeInstanceParams).",
        (
            TARGET,
            Param("instance", "string", "Instance alias", required=True, enum_from="redis"),
        ),
        requires_resources=("redis",),
    ),
    # --- CDB ---
    ToolSpec(
        "cdb_instance_detail",
        "cdb",
        "CDB instance specification, status, private address, and version. The instance ID comes from config.",
        (
            TARGET,
            Param("instance", "string", "Instance alias", required=True, enum_from="cdb"),
        ),
        requires_resources=("cdb",),
    ),
    ToolSpec(
        "cdb_list_databases",
        "cdb",
        "List the database names on a CDB instance (DescribeDatabases).",
        (
            TARGET,
            Param("instance", "string", "Instance alias", required=True, enum_from="cdb"),
        ),
        requires_resources=("cdb",),
    ),
    ToolSpec(
        "cdb_slow_queries",
        "cdb",
        "CDB slow query entries (DescribeSlowLogs).",
        (
            TARGET,
            Param("instance", "string", "Instance alias", required=True, enum_from="cdb"),
            RFC_START,
            RFC_END,
            LIMIT,
        ),
        requires_resources=("cdb",),
    ),
    ToolSpec(
        "cdb_error_logs",
        "cdb",
        "CDB error log (DescribeErrorLog).",
        (
            TARGET,
            Param("instance", "string", "Instance alias", required=True, enum_from="cdb"),
            RFC_START,
            RFC_END,
            LIMIT,
        ),
        requires_resources=("cdb",),
    ),
    *_dbbrain("cdb_", "cdb", "mysql", "cdb"),
    # --- TDSQL-C ---
    ToolSpec(
        "db_cluster_detail",
        "tdsqlc",
        "TDSQL-C cluster topology and specification: version, status, storage, private address, and instance roles. The cluster ID comes from config.",
        (
            TARGET,
            Param("cluster", "string", "Cluster alias", required=True, enum_from="tdsqlc"),
        ),
        requires_resources=("tdsqlc",),
    ),
    ToolSpec(
        "db_list_databases",
        "tdsqlc",
        "List the database names in a TDSQL-C cluster (DescribeClusterDatabases). Uses the cloud API.",
        (
            TARGET,
            Param("cluster", "string", "Cluster alias", required=True, enum_from="tdsqlc"),
        ),
        requires_resources=("tdsqlc",),
    ),
    ToolSpec(
        "db_search_tables",
        "tdsqlc",
        "Fuzzy-search tables by database and table name (SearchClusterTables). Column definitions are not included.",
        (
            TARGET,
            Param("cluster", "string", "Cluster alias", required=True, enum_from="tdsqlc"),
            Param("database", "string", "Database name; omit to search all databases"),
            Param("table", "string", "Table name keyword"),
            Param(
                "tableType",
                "string",
                "Table type; default all",
                enum=("all", "base_table", "view"),
                default="all",
            ),
        ),
        requires_resources=("tdsqlc",),
    ),
    ToolSpec(
        "tdsqlc_slow_queries",
        "tdsqlc",
        "Raw slow SQL entries (DescribeInstanceSlowQueries). The instance ID comes from config.",
        (
            TARGET,
            Param("cluster", "string", "Cluster alias", required=True, enum_from="tdsqlc"),
            RFC_START,
            RFC_END,
            LIMIT,
            Param("sqlText", "string", "Filter by SQL text"),
        ),
        requires_resources=("tdsqlc",),
    ),
    ToolSpec(
        "tdsqlc_error_logs",
        "tdsqlc",
        "Instance error log (DescribeInstanceErrorLogs).",
        (
            TARGET,
            Param("cluster", "string", "Cluster alias", required=True, enum_from="tdsqlc"),
            RFC_START,
            RFC_END,
            LIMIT,
        ),
        requires_resources=("tdsqlc",),
    ),
    ToolSpec(
        "dbbrain_top_space_tables",
        "tdsqlc",
        "Tables that use the most space. The DBBrain Product is fixed to cynosdb.",
        (
            TARGET,
            Param("instance", "string", "Cluster/instance alias", required=True, enum_from="tdsqlc"),
            Param("limit", "integer", "Number of rows to return; default 20, maximum 100"),
            Param(
                "sortBy",
                "string",
                "Sort field",
                enum=("TotalLength", "DataLength", "IndexLength", "DataFree", "FragRatio", "TableRows"),
                default="TotalLength",
            ),
        ),
        requires_resources=("tdsqlc",),
    ),
    ToolSpec(
        "dbbrain_slow_log_time_series",
        "tdsqlc",
        "Slow log count over time (the interval must not exceed 7 days). Product=cynosdb.",
        (
            TARGET,
            Param("instance", "string", "Cluster/instance alias", required=True, enum_from="tdsqlc"),
            Param("startTime", "string", "Start time in RFC3339", required=True),
            Param("endTime", "string", "End time in RFC3339", required=True),
        ),
        requires_resources=("tdsqlc",),
    ),
    *_dbbrain("", "tdsqlc", "cynosdb", "tdsqlc"),
    # --- TKE ---
    ToolSpec(
        "tke_cluster_detail",
        "tke",
        "Status, version, network, and node summary of a bound TKE cluster. The cluster ID comes from config.",
        (
            TARGET,
            Param("cluster", "string", "Cluster alias", required=True, enum_from="tke"),
        ),
        requires_resources=("tke",),
    ),
    ToolSpec(
        "tke_cluster_status",
        "tke",
        "Cluster run state and node health summary (DescribeClusterStatus).",
        (
            TARGET,
            Param("cluster", "string", "Cluster alias", required=True, enum_from="tke"),
        ),
        requires_resources=("tke",),
    ),
    ToolSpec(
        "tke_list_nodes",
        "tke",
        "List cluster nodes: IP, status, node pool, and whether the node is cordoned (DescribeClusterInstances).",
        (
            TARGET,
            Param("cluster", "string", "Cluster alias", required=True, enum_from="tke"),
            Param("nodePoolId", "string", "Filter by node pool ID; optional"),
            Param("offset", "integer", "Pagination offset; default 0"),
            LIMIT,
        ),
        requires_resources=("tke",),
    ),
    ToolSpec(
        "tke_list_node_pools",
        "tke",
        "List cluster node pools, including native, regular, super, and third-party pools (DescribeNodePools + DescribeClusterNodePools).",
        (
            TARGET,
            Param("cluster", "string", "Cluster alias", required=True, enum_from="tke"),
        ),
        requires_resources=("tke",),
    ),
    ToolSpec(
        "tke_node_pool_detail",
        "tke",
        "Details of one node pool. Regular pools use DescribeClusterNodePoolDetail; native pools use DescribeNodePools.",
        (
            TARGET,
            Param("cluster", "string", "Cluster alias", required=True, enum_from="tke"),
            Param("nodePoolId", "string", "Node pool ID, for example np-xxxx", required=True),
        ),
        requires_resources=("tke",),
    ),
    ToolSpec(
        "tke_list_addons",
        "tke",
        "List the add-ons installed in the cluster, with their versions and status (DescribeAddon).",
        (
            TARGET,
            Param("cluster", "string", "Cluster alias", required=True, enum_from="tke"),
            Param("addon", "string", "Add-on name; omit to return all add-ons"),
        ),
        requires_resources=("tke",),
    ),
    ToolSpec(
        "tke_endpoint_status",
        "tke",
        "Whether the cluster apiserver private/public endpoints are enabled (DescribeClusterEndpointStatus). Does not return a kubeconfig.",
        (
            TARGET,
            Param("cluster", "string", "Cluster alias", required=True, enum_from="tke"),
        ),
        requires_resources=("tke",),
    ),
    ToolSpec(
        "tke_log_switches",
        "tke",
        "Cluster audit / event / log collection switches (DescribeLogSwitches). Pairs with the CLS k8s_audit / k8s_events tools.",
        (
            TARGET,
            Param("cluster", "string", "Cluster alias", required=True, enum_from="tke"),
        ),
        requires_resources=("tke",),
    ),
    ToolSpec(
        "tke_list_pods",
        "tke",
        "List cluster pods (ForwardApplicationRequestV3 GET /api/v1/pods). Use it to find a pod name before reading logs.",
        (
            TARGET,
            Param("cluster", "string", "Cluster alias", required=True, enum_from="tke"),
            Param("namespace", "string", "Namespace; omit to list the whole cluster"),
            Param("labelSelector", "string", "Label selector, for example app=api"),
            LIMIT,
        ),
        requires_resources=("tke",),
    ),
    ToolSpec(
        "tke_pod_logs",
        "tke",
        "Read the most recent logs of a pod's current container (k8s pods/log; live, not CLS).",
        (
            TARGET,
            Param("cluster", "string", "Cluster alias", required=True, enum_from="tke"),
            Param("pod", "string", "Pod name", required=True),
            Param("namespace", "string", "Namespace; default is default"),
            Param("container", "string", "Container name, required for multi-container pods"),
            Param("tailLines", "integer", "Number of most recent lines; default 200, maximum 500"),
            Param("previous", "string", "true reads the logs of the previous (crashed) container", enum=("true", "false"), default="false"),
        ),
        requires_resources=("tke",),
    ),
    # --- CLS ---
    ToolSpec(
        "cls_search_log",
        "cls",
        "Search CLS logs (SearchLog) using CQL syntax. Pass the topic alias, not the UUID.",
        (
            TARGET,
            Param("query", "string", "CQL query; use * to match everything", required=True),
            Param("topic", "string", "Log topic alias", required=True, enum_from="topics"),
            RFC_START,
            RFC_END,
            Param("limit", "integer", "Number of rows to return; default 100, maximum 1000"),
            Param("sort", "string", "Sort order by time", enum=("asc", "desc"), default="desc"),
        ),
        requires_resources=("cls",),
    ),
    ToolSpec(
        "cls_list_topics",
        "cls",
        "List the log topic aliases bound to this environment and the UUIDs they map to in config.",
        (TARGET,),
        requires_resources=("cls",),
    ),
    ToolSpec(
        "cls_index_fields",
        "cls",
        "List the indexed fields of a log topic and their types. Check this before writing a query.",
        (
            TARGET,
            Param("topic", "string", "Log topic alias", required=True, enum_from="topics"),
        ),
        requires_resources=("cls",),
    ),
    ToolSpec(
        "cls_histogram",
        "cls",
        "Count matching rows per time bucket (DescribeLogHistogram). Look at the distribution first, then drill down.",
        (
            TARGET,
            Param("query", "string", "CQL query; use * to match everything", required=True),
            Param("topic", "string", "Log topic alias", required=True, enum_from="topics"),
            RFC_START,
            RFC_END,
            Param("interval", "string", "Bucket interval, for example 30s / 5m / 1h", default="5m"),
        ),
        requires_resources=("cls",),
    ),
    ToolSpec(
        "container_logs",
        "cls",
        "Search historical stdout collected into CLS, by container. For live logs of a running pod use tke_pod_logs. Requires TKE to be enabled as well.",
        (
            TARGET,
            Param("workload", "string", "Workload / container name"),
            Param("pod", "string", "Exact pod name"),
            Param("query", "string", "Additional CQL condition, for example level:error"),
            RFC_START,
            RFC_END,
            LIMIT,
        ),
        requires_resources=("cls",),
        requires_products=("tke",),
    ),
    ToolSpec(
        "k8s_events",
        "cls",
        "Search the bound k8s events topic (alias events; unavailable if not bound).",
        (
            TARGET,
            Param("query", "string", "Additional CQL condition"),
            RFC_START,
            RFC_END,
            LIMIT,
        ),
        requires_resources=("cls",),
        requires_products=("tke",),
    ),
    ToolSpec(
        "k8s_audit",
        "cls",
        "Search kube-apiserver audit logs (alias audit; unavailable if not bound).",
        (
            TARGET,
            Param("query", "string", "For example verb:update AND objectRef.resource:deployments"),
            RFC_START,
            RFC_END,
            LIMIT,
        ),
        requires_resources=("cls",),
        requires_products=("tke",),
    ),
    # --- COS ---
    ToolSpec(
        "cos_bucket_detail",
        "cos",
        "Check that a bound COS bucket exists and that the current identity can access it (HeadBucket).",
        (
            TARGET,
            Param("bucket", "string", "Bucket alias", required=True, enum_from="cos"),
        ),
        requires_resources=("cos",),
    ),
    ToolSpec(
        "cos_list_objects",
        "cos",
        "List objects and common prefixes in a COS bucket (GetBucket/ListObjects) without reading object bodies.",
        (
            TARGET,
            Param("bucket", "string", "Bucket alias", required=True, enum_from="cos"),
            Param("prefix", "string", "Only return object keys that start with this string"),
            Param("delimiter", "string", "Directory delimiter, usually /"),
            Param("marker", "string", "Pagination start; use the nextMarker from the previous response"),
            Param("limit", "integer", "Total number of objects and common prefixes to return; default 100, maximum 1000"),
        ),
        requires_resources=("cos",),
    ),
    ToolSpec(
        "cos_object_metadata",
        "cos",
        "Read the response headers and custom metadata of a COS object (HeadObject) without downloading its body.",
        (
            TARGET,
            Param("bucket", "string", "Bucket alias", required=True, enum_from="cos"),
            Param("key", "string", "Object key, for example logs/2026-09-14.json", required=True),
            Param("versionId", "string", "Optional object version ID"),
        ),
        requires_resources=("cos",),
    ),
)


PRODUCT_BY_ID = {p.id: p for p in PRODUCTS}
TOOL_BY_NAME = {t.name: t for t in TOOLS}

TOOL_WARN_THRESHOLD = 15


def tools_for_products(products: list[str]) -> list[ToolSpec]:
    enabled = set(products)
    out: list[ToolSpec] = []
    for tool in TOOLS:
        if tool.product == "common":
            out.append(tool)
            continue
        if tool.product not in enabled:
            continue
        if tool.requires_products and not set(tool.requires_products) <= enabled:
            continue
        out.append(tool)
    return out


def metadata() -> dict[str, Any]:
    by_product: dict[str, list[dict[str, Any]]] = {p.id: [] for p in PRODUCTS}
    by_product["common"] = []
    for tool in TOOLS:
        by_product.setdefault(tool.product, []).append(_tool_public(tool))
    return {
        "name": "Tencent Cloud MCP Initializr",
        "version": "0.1.0",
        "toolWarnThreshold": TOOL_WARN_THRESHOLD,
        "defaults": {
            "name": "demo",
            "target": "prod",
            "region": "ap-guangzhou",
        },
        "products": [
            {
                "id": p.id,
                "name": p.name,
                "description": p.description,
                "color": p.color,
                "tools": by_product.get(p.id, []),
            }
            for p in PRODUCTS
        ],
        "commonTools": by_product["common"],
        "regions": public_regions(),
    }


def _tool_public(tool: ToolSpec) -> dict[str, Any]:
    return {
        "name": tool.name,
        "description": tool.description,
        "product": tool.product,
        "requiresResources": list(tool.requires_resources),
        "requiresProducts": list(tool.requires_products),
        "readOnly": tool.read_only,
        "params": [
            {
                "name": p.name,
                "type": p.type,
                "description": p.description,
                "required": p.required,
                "enum": list(p.enum) if p.enum else None,
                "enumFrom": p.enum_from,
                "default": p.default,
            }
            for p in tool.params
        ],
    }
