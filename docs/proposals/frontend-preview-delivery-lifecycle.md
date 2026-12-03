# AgentFlow frontend preview and deliverable lifecycle proposal

> Status: pending review  
> Baseline: `master@4ee2db5` (2026-09-19)  
> Audience: development agents working on the Engine, Runner, HTTP API, Studio, and infrastructure  
> Core principle: **a workspace is part of the production process; a preview is a delivered asset.**

## 1. Background

AgentFlow can already browse a run's workspace through an embedded VS Code in the run details, but it cleans up the workspace as soon as delivery succeeds. That is reasonable for backend tasks. For frontend tasks, if the preview depends on the workspace and the dev server staying alive, the preview disappears on success along with them. Conversely, keeping the workspace around for the sake of the preview would also keep the source, `.git`, dependencies, caches, the CLI home, and the Docker writable layer, and the disk cost would be unbounded.

The right abstraction is not "frontend runs don't clean up their workspace". It is this:

```text
Running workspace
      ↓ delivery finalization
Extract the preview artifact
      ↓
Destroy the workspace / sandbox
      ↓
Keep a lightweight, controlled preview with a TTL
```

## 2. Current state of master

### 2.1 Workspace and UI

- The run details already have a "Workspace" tab that embeds a read-only VS Code through `/vscode.html?run=...`.
- VS Code reads directories, files, diffs, logs, and search results through `/api/runs/:id/workspace/*`.
- The workspace may live on the control plane or on a Runner; Runner workspaces are read through the existing control channel.
- Once `workspaceCleanedAt` is set, both the UI and the API state clearly that the workspace has been deleted.

Related code:

- `web/app.js`: `vscodeWorkbenchURL`, `workspacePaneHTML`.
- `web/vscode.js`: the read-only VS Code workbench.
- `internal/httpapi/run_workspace.go`: workspace reads and Runner forwarding.

### 2.2 Cleanup after success

- When a run reaches `succeeded` or `cancelled`, `cleanupRunWorkspace` is called immediately.
- Cleanup first sets `workspace_cleaned_at` to the current time, so the workspace becomes inaccessible right away.
- For local execution, it destroys the Docker container, the temporary image, and the workspace.
- For Runner execution, it creates a persistent `cleanup_run` task that deletes the container and `runs/<runId>` on the Runner.
- A failed run keeps its workspace for in-place retry; the old container is reclaimed after redispatch.

Related code:

- `internal/engine/engine.go`: `finish`, `cleanupWorkspace`.
- `internal/repo/runs.go`: `TerminalWorkspaceCleanupRuns`, `ClaimRunWorkspaceCleanup`.
- `internal/runtime/sandbox_manager.go`: `DestroyRun`.
- `internal/runner/daemon.go`: `executeRunCleanup`.

### 2.3 Existing artifacts cannot hold website build output

The existing `run_artifacts` are meant for small immutable reports such as Markdown and JSON:

- Content is stored in MySQL `LONGTEXT`.
- The Runner completion endpoint accepts at most 64 files.
- Each Runner file is at most 1MB.
- `ArtifactContract` describes only single-file paths.
- There is currently no blob/object storage abstraction, directory packaging upload, or binary download channel.

So `dist/` cannot simply be stuffed into the existing `run_artifacts.content`.

## 3. Goals

1. A successful run can still delete its workspace and dev sandbox promptly.
2. A pure static frontend can be previewed for a long time or until a TTL expires after delivery.
3. Preview content is isolated from the main AgentFlow site and cannot read platform cookies or LocalStorage or call platform APIs.
4. Local execution and Runner execution use the same preview metadata and storage protocol.
5. By default, a preview failure does not change the business delivery result, but it must be visible; a workflow can be configured to make the preview required.
6. Previews have limits on capacity, file count, TTL, and idle time, plus per-project quotas and auditing.
7. Leave an evolution path for SSR, service-style frontends, and complex full-stack environments, but the MVP does not keep workspaces permanently for them.

## 4. Non-goals

