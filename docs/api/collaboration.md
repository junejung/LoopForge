# Collaboration and Requirements API

For authentication, common status codes, and the base URL, see the [README](README.md). The array endpoints on this page are not paginated.

## Projects

### `GET /api/projects`

Returns `Project[]` with `200`. A project has `id`, `key`, `name`, `description`, `color`, `workflowId`, `defaultRepositoryId`, `members`, `clarification`, the TAPD configuration, and timestamps. Git credentials are stored per user and host in personal settings and do not belong to the project.

```bash
curl -u "$AGENTFLOW_USER:$AGENTFLOW_PASS" "$AGENTFLOW_URL/api/projects"
```

### `GET /api/projects/{id}`

Returns one redacted `Project`; if it does not exist, returns `404 {"error":"project not found"}`.

### `POST|PUT /api/projects`

Both methods behave identically: create or fully update by `id`. The request is a `Project` plus optional clear switches:

```json
{
  "id":"platform",
  "name":"Platform Engineering",
  "key":"PLATFORM",
  "defaultRepositoryId":"repo-platform",
  "workflowId":"wf-dev",
  "codeBuddyApiKey":"",
  "codeBuddyApiKeyClear":false,
  "codeBuddyInternetEnvironmentClear":false,
  "tapdClear":false
}
```

`id` and `name` are required; when `key` is empty, the uppercased `id` is used. On update, a sensitive value left empty keeps the old value; it is cleared only when the matching `*Clear=true` is set. `defaultRepositoryId` must belong to this project. Success returns `200` with the redacted project; invalid parameters return `400`.

```bash
curl -u "$AGENTFLOW_USER:$AGENTFLOW_PASS" -X PUT \
  -H 'Content-Type: application/json' \
  -d '{"id":"platform","name":"Platform Engineering"}' \
  "$AGENTFLOW_URL/api/projects"
```

## Repositories

The main fields of a `Repository` are `id`, `projectId`, `provider`, `name`, `gongfengProjectId`, `webUrl`, `cloneUrl`, `defaultBranch`, `localPath`, the pipeline configuration, and `integrateBranch`.

### `GET /api/repositories`

Returns `Repository[]` with `200`. Repositories do not store Git credentials.

### `GET /api/repositories/{id}`

Returns one redacted `Repository`; if it does not exist, returns `404 {"error":"repository not found"}`.

### `POST|PUT /api/repositories`

Creates a repository or updates it by `id`. `projectId` is required, and you can paste a repository address in `repoUrl`. The platform recognizes GitHub and the deployment adapters; other HTTPS addresses use `https` and explicit SSH addresses use `ssh`, with no transport conversion. `name` can be inferred from the address, `defaultBranch` defaults to `main`, and the server generates `id` when it is empty. Credentials are managed through `/api/users/{id}/git-http-credentials` or `/api/users/{id}/git-ssh-keys`. HTTPS uses the standard Git credential helper; an SSH key can clone and push, but creating a PR/MR still needs the hosting platform's access token, which the Agent node handles. Success returns `200` with the repository; validation failures return `400`.

```bash
curl -u "$AGENTFLOW_USER:$AGENTFLOW_PASS" -X POST \
  -H 'Content-Type: application/json' \
  -d '{"projectId":"platform","name":"agentflow","gongfengProjectId":"10001","cloneUrl":"https://example/repo.git","defaultBranch":"main"}' \
  "$AGENTFLOW_URL/api/repositories"
```

Use `workBranchNaming` to set how a LOOP names the work branches it creates automatically. Omitting the field on update keeps the saved configuration, and new repositories default to `feature/`.

- `{"mode":"prefix","prefix":"feat/"}` adds the given prefix to the original branch name body. With an empty `prefix`, the branch name body is used as is.
- `{"mode":"ai","executorId":"codebuddy","model":"hy4std","prompt":"Summarize the change in lowercase English and include the requirement number"}` uses the specified CLI and model to generate the full branch name. `executorId` and `model` are required; `prompt` may be empty. The call uses the LOOP owner's credentials or the login of an authorized runner. When the platform can reach the remote repository and hits an existing branch of the same name, it regenerates the name against the original naming requirement. A node retry reuses the saved branch name.

### `DELETE /api/repositories?id={id}`

`id` is required. Deletes the repository and clears any project default-repository setting that references it, returning `200 {"status":"deleted"}`; a missing `id` or a storage error returns `400`.

## Issues

Common `Issue` fields:

- `id`, `projectId`, `number`, `title`, `description`
- `status`: `backlog|todo|in_progress|in_review|done|blocked|cancelled`
- `priority`, `kind` (`requirement|issue`), `assigneeType`, `assigneeId`
- `workflowId`, `repositoryId`, `repositoryIds`, `baseBranch`, `repositoryBranches`, `latestTaskId`
- `source` (`local|gongfeng|tapd`), `externalRef`
- `clarification`: `summary`, `status` (`analyzing|in_progress|ready`; legacy data may be `needs_user`), `history`, `questions`, and write-back fields. Clarification is an optional step: it is not scored, does not start automatically, and does not block dispatching a LOOP.
- Delivery fields `deliveryState`, `deliveryMrUrl`, `deliveryMrState`, `deliveryMrs`, `deliveryUpdatedAt`. `deliveryMrs` has one entry per repository (`repositoryId`, `repository`, `project`, `iid`, `url`, `state`, `targetBranch`). When a LOOP succeeds, it is derived by querying Gongfeng for the MR on each repository's work branch, and only if that finds nothing does it fall back to links for the same project in MR-type artifacts. `deliveryMrUrl` is the first entry, and `deliveryMrState` is the aggregate state (it is `merged` only when everything has been merged into the default branch).

### `GET /api/issues`

First refreshes task and issue status from the associated runs, then returns the matching requirements.

Optional query parameters: `projectId`, `status` (comma-separated, OR), `source` (comma-separated, OR), `q` (fuzzy title match that ignores case, whitespace, punctuation, and keyword order; also matches id / number / external ID), `limit`, `offset`.

- Without `limit`: returns `Issue[]` (the Studio board uses this shape).
- With `limit`: returns `{items,total,offset,limit,hasMore}`. `limit` is read as 50 by default with a maximum of 200; `offset` defaults to 0. An invalid `limit`/`offset` returns `400`.

Success returns `200`.

### `POST|PUT /api/issues`

Both methods behave identically. Request:

```json
{
  "id":"issue-local-1",
  "projectId":"platform",
  "title":"Add audit logging",
  "description":"Record configuration changes",
  "kind":"requirement",
  "repositoryId":"repo-platform",
  "workflowId":"wf-dev",
  "syncTarget":"gongfeng"
}
```

`projectId` and `title` are required, and the project must exist. `status` defaults to `backlog` and `priority` to `medium`; when no repository is given, the project's default repository is inherited, and a specified repository must belong to the project. For a single repository, `baseBranch` continues an existing feature branch; leave it empty to create a work branch from the configured main branch.

For multiple repositories, use `repositoryBranches` to name an existing feature branch per repository ID, for example `{"repositoryIds":["api","web"],"repositoryBranches":{"api":"feature/api","web":"feature/web"}}`. This map takes precedence over `baseBranch`; repositories that are omitted or left empty get a new work branch from their own configured main branch. When continuing an existing branch, the MR still targets that repository's configured main branch. Repositories in the map must already be bound, and you cannot develop directly on a main or integration branch. When you update or re-import from TAPD, omitting the map keeps the branches of repositories that are still bound, while an explicit `{}` clears all selections; changing the branch of any repository resets the code clarification conversation and keeps the business answers.

A new Issue must be bound to an external tracker: if the request has no valid `source/externalRef`, `syncTarget` must be `gongfeng` or `tapd`, and the server creates it in the tracker before saving; Gongfeng also requires a repository. On update, several empty fields inherit their previous values. Success returns `200` with the Issue; validation and sync errors are usually `400`.

### `GET /api/issues/{issueId}`

Success returns `200`:

```json
{"issue":{"id":"issue-1","title":"..."},"comments":[{"id":"comment-1","body":"..."}]}
```

If the Issue does not exist, returns `404`.

### `POST /api/issues/{issueId}/comments`

The request is an `IssueComment`; the server overwrites `id` and `issueId`, and `authorType` defaults to `member`. `body` must be non-empty. Success returns `200 {"ok":true}`; a missing Issue returns `404`; a storage error returns `400`.

```bash
curl -u "$AGENTFLOW_USER:$AGENTFLOW_PASS" -X POST \
  -H 'Content-Type: application/json' \
  -d '{"authorId":"u-1","body":"Acceptance scope confirmed"}' \
  "$AGENTFLOW_URL/api/issues/issue-1/comments"
```

### `GET /api/issues/{issueId}/runs`

Returns an array of run summaries for the Issue, newest first, with `200`; a missing Issue returns `404`. Summaries omit artifact contents, telemetry, logs, events, and the workflow snapshot, and truncate some text.

## Multi-round AI clarification

### `POST /api/chat-clarify`

Clarifies a requirement that has not been saved yet. `projectId` is required and the project must exist. Request fields:

```json
{
  "projectId":"platform",
  "repositoryId":"repo-platform",
  "title":"Add audit logging",
  "description":"Record configuration changes",
  "message":"It needs to cover project configuration",
  "history":[{"role":"user","content":"..."},{"role":"assistant","content":"..."}]
}
```

### `POST /api/issues/{issueId}/chat-clarify`

The request shape is the same, with the saved Issue as context; a missing Issue returns `404`.

Clarification for a saved Issue runs as a **server-side background task**: disconnecting the browser, closing the page, or clicking outside the drawer does not cancel it. The frontend can still follow the reasoning over SSE; a `GET` to the same path (`Accept: text/event-stream`) reattaches to a running task. `POST /api/issues/{issueId}/chat-clarify/cancel` cancels only this one item. Clarification is started only by users; import, creation, and sync never start it automatically. After a service restart, only the round that was being analyzed before the restart resumes.

Clarification is scoped to this work item itself: the title and description are the scope boundary, and neighboring features seen in the code or new requests raised by the user's answers are not pursued with follow-up questions; they get only a single line under "Out of scope" in the conclusion. When the remaining details can be assumed from existing code conventions, it gives a conclusion directly (`ready=true`), and after several consecutive rounds it converges on its own.

The maximum duration is 10 minutes. Response modes:

1. Plain JSON: do not set the SSE `Accept` header. Success returns `200` with the following (if the client disconnects early the task keeps running and the response may be truncated):

   ```json
   {"result":"raw model result","parsed":{"summary":"...","questions":[],"ready":true},"repository":{"id":"repo-platform","analyzed":true},"issue":{}}
   ```

2. SSE: send `Accept: text/event-stream`. The response is `200 text/event-stream`, and events may arrive in this order:
   - `open`: `{"repository":{...}}`
   - `thought`: `{"kind":"thinking","text":"..."}` or `{"kind":"tool","tool":"Read","detail":"file.go"}`
   - `done`: contains `result`, `parsed`, `repository`, and the persisted `issue`
   - `error`: `{"error":"..."}`. Note that the response header is already `200`, so an in-stream error does not change into an HTTP 5xx.

In plain mode, a field or project error returns `400`, an execution failure `500`, and a timeout `504`. A failed repository pull degrades gracefully and is explained in `repository.reason`; it does not necessarily fail the request.

```bash
curl -N -u "$AGENTFLOW_USER:$AGENTFLOW_PASS" \
  -H 'Accept: text/event-stream' -H 'Content-Type: application/json' \
  -d '{"projectId":"platform","title":"Add audit logging","description":"Record configuration changes"}' \
  "$AGENTFLOW_URL/api/chat-clarify"
```

### `POST /api/chat-clarify/cancel`

No request body. Cancels every clarification request currently running on this instance and returns `200 {"cancelled":true}`. It does not cancel selectively by user or clarification ID.

## Dispatch, reopen, and tasks

### `POST /api/issues/{issueId}/dispatch`

Starts the bound LOOP. The request body may be omitted; optionally:

```json
{"rerun":false}
```

Success returns `201` with a `Task`, including `id`, `issueId`, `workflowId`, `runId`, `status`, `dispatchMode`, `triggerOrigin`, and the frozen `repository`.

- The first manual dispatch creates a deterministic primary task.
- Once it has run, you must explicitly pass `rerun:true`, which creates a new task; passing `rerun:true` before any run returns `400`.
- The workflow is resolved from the Issue, then the source/type defaults, then the project default; if it is still empty, returns `400`.
- States such as already running, a manually imported or created requirement that has not passed clarification, delivery locked, or the external Gongfeng Issue being closed return `409`. Requirements synced from an external tracker skip the clarification gate and can be dispatched directly.
- A missing Issue returns `404`; execution disabled on the instance can return `403`; other engine errors are usually `400`.

```bash
curl -u "$AGENTFLOW_USER:$AGENTFLOW_PASS" -X POST \
  -H 'Content-Type: application/json' -d '{"rerun":true}' \
  "$AGENTFLOW_URL/api/issues/issue-1/dispatch"
```

This is the "start" endpoint for a long-running task: it waits only for the run to be created, not for the LOOP to finish. Afterwards, use `/api/runs/{runId}/stream` or poll the run.

### `POST /api/issues/{issueId}/reopen`

Explicitly reopens a delivered Issue; success returns `200` with the updated Issue. If it cannot be reopened, returns `409`; a missing Issue returns `404`.

### `GET /api/tasks`

Refreshes and returns all `Task[]` with `200`, without pagination. Task status is mapped from the run to `running|completed|failed|cancelled`; the stage of the associated Issue is updated in step.

### `GET /api/tasks/{id}`

Refreshes status and returns one `Task`; if it does not exist, returns `404 {"error":"task not found"}`.
