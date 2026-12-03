# SQL and data change profile rules

1. Value parameters must be parameterized; dynamic table names, column names, and sort fields must use an explicit allowlist, and untrusted input must never be concatenated directly.
2. Check indexes, N+1, unbounded reads, deep pagination, and lock scope against real query patterns; do not use generic thresholds such as "a fixed number of indexes" that are detached from project evidence.
3. Keep transactions as small as possible and state the commit, rollback, timeout, and retry semantics clearly; external calls inside a transaction or cross-resource consistency must have their risk explained.
4. Migrations must consider forward compatibility, existing data, repeated execution, old and new versions coexisting during a gradual rollout, and a rollback that can actually be run; destructive operations need an explicit risk and recovery plan.
5. Reviews and tests cover constraints, nulls, duplicate data, concurrent writes, rollback on failure, and sensitive-data handling; draw conclusions only from the actual schema, queries, and execution evidence.