- The MVP does not guess the build command of an arbitrary project.
- The MVP does not scan listening ports and pick "the biggest port".
- The MVP does not package the whole workspace as a preview.
- The MVP does not expose container IPs directly to the browser.
- The MVP does not execute untrusted HTML under a same-origin path on the main AgentFlow site.
- The MVP does not support permanently running preview containers.
- The MVP does not treat a local Docker image as a long-term delivery asset across machines.

## 5. Tiered lifecycle

```text
Hot: the run is executing
- Full workspace
- Sandbox / Docker container
- VS Code
- Optional dev server
- Lifecycle follows the run

Warm: the run is delivered, interactive preview available
- Workspace deleted
- Static bundle or OCI image
- Screenshot
- Preview metadata
- TTL / quota / idle stop

Cold: the preview has expired
- Git commit / MR / patch
- Run logs / telemetry
- Ordinary immutable artifacts
- Screenshot (optionally kept long-term)
- Preview bundle/image deleted
```

Suggested default policy:

| Type | Warm asset | Default TTL | Runtime resources |
|---|---|---:|---|
| Backend task | None | 0 | Cleaned up immediately on success |
| Static SPA | Compressed static bundle + screenshot | 30 days (hard cap) | No resident container |
| SSR/Node service | OCI image + screenshot | 3 days | Started on demand, stopped after 10 minutes idle |
| Complex full-stack | Preview Environment bundle | 24 hours | Explicit start, strict quota |
| Pinned | Kept per project policy | Up to 30 days or admin policy | Still subject to the capacity cap |

All defaults must be configurable and must not be hard-coded in the frontend.

## 6. Overall architecture

```text
WorkflowSnapshot.preview
        |
        v
Run finishes node execution
        |
        v
Preview Finalizer
  |-- Validate PreviewContract
  |-- Package locally or on the Runner
  |-- Upload to PreviewStore
  |-- Optional screenshot
  |-- Write run_previews
        |
        v
Preview state becomes ready / failed
        |
        v
Release the cleanup hold
        |
        v
Existing workspace/sandbox cleanup
        |
        v
Studio obtains a short-lived Preview Session
        |
        v
A separate preview origin serves static content or reverse-proxies
```

New core components:

1. `PreviewContract`: the delivery contract frozen with the WorkflowSnapshot.
2. `PreviewFinalizer`: the finalization phase between run success and workspace cleanup.
3. `PreviewStore`: the storage interface for binary/directory deliverables.
4. `run_previews`: preview metadata and state.
5. `Preview Gateway`: the access entry point on a separate origin.
6. `Preview GC`: cleanup of TTLs, capacity, and orphaned resources.
7. Built-in preview archive/upload actions on the Runner.

## 7. PreviewContract

We suggest adding a run-level preview contract to `domain.WorkflowDefinition`, frozen with the `WorkflowSnapshot`:

```go
type PreviewContract struct {
    Enabled      bool   `json:"enabled"`
    Kind         string `json:"kind"`          // static; service/environment later
    SourcePath   string `json:"sourcePath"`    // path relative to the run workspace
    IndexFile    string `json:"indexFile"`     // defaults to index.html
    SPAFallback  bool   `json:"spaFallback"`
    Required     bool   `json:"required"`
    CaptureShot  bool   `json:"captureScreenshot"`
    RetentionSec int64  `json:"retentionSec,omitempty"`
}
```

The MVP accepts only `kind=static`.

### 7.1 Why the Finalizer does not run npm build automatically

A build is workflow behavior and should be done by an observable, retryable script or agent node. The Preview Finalizer only validates and archives the declared directory; it does not execute arbitrary model-generated commands.

Recommended LOOP:

```text
Implementation node
  ↓
Test node
  ↓
Frontend build node: npm ci && npm run build
  ↓
Preview Finalizer: archive repo/dist
  ↓
Workspace cleanup
```

This way, build logs and failure reasons enter the normal run trail, a build failure can use the existing retry/onFailure, and the Finalizer does not have to inject Git, npm, or business secrets again.

