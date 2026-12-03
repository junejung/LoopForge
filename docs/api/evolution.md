# Asset Evolution API

The Evolution Center reviews run problems per project, generates candidates for role prompts and rule bodies, and iterates assets through historical replay, human-approved canary rollout, and post-release observation. The default autonomy level is L2.

## Initial scope and permissions

- Project members can read. Diagnosing, generating, handling the queue, and releasing require project write access.
- Only the current project's private roles and rules may be generated, trialed, and released. Shared or platform assets can be diagnosed; to change one, copy it into a project-private asset first. Existing proposals for shared assets can still be canceled, and historical versions can still be rolled back manually under their original permissions.
- Replay accepts only flows that are made of roles and approval nodes and are not bound to a repository. Scripts, commands, sub-LOOPs, role lifecycle scripts, MR verification, and per-node external credential mappings are all rejected. **A command acceptance gate (`mode: "command"`) may take part in replay only in a cloud, unprivileged Docker sandbox (such as `generic-docker`)**, and when replay runs such a gate it automatically starts a temporary **`--network none`** container (`--cap-drop=ALL`, `--security-opt no-new-privileges`, with only the replay workspace mounted and no business credentials injected). This isolates the gate command from the network completely without affecting the Agent node's own calls to the model API. `native`, privileged Docker, and remote runners are always rejected. The current workflow definition is checked, so an old snapshot cannot be used to get around this.
- An unsupported sample fails the proposal before the improver is called; the sample is never silently dropped and the proposal then declared validated. Asset changes made while a candidate is being generated are still handled by the existing CAS / baseline checks.
- Replay resolves only model credentials and clears Git and deployment extension credentials, all MCP servers and their config files; the automatic browser MCP is turned off. The runner must use a personal model key, not the local login credentials. Business runs and real canary rollouts keep their existing capabilities.
- Automatic background evolution jobs (periodic batch triggers, automatic trajectory detection, automatic reflective fixes) **do not use the platform's shared CodeBuddy key by default** (they may only if `AGENTFLOW_EVOLUTION_AUTO_ALLOW_SHARED_KEY=true` is set explicitly), so unattended jobs cannot burn through the shared quota. Each project can set a daily and a monthly RSI token budget (`PUT /api/evolution/budget`), which is pre-checked before any automatic trigger.
- After 3 consecutive optimizations of a single LOOP produce no meaningful gain, it automatically enters the `sleeping` state. The sleep interval grows step by step: **1 day -> 3 days -> 7 days -> 14 days at most**. A user can wake it at any time with `POST /api/evolution/sops/{workflowId}/wake` or by turning the switch back on, which also resets the backoff counter.
- The restrictions above close the external write channels the platform knows about. Without the network-isolated sandbox, no network egress isolation is provided for arbitrary CLI commands, and tasks that need Git/MR replay remain out of scope for the initial release.

