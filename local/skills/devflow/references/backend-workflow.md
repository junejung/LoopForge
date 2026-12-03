# Backend flow

1. Identify the service entry points, API/event contracts, data stores, migration tooling, callers, and observability conventions, treating the project's existing implementation as authoritative.
2. When an HTTP API is added, changed, or removed, you must generate this task's API documentation from `templates/api-docs.md`: `03-code/api-docs.md` for IMPLEMENT and `01-solo/api-docs.md` for SOLO. The documentation covers routes, methods, permissions, requests, responses, errors, and compatibility, and follows the actual code.
3. For data changes, check constraints, transactions, indexes, existing data, coexistence of old and new versions, and a rollback that can actually be run; for concurrent paths, check races, cancellation, resource release, and duplicate requests.
4. For tests, prefer the project's existing levels: unit logic, and integration/contract tests at real dependency boundaries; when API/async-chain E2E already exists and this change falls within its coverage, you must add to it, and when none is configured do not force it in. Handler unit tests alone cannot replace the project's existing persistence, queue, or cross-service tests.

The generic flow, batching, Git protection, and reporting rules come from the core and stage rules, and this profile does not inject them again.