### 7.2 Path rules

- `SourcePath` must be a relative path inside the run workspace.
- Multi-repository tasks must name the directory explicitly, for example `frontend/dist`.
- Absolute paths, `..`, empty paths, and symlinks that escape the workspace are forbidden.
- Archiving rejects symlinks, hardlinks, devices, sockets, and FIFOs.
- `IndexFile` must exist.
- Defaults are at most 20,000 files, a 100MB archive, and 500MB expanded; these are configurable but bounded by hard platform limits.

## 8. Data model

Add a dedicated table; do not reuse `run_artifacts.content`:

```sql
CREATE TABLE run_previews (
  id VARCHAR(64) PRIMARY KEY,
  run_id VARCHAR(64) NOT NULL,
  project_id VARCHAR(64) NOT NULL DEFAULT '',
  kind VARCHAR(32) NOT NULL,
  status VARCHAR(32) NOT NULL,
  source_path VARCHAR(1024) NOT NULL DEFAULT '',
  storage_key VARCHAR(1024) NOT NULL DEFAULT '',
  content_sha256 CHAR(64) NOT NULL DEFAULT '',
  compressed_size BIGINT NOT NULL DEFAULT 0,
  expanded_size BIGINT NOT NULL DEFAULT 0,
  file_count INT NOT NULL DEFAULT 0,
  entry_file VARCHAR(512) NOT NULL DEFAULT 'index.html',
  spa_fallback TINYINT(1) NOT NULL DEFAULT 0,
  owner_runner_id VARCHAR(64) NOT NULL DEFAULT '',
  screenshot_key VARCHAR(1024) NOT NULL DEFAULT '',
  error_text TEXT,
  last_accessed_at DATETIME(3) NULL,
  expires_at DATETIME(3) NULL,
  created_at DATETIME(3) NULL,
  updated_at DATETIME(3) NULL,
  UNIQUE KEY uq_run_previews_run (run_id),
  KEY idx_run_previews_status_expiry (status, expires_at),
  KEY idx_run_previews_project (project_id, created_at)
);
```

Suggested states:

```text
pending -> archiving -> ready -> expired -> deleting -> deleted
pending/archiving -> failed
pending -> skipped   # the workspace has no frontend project; the main flow does not fail
```

When service-style previews arrive later, add `starting -> running -> stopped`. Do not treat container IDs or dynamic ports as long-term truth; they belong to the short-lived Preview Session.

## 9. PreviewStore

Define a separate interface:

```go
type PreviewStore interface {
    Put(ctx context.Context, key string, src io.Reader, size int64, sha256 string) error
    Open(ctx context.Context, key string) (io.ReadSeekCloser, PreviewObject, error)
    Delete(ctx context.Context, key string) error
}
```

Implementation order:

1. `DBPreviewStore`
   - Stores the tar.zst in MySQL `preview_blobs`, deduplicated by SHA-256.
   - Any API instance reads members out of the database per request, with no dependency on a local directory or `AGENTFLOW_PREVIEW_ROOT`.
2. COS/S3 PreviewStore
   - An optional later step for production.
   - Supports multipart upload, server-side encryption, and lifecycle rules.
   - The database stores metadata only, not large object bodies.

Identical content can be deduplicated by SHA-256, but deletion needs reference counting, or GC must confirm that no other ready preview references it.

## 10. Success finalization and the workspace cleanup hold

Today `finish(succeeded)` calls cleanup immediately. The Preview Finalizer must be introduced at that point to avoid a race between archiving and deletion.

### 10.1 No PreviewContract

Keep current behavior: `succeeded -> immediate cleanup`.

### 10.2 With a static PreviewContract

```text
Run marked succeeded
  -> create run_preview(status=pending)
  -> set a preview cleanup hold
  -> archive asynchronously / as a task
  -> ready or failed
  -> release the hold
  -> call the existing cleanupRunWorkspace
```

Do not add a long-lived new run business state. The run can already be `succeeded` while the preview separately shows "generating". But the workspace cleanup query must recognize the hold.