## Endpoints

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/api/evolution/overview?projectId=…&days=14` | Overview, budget usage, asset health, LOOP list, and changes in progress |
| PUT | `/api/evolution/budget?projectId=…` | Set the project's daily/monthly RSI token budget `{dailyTokenLimit, monthlyTokenLimit}` |
| POST | `/api/evolution/sops/{workflowId}/wake` | Manually wake a sleeping LOOP and reset its consecutive no-gain backoff counter |
| POST | `/api/evolution/diagnose` | Inspect recent runs; body `{projectId, days}` |
| GET | `/api/evolution/findings?projectId=…` | Problem records |
| GET | `/api/evolution/findings/{id}/runs?cluster=…` | Raw run evidence for a problem cluster |
| POST | `/api/evolution/findings/{id}/dismiss` | Dismiss a problem; body `{reason}` |
| POST | `/api/evolution/findings/{id}/snooze` | Snooze a problem; body `{days}` |
| GET | `/api/evolution/proposals?projectId=…` | List proposals |
| POST | `/api/evolution/proposals` | Generate a candidate from `{findingId, model?}` or `{projectId, assetKind, assetId, model?}` |
| GET | `/api/evolution/proposals/{id}` | Candidate body, replay, and observation results |
| GET | `/api/evolution/proposals/{id}/replays/{rid}/compare` | Node-by-node comparison of the original run and the replay |
| POST | `/api/evolution/proposals/{id}/approve` | `{mode:"canary",percent,minRuns,note?}` starts a canary; `{mode:"release",note?}` releases |
| POST | `/api/evolution/proposals/{id}/canary/traffic` | `{percent}` adjusts the canary share of new runs (1-99) |
| POST | `/api/evolution/proposals/{id}/reject` | `{note?}` rejects the proposal or stops the canary |
| POST | `/api/evolution/queue/{id}/start` | After re-authorization, read the latest body, then generate and validate the next item |
| POST | `/api/evolution/queue/{id}/reject` | Cancel a queued item |
| GET | `/api/evolution/policies?projectId=…` | Autonomy policies |
| PUT | `/api/evolution/policies/{kind}/{id}` | `{level}` sets L0-L3 |
| GET | `/api/evolution/assets/{kind}/{id}/versions` | Body versions, current hash, and drift status |
| POST | `/api/evolution/assets/{kind}/{id}/rollback` | `{version,note?}` manual rollback |
| GET | `/api/evolution/samples?projectId=…` | Pinned regression samples |
| POST | `/api/runs/{id}/feedback` | `{detail,nodeId?}` submit human feedback |
| POST / DELETE | `/api/runs/{id}/pin-sample` | `{note?}` pin or unpin a regression sample |
| GET | `/api/runs/{id}/asset-pins` | Asset hashes and versions recorded when the run started |

`assetKind` / `kind` supports only `agent` and `rule`. A new proposal from the generate endpoint returns `202`; if the same problem already has a current proposal, it returns `200`; if the asset is occupied by another improvement, it returns `202` with `{status:"queued",queueId,queue}`. For one asset, generation, validation, canary, and post-release observation are serialized, and the next item never starts automatically.

The overview adds `autoEnabled`, which says whether the deployment has automatic evolution on. `readOnlyReason` in the health data means the asset is diagnosis-only. The frontend should disable inapplicable actions based on these two fields, and the server enforces the same checks.

Unauthorized requests return `401/403` and a missing resource returns `404`. An unsupported asset scope, disabled automatic evolution, a stale baseline, or a parallel-state conflict returns `409`. When the replay-scope check happens inside the asynchronous candidate job, the error is recorded in the proposal's `error` and its status becomes `failed`.

## L3 and deployment

`AGENTFLOW_EVOLUTION_AUTO_ENABLED` is off by default. While it is off, the API rejects newly setting L3, and existing L3 policies will not start a canary, release, or rollback on their own; manual operations still work. To enable it, set it to `true` consistently on every API and executor instance.

1. First stop generation and canary operations, wait for business runs to finish, and stop the old executor instances. Do not let an old version run replays or canary runs for the new version.
2. If you tried the older evolution feature before, manually review and cancel the current proposals and canaries on shared assets first and finish their replay cleanup; historical data is kept.
3. On a first install, the incremental DDL can create the missing tables. If you create tables by hand, run `043_asset_evolution.sql` and then `045_evolution_asset_queue.sql`, in that order. The latter first prints any historical parallel conflicts; resolve those records before applying the schema upgrade. A similar migration you have already run does not need its data changes repeated.
4. `044_product_delivery_review_rework.sql` is a separate data change that you run by hand: when the generic product delivery review fails, the flow returns to solution design, with at most two rework rounds. It does not run automatically and does not modify project LOOP copies that have already been adopted.
5. Once every platform and runner instance is upgraded, stay at L2 first and validate with project-private assets and repository-free document flows. If you need L3, enable it separately and explicitly.

Migrations are identified by their full file names; 039-041 replace the early 027 / 029 / 033 evolution script numbers from the development branch. Rolling back the binary does not drop the new tables and does not undo already-released asset content; to undo a body change, first roll it back manually in the Evolution Center.
