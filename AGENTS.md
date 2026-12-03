# LoopForge platform

Preserve the platform architecture; keep deployment-specific adapters isolated. Detailed source synchronization records are maintained locally and are not required for community changes. The original local workflow runtime lives in `local/`; follow `local/AGENTS.md` there. Never copy private deployment files, credentials, staff data, or internal infrastructure into this repository.

# AGENTS.md

This file is for every AI agent and human contributor working in this repository. It sets the structural rules for the repo layer and the handler layer.
New code must follow them. When you find an existing deviation, move it to its proper place before carrying on.

## Repo layer (internal/repo)

Each domain has one Repo, and every file and method belongs to exactly one of them:

| Domain Repo | Owns |
|---|---|
| `CatalogRepo` | agents/rules/skills/MCP servers/executors/sandboxes (docker sandboxes embed a Dockerfile; native sandboxes have only environment variables)/workflows/repositories/sync config/schedule jobs/definition revisions/generic templates |
| `ProjectsRepo` | projects, project members |
| `IssuesRepo` | issues, issue comments |
| `TasksRepo` | tasks (cross-instance idempotency records) |
| `UsersRepo` | users, credentials (including the platform-shared CodeBuddy Key), platform admins |
| `TokensRepo` | API tokens |
| `AssistantRepo` | Studio assistant conversations, scheduled prompts |
| `RunsRepo` | runs and their child resources, run leases, workflow metrics, run evals |
| `RunnersRepo` | CLI runner registry, runner tasks/events |
| `DeliveryRepo` | MR delivery state and locks |
| `AnalyticsRepo` | read-only operational analytics views |
| `PreviewsRepo` | run previews |
| `EngineInstancesRepo` | engine instances |
| `EvolutionRepo` | asset evolution: evo policies/findings/proposals/replays/signals/samples, asset versions, run asset pins |

Rules:

1. **Do not add domain methods to `Store`.** `Store` (repo.go) does only two things:
   - It composes the domain Repos (anonymous embedding) and owns the connection lifecycle (`Open`/`Close`).
   - It serves views that must merge across domains (all of these have now moved down into domain Repos, for example
     `CatalogRepo.Workflow`/`Workflows` merging generic_templates).
   - Behavioral contract of the merged views: `CatalogRepo.Workflows` first sorts
     the rows of the workflows table by `UpdatedAt`, and generic templates are always appended at the tail (they never mix into the sort);
     for `Workflow(id)`, a generic template wins over a physical row with the same ID; write paths
     (`PutWorkflow`/`DeleteWorkflow`) go through `storedWorkflow` and see only the physical table.
2. For a new entity, look for its domain Repo first. If none fits, create a new `XxxRepo` and wire it up in `newStore`.
   Collaboration between domains uses explicit pointer injection in `newStore` (for example `RunsRepo` holds
   `issues`/`catalog`); circular dependencies are not allowed.
3. A domain Repo's only shared dependency is the gorm handle (`deps`). Do not add anything else to `deps`.
4. Attaching several domain receivers to one file is a code smell. The methods of one domain may span several files
   (for example `runs.go` and `run_evals.go` both belong to `RunsRepo`), but a file must not define methods for another domain.

## Migrations and seeds (migrations/)

1. **Code does not migrate or seed.** `repo.Open()` only connects and runs the incremental DDL from gorm
   AutoMigrate (adding missing tables, columns and indexes). Baseline schema, data migrations
   (changing data, deleting rows, dropping columns) and seed data are always written as SQL
   scripts under `migrations/`. The official Compose install and upgrade run the SQL named in the deployment docs.
   `./start.sh pull` runs migration 041 after it confirms that the target image is compatible and that the database still has the old asset tables, and before it starts the new version.
   Any other migration that needs operator handling is run manually, as the release notes describe.
2. Each branch ships its own migration scripts, and nothing is generated automatically (there is no seedgen-style
   tool). Name scripts `NNN_description.sql` and increase the number in sequence.
3. Do not add `ensureXxx`/`migrateXxx`/`seedXxx`-style self-healing startup logic that writes on the
   production path. Default data for tests lives only in `internal/repo/opentest.go`
   (`OpenTest`, called by tests only and never referenced from production code).

## Handler layer (internal/httpapi)

1. Each domain has one handler struct (`authHandlers`, `usersHandlers`,
   `catalogHandlers`, `issuesHandlers`, `tasksHandlers`, `runsHandlers`,
   `previewsHandlers`, `streamHandlers`, `runnersHandlers`,
   `scheduleHandlers`, `tokenHandlers`, `syncHandlers`,
   `assistantHandlers`, `mcpHandlers`,
   `marketHandlers`, `evolutionHandlers`, ...), wired into `Server` in `server.go` as pointers.
2. **A new domain must get its own handler struct.** Do not attach methods to an existing domain handler
   or to `Server`.
3. One domain may span several files (`run_eval.go` and `run_workspace.go` belong to
   `runsHandlers`), but a file must not define methods for another domain's handler.
   Purely shared package-level helpers (no receiver) can live in a separate helper file.
4. `Server` keeps only service-level endpoints and entry wiring (`health`, `capabilities`,
   `openAPI`, `bootstrap`, `observabilitySpec`, `otel`, and so on).
5. Cross-domain collaboration uses explicit injection (for example `issuesHandlers` holds `tasks`/`stream`),
   mirroring the repo layer.

## Frontend design reference (chatbot/, web/)

1. For frontend changes, read `design.md` in the repository root first and follow its layout, icon, motion and delivery conventions.
2. Visual structure and layout follow Grasp (MIT; license at `chatbot/src/assets/provider-logos/LICENSE.grasp`).
3. Icons, motion and the component design language follow Harness UI (MIT; license at `web/app/harness-ui-LICENSE.txt`).
4. When you bring in upstream assets or code, keep the MIT license and the attribution notes. The license
   file locations are listed under "Design references" in `design.md`.

## Remediation history

- 2026-09: `platform_admin.go` moved entirely into `UsersRepo`; the template CRUD in `generic_store.go`
  moved into `CatalogRepo`; `run_preview.go` was split out into `previewsHandlers`
  (the runner-side upload endpoints went back to `runners.go`); the domain methods in `agent_tool_native.go`
  went back to `assistant.go`/`clarify_mcp.go`, leaving only package-level helpers;
  the merged `Workflow`/`Workflows` views moved down into `CatalogRepo` (write paths go through
  `storedWorkflow` and see only the physical table); all in-code seed and data migrations were deleted
  (`seed`/`ensureGenericDockerDefaults`/`ensurePlatformAdmins`/
  `migrateLegacyProjectTapd`), `Open` now does only the connection plus gorm AutoMigrate,
  `migrations/` was emptied into a directory of manual SQL scripts, and the default test data moved into
  `internal/repo/opentest.go`.

## Language

English is the default and source language for code, comments, docs, tests, prompts and UI copy. Chinese is kept only as the selectable UI language (the zh half of `lfT(zh, en)` pairs, the zh→en dictionary in `web/i18n-en.js`, and the generated en→zh map for static HTML) and in the `*.zh-CN.md` documents. Code that must still recognise Chinese text carries an `i18n:zh-compat` tag.