We suggest adding a general field, `runs.workspace_cleanup_not_before`, and having `cleanupWorkspace` check these before it claims:

- Whether there is a `pending/archiving` preview.
- Whether the maximum preview finalization time has been exceeded.
- Whether a cleanup task is already running.

We suggest a default finalization timeout of 15 minutes. After the timeout:

- `Required=false`: the preview is marked failed, cleanup continues, and the run stays succeeded.
- `Required=true`: this should fail the run through an explicit build or validation node before it succeeds; reversing the state after the run has already succeeded is not recommended.

To avoid leaks after a service restart, the startup/sweep must recover pending previews, timed-out holds, and workspace cleanups missed after ready/failed.

## 11. Local execution archiving

For a sandbox local to the control plane:

1. Locate the workspace from `Manager.RunWorkspace(runID)`.
2. Read `SourcePath` in a restricted walker.
3. Validate the file count, file types, and expanded size.
4. Package into a `tar.zst` in deterministic order, with mtime/uid/gid normalized so identical content hashes identically.
5. Stream to `PreviewStore` without reading the whole bundle into memory.
6. Update the preview metadata to ready.
7. Clean up the workspace/container.

Archive code must not call the shell `tar` on untrusted paths; prefer Go `archive/tar` and a controlled compression library.

## 12. Runner execution archiving

The existing Runner artifact completion endpoint supports only JSON strings and a 1MB per-file limit, so it cannot be reused.

Add a built-in Runner action: `archive_preview`.

The task carries:

```go
type RunnerPreviewArchiveSpec struct {
    PreviewID   string
    RunID       string
    SourcePath  string
    IndexFile   string
    MaxFiles    int
    MaxBytes    int64
    UploadURL   string
    UploadToken string
}
```

Flow:

1. After the run succeeds, the Engine creates an `archive_preview` task for the original Runner.
2. The Runner safely resolves SourcePath under `runs/<runId>`.
3. The Runner streams a normalized `tar.zst`.
4. The Runner uploads it to a dedicated control-plane endpoint with a one-time upload token.
5. The control plane computes the hash as it receives data, enforces the compressed size limit, and writes to PreviewStore.
6. When done, the preview becomes ready and the Engine then enqueues the existing `cleanup_run`.
7. A failure can be retried; the task ID must be deterministic and idempotent.

Suggested endpoints:

```text
PUT  /runners/previews/:previewId/content
POST /runners/previews/:previewId/complete
```

Requirements:

- Constrain access with both the Runner session and the preview upload token.
- The token is bound to previewId, runId, runnerId, a byte limit, and an expiry time.
- Do not put large files in the runner_tasks JSON payload.
- An interrupted upload must not leave a visible ready object.
- Finish the atomic PreviewStore commit first, then update the database.

When the Runner is offline, the preview shows "Waiting for the runner to come online". After the finalization timeout it is treated as a non-required failure and the cleanup hold is released; never keep a Runner workspace indefinitely for the sake of a preview.

## 13. Preview Gateway and security boundary

### 13.1 Path-based hosting, no separate origin

Deployments without wildcard DNS cannot use `https://<token>.preview.example.com/`. The current MVP uses a same-host path:

```text
https://loopforge.example.com/preview/<session-token>/
```

Do not introduce `AGENTFLOW_PREVIEW_ENABLED`, `AGENTFLOW_PREVIEW_ROOT`, or `AGENTFLOW_PREVIEW_BASE_DOMAIN` again. Previews are on by default; static bundles go into MySQL; `AGENTFLOW_PREVIEW_PUBLIC_URL` only overrides the public origin (for example `https://loopforge.example.com` behind a reverse proxy).

Preview HTML is still untrusted content. Constrain which backends it can reach with a short-lived token, a CSP with `sandbox` + `connect-src`, and runtime interception of fetch/XHR. The main site's API is not under the preview token path.

### 13.2 Access session

