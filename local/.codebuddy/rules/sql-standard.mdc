---
description: "SQL development standard: index rules, slow-SQL protection, query optimization, pagination, transaction control. Loaded by developer / code-reviewer as needed."
globs: "**/*.sql,**/*.go,**/*.py,**/*.java,**/*.js,**/*.ts"
alwaysApply: false
---

# SQL development standard

## S1: Parameterized queries (mandatory)

- All SQL must use parameterized queries (PreparedStatement / ? placeholders / $N placeholders)
- ⛔ Building SQL by string concatenation is forbidden (including ORM raw queries)
- Dynamic table names/column names/ORDER BY must be validated against a whitelist

## S2: Index rules

- Columns used in WHERE, JOIN, and ORDER BY must have index support
- Composite indexes follow the leftmost-prefix principle
- No more than 5 indexes per table (special cases must explain why)
- No functions on indexed columns (such as `WHERE DATE(create_time) = ...`)
- A new index must be assessed for its effect on write performance

## S3: Query optimization

- ⛔ `SELECT *` is forbidden; an explicit column list is required
- ⛔ Running SQL inside a loop (the N+1 problem) is forbidden; query in batches instead
- Queries on large tables must have a LIMIT or use streaming reads
- No more than 3 joined tables (beyond that, split the query or use a subquery)
- LIKE queries must not use a leading wildcard (`LIKE '%keyword'`)

## S4: Pagination

- Standard pagination uses `LIMIT + OFFSET`, but deep paging (offset > 10000) must switch to cursor pagination
- Recommended cursor pagination form: `WHERE id > :last_id ORDER BY id LIMIT :page_size`
- Every paginated endpoint must cap page_size (≤ 100 recommended)

## S5: Transaction control

- Keep the transaction scope minimal; no RPC/HTTP calls inside a transaction
- Transaction timeout of ≤ 5 seconds is recommended
- Rollback handling is required (defer rollback or try-catch-rollback)
- Avoid nested transactions (use SAVEPOINT if nesting is needed)

## S6: DDL rules

- New tables must have a primary key (auto-increment ID or UUID recommended)
- New tables must have `created_at` and `updated_at` columns
- Columns must have a NOT NULL constraint + a DEFAULT value (unless the business explicitly needs NULL)
- String columns use VARCHAR with a sensible length (do not overuse TEXT)
- Large columns (TEXT/BLOB) go in a separate table so they do not hurt main-table query performance

## S7: Data security

- Sensitive fields (passwords, phone numbers, ID numbers) must be stored encrypted
- Never print full sensitive information in logs (mask it)
- Soft delete (an `is_deleted` flag) is recommended for DELETE operations
- Bulk UPDATE/DELETE must have a WHERE condition; updating a whole table is forbidden