Studio calls `POST /api/runs/:id/preview/session`. After verifying the user's read access to the run, the server creates a short-lived random session and returns the full preview URL.

Recommendations:

- The token is a random value of at least 128 bits, and the database stores only its hash.
- It expires after 30 minutes by default and can be renewed while the iframe is active.
- The token is bound to previewId and carries no user information.
- Set `Referrer-Policy: same-origin`: the preview URL containing the token is sent as a Referer only to this site, and third parties and `backendUrl` never receive it. Based on that, the gateway answers with a 303 back under `/preview/<token>/` for any full-page navigation from a preview page to the root path that the history shim did not catch (links opened in a new tab, POST forms, and `location.href` in browsers without the Navigation API). A `<meta name="referrer">` in the page itself is always rewritten to `same-origin`.
- Access logs record only a prefix of the token hash, never the full URL.
- A session can carry `backendUrl`; the gateway injects it and redirects cross-site and `/api` requests to that origin by interception.

### 13.3 iframe

```html
<iframe
  src="/preview/<token>/"
  sandbox="allow-scripts allow-forms allow-modals allow-downloads allow-same-origin"
  referrerpolicy="no-referrer"
></iframe>
```

Path-based hosting must enable `allow-same-origin`, otherwise Vite ESM cannot load. Do not add `allow-top-navigation`. Clipboard, camera, microphone, and geolocation are not granted by default.

The cost is that the preview shares an origin with the platform: preview scripts can operate on the outer Studio page (read and write the DOM, and call platform APIs as the signed-in user through `parent.fetch`), and the CSP `connect-src` constrains only the preview document itself.

### 13.4 Static responses

- No directory listings.
- Exact MIME types, with `X-Content-Type-Options: nosniff`.
- HTML allows only the configured AgentFlow main site as `frame-ancestors`.
- Static hashed assets can be cached as immutable; HTML uses no-cache.
- With `SPAFallback=true`, fall back to the index only when no file matches and Accept includes HTML.
- Inject a history shim before `</head>`: addresses that SPA routing writes by `/` are pulled back under `/preview/<token>/`. The gateway scans the preview bundle, and only bundles that use `pushState`/`replaceState` have their address temporarily swapped to the prefix-stripped path at startup, until the router first writes to history or registers a `popstate` listener (with a fallback of 10 seconds after load); on back and forward navigation the prefix is stripped only while the event is being dispatched. Bundles without routing always keep the prefixed address.
- The shim rewrites full-page navigations to same-origin paths outside the prefix so they go under the prefix: left-clicks on links (all browsers), and `location.href`/`replace`/`reload()` and GET forms (Navigation API). Before leaving, it restores the current history entry to the prefixed address so that going back does not land on the platform.
- Reject encoded traversal, double encoding, NUL, and symlinks.
- Do not allow preview content to set cookies through response headers.
- Screenshot/preview fetches carry no platform credentials.

With path-based hosting, `location.pathname` has only one value: the app wants `/about`, while the address bar, refresh, and Referer want `/preview/<token>/about`. The shim can only pick one of the two for a while, with these known limitations:

- If application code reads `location.pathname` directly after startup, it gets the prefixed path.
- For a bundle with routing, before the router starts, the address bar of a standalone window shows the prefix-stripped address, so refreshing or copying the address in the browser lands on the platform; a router that still has not started 10 seconds after load reads the prefixed path.
- During startup, opening a link in a new tab, submitting a POST form, and script navigation in browsers without the Navigation API still land on the platform.

A separate preview host naturally solves absolute `/assets/*`, frontend routing, and service worker base path problems, and is more compatible than a path-based proxy.

## 14. Studio interaction

Run details tabs:

```text
[Overview] [Live trace] [Worker logs] [Workspace] [Frontend preview] [AI evaluation]
```

States:

- Not configured: hide the tab, or show "This LOOP doesn't declare a frontend preview".
- `pending/archiving`: show the generation progress and the source path.
- `ready`: show the iframe, a standalone window, refresh, and copy preview URL.
- `failed`: show a redacted error without affecting access to ordinary deliverables.
- `expired`: show the screenshot, the expiry time, and a "Rebuild" entry point (a later capability).
- Runner offline: show why it is unavailable and the final timeout time.

Workspace and preview must be clearly distinguished:

- "Workspace": the running process, read-only code, following the workspace lifecycle.
- "Frontend preview": the delivered result, an independent asset, following the Preview TTL.

The frontend must not guess from the run state whether a preview exists; always read `GET /api/runs/:id/preview`.

## 15. Screenshot

A screenshot is the degraded display of a preview and must not depend on the workspace staying around. After a preview is ready, a separate screenshot worker should:

1. Open the Preview Gateway URL with Playwright.
2. Wait for network idle, or at most 15 seconds.
3. Use a fixed viewport (for example 1440×900).
4. Save a PNG/WebP to PreviewStore.
5. Write `screenshot_key`.

A screenshot failure does not affect preview ready. Even after the bundle expires, the screenshot can be kept longer along with the run. Do not install a browser in the agent's run container to take screenshots; that would grow the sandbox image and writable layer.

## 16. Service-style previews: Phase 2

Support Next.js SSR, Nuxt SSR, and Node services only after static previews are stable.

### 16.1 Deliverable

Do not keep the original sandbox container. Build and push an OCI image instead:

```text
workspace
  -> docker/buildkit build
  -> push preview registry
  -> record immutable image digest
  -> delete workspace and build container
```

A dedicated registry must be configured; keeping the image only on the Runner is not enough, otherwise the preview cannot be recovered after the Runner is decommissioned, replaced, or its disk is cleaned.

We can add:

```go
type ServicePreviewContract struct {
    DockerfilePath string
    BuildContext   string
    ContainerPort  int
    HealthPath     string
    StartupTimeout int
    IdleTimeout    int
}
```

### 16.2 On-demand start

When a user opens the preview:

1. Create a `PreviewRuntimeSession`.
2. Pick the original Runner or a dedicated preview runner.
3. Pull the pinned digest.
4. Start a credential-free, read-only-rootfs, resource-limited container.
5. Wait for the health check.
6. The Preview Gateway proxies HTTP/WebSocket.
7. Stop the container after 10 minutes without access.

### 16.3 Runner tunnel

A remote Runner's container IP is unreachable from the browser. Extend the existing Runner WebSocket control channel with a multiplexed preview tunnel:

```text
Browser
 -> Preview Gateway
 -> runner control websocket
 -> Runner local reverse proxy
 -> preview container:port
```

The protocol needs request/session IDs, HTTP header/body streaming, WebSocket binary streaming, backpressure, cancellation, and rate limiting. Do not stuff a complete HTTP body into a single JSON control message.

Local control-plane execution can use `httputil.ReverseProxy`; both paths should share the same authorization and header-sanitizing policy.

### 16.4 Proxy requirements

- Support WebSocket Upgrade.
- Sanitize hop-by-hop headers, `Set-Cookie`, `Location`, and external redirects.
- Limit request/response bodies, connection count, bandwidth, and maximum connection time.
- Disable outbound networking by default, or use a preview-specific egress policy.
- Do not inject the run's Git, CodeBuddy, or MCP credentials.
- Containers use a separate network, run as non-root, drop capabilities, and set no-new-privileges.

## 17. Full-stack Preview Environment: Phase 3

Frontend + backend + MySQL/Redis is already a temporary deployment, not an ordinary frontend preview, and must be an explicit opt-in:

- A separate Preview Environment definition.
- Use synthetic test data or declarative seeds; never copy a production database.
- Default TTL of 24 hours.
- Per-project concurrency and total capacity limits.
- Forcibly destroy compute, volumes, DBs, and caches at expiry.
- Keep only the screenshot, metadata, logs, and a build summary.

For this phase we suggest Kubernetes/OpenSandbox rather than continuing to extend single-host Docker special cases.

## 18. Suggested API

```text
GET    /api/runs/:id/preview
POST   /api/runs/:id/preview/session
POST   /api/runs/:id/preview/rebuild       # later
DELETE /api/runs/:id/preview/session/:sid
DELETE /api/runs/:id/preview               # admin/owner
```

Example response:

```json
{
  "id": "preview-run-123",
  "runId": "run-123",
  "kind": "static",
  "status": "ready",
  "entryFile": "index.html",
  "fileCount": 142,
  "compressedSize": 5242880,
  "expandedSize": 18350080,
  "screenshotUrl": "/api/runs/run-123/preview/screenshot",
  "expiresAt": "2026-09-26T10:00:00Z",
  "lastAccessedAt": "2026-09-19T10:00:00Z"
}
```

Preview content does not go through `/api`; the preview host resolves it from the session token.

## 19. GC, quotas, and idempotency

Periodic background jobs handle:

- Ready/failed previews with `expires_at <= now`.
- PreviewStore objects that no database row references.
- Temporary files from uploads in progress.
- Runtime containers that are stopped but not deleted.
- Preview images in the registry that nothing references.
- Workspace cleanup holds that have timed out.

Deletion order: `mark deleting -> stop runtime -> delete blob/image/screenshot -> mark deleted`. Every step must be idempotent and able to resume after a process restart.

Provide at least:

- Compressed and expanded size per preview.
- Total preview bytes per project.
- Concurrent archives per user.
- Running service previews per project.
- Runner upload rate.
- Preview Gateway concurrent connections and bandwidth.
- Maximum TTL and Pin permission.

When a quota is exceeded the preview fails, but by default the already successful business run is not rolled back.

## 20. Observability

Run timeline events:

```text
preview.archive.queued
preview.archive.started
preview.archive.uploading
preview.archive.ready
preview.archive.failed
preview.session.started
preview.session.stopped
preview.expired
preview.deleted
```

Metrics:

- Preview generation success rate and duration at P50/P95.
- Bundle compressed and expanded size.
- Storage usage per project.
- Session startup time, active sessions, and idle-stop count.
- Gateway HTTP 5xx / WebSocket disconnects.
- How long the preview hold delays workspace cleanup.

Logs must not contain full access tokens, sensitive headers, or preview page bodies.

## 21. Phased implementation

### Phase 0: contract and storage foundation

- Add `PreviewContract`, `run_previews`, `preview_blobs`, and Repo CRUD.
- Implement the MySQL `PreviewStore`, with no local-directory switch.
- Previews are on by default; do not add `AGENTFLOW_PREVIEW_ENABLED`.
- Without a contract, leave the current cleanup behavior unchanged.

### Phase 1: static preview MVP

- Support only `kind=static`.
- Implement the local Preview Finalizer.
- Implement the Runner `archive_preview` and streaming upload.
- Add the cleanup hold, timeouts, and startup recovery.
- Serve statics at the path `/preview/{token}/`, without a separate origin.
- Add a "Frontend preview" tab to Studio.
- No screenshots and no runtime containers yet.

### Phase 1.5: screenshots and GC

- A screenshot worker.
- TTL and quota GC.
- The run overview shows the screenshot.
- The screenshot is still shown after the preview expires.

### Phase 2: service-style previews

- OCI registry delivery.
- Preview runtime session.
- HTTP/WebSocket proxy.
- Runner multiplex tunnel.
- Idle stop and resource limits.

### Phase 3: complex environments

- Declarative dependent services and seeds.
- Kubernetes/OpenSandbox scheduling.
- Volume/DB lifecycle and cost governance.

## 22. Suggested code layout

Add:

```text
internal/domain/preview.go
internal/repo/previews.go
internal/preview/store.go
internal/preview/store_local.go
internal/preview/archive.go
internal/preview/service.go
internal/httpapi/run_preview.go
internal/httpapi/preview_gateway.go
internal/runner/preview_archive.go
```

Modify:

- `internal/domain/workflow.go`: add `PreviewContract`.
- `internal/domain/run.go`: optionally add a lightweight preview summary.
- `migrations/schema.sql`, `internal/repo/models.go`, `internal/repo/automigrate.go`: table structure.
- `internal/engine/engine.go`: on success, create the preview finalization first, then clean up according to the hold.
- `internal/repo/runs.go`: cleanup eligibility/hold queries.
- `internal/engine/runner_dispatch.go`: create the preview archive task.
- `internal/domain/runner.go`: add the action/spec, without reusing the text artifact map.
- `internal/runner/daemon.go`: perform safe directory archiving and streaming upload.
- `internal/httpapi/server.go`: management API, Runner upload, and preview host routes.
- `web/app.js`, `web/platform.css`: the preview tab and state UI.
- `docs/architecture.md`, `README.md`: lifecycle and deployment requirements.

## 23. Test matrix

### 23.1 Archive security

- A normal Vite/React `dist/`.
- SPA history fallback.
- Empty directory, missing index, oversized file, too many files.
- symlink/hardlink/pipe/device.
- `../`, absolute paths, URL-encoded traversal, double encoding.
- The workspace is modified or deleted during packaging.
- Identical content produces the same hash.
- The archive contains no `.git`, no files outside the directory, and no credentials.

### 23.2 Lifecycle

- A successful run without a preview is still cleaned up immediately.
- The workspace is cleaned up only after the preview is ready.
- The hold is released after the preview fails or times out.
- A cancelled run generates no preview and is cleaned up immediately.
- A failed run keeps its existing retry workspace.
- A service restart recovers pending archives and cleanups.
- A repeated finalizer, Runner completion, and GC are all idempotent.

### 23.3 Runner

- An archive task can access only `runs/<runId>`.
- A mismatch among Runner/Run/Preview/token is rejected.
- Upload interruption and retry.
- The server aborts reading when a limit is exceeded.
- The workspace is released on timeout after the Runner goes offline.
- `cleanup_run` is dispatched only after the preview succeeds.

### 23.4 Gateway security

- The preview and the main site have different origins.
- Preview scripts cannot call the AgentFlow API.
- Session token expiry, revocation, and failed guessing.
- No directory listings and no symlink escape.
- MIME, nosniff, CSP, frame-ancestors, Referrer-Policy.
- The main site's cookies are not sent to the preview host.
- A user from another project cannot create an access session.

### 23.5 UI

- The building/ready/failed/expired states.
- The iframe and the standalone window.
- The workspace is cleaned up but the preview is still available.
- The preview has expired but the screenshot is visible.
- Switching runs destroys the old iframe/session.

## 24. Acceptance criteria

Before the static MVP is enabled by default, it must satisfy:

1. The workspace and Docker sandbox of a successful frontend run are still deleted under the existing policy.
2. `dist/` can still be previewed after the workspace is deleted.
3. Both local and Runner runs can generate the same kind of preview.
4. The preview page is strictly cross-origin from the main site and cannot read or use the main site's identity.
5. Absolute `/assets/*`, SPA routing, and common static frameworks work correctly.
6. An archive failure does not block workspace cleanup indefinitely.
7. Large files, path traversal, symlinks, and zip bombs are rejected.
8. The blob is reclaimed when the TTL expires, and the database state is auditable.
9. Turning the feature flag off fully restores current behavior.
10. Preview binaries are never written to MySQL `run_artifacts.content`.

## 25. Execution order for implementing agents

1. Implement `PreviewContract`, `run_previews`, and `PreviewStore` first; do not start with the iframe.
2. Write a failing test for the current `finish -> cleanup`: the workspace must not be deleted while a preview is pending.
3. Finish the local static archive and verify that the existing cleanup is triggered after ready.
4. Implement the separate preview origin and its security tests, then wire up the Studio tab.
5. Implement the Runner streaming archive/upload; do not go through the existing 1MB artifact JSON.
6. Add GC, quotas, and restart recovery.
7. Design the service preview tunnel only after the static path is stable; do not mix dynamic port scanning and a Docker runtime proxy into the MVP.
