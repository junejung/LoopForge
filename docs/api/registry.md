# Capability Registry API

For authentication and common status codes, see the [README](README.md). Every `GET` list on this page returns a complete JSON array without pagination, and every `PUT` saves or overwrites by `id`.

## Bootstrap snapshot

### `GET /api/bootstrap`

Returns the aggregate object Studio needs to initialize, with `200`:

```json
{
  "projects":[],
  "repositories":[],
  "agents":[],
  "rules":[],
  "skills":[],
  "mcpServers":[],
  "executors":[],
  "sandboxes":[],
  "workflows":[],
  "syncConfig":{},
  "scheduleJobs":[],
  "schedulerEnabled":true,
  "storage":{"driver":"mysql","database":true,"note":"..."}
}
```

Sensitive tokens on projects and repositories are redacted. The Agents here are a catalog summary: large fields such as prompt, interventions, artifactOutputs, and verification are omitted, leaving only the identity, a description summary, executor/model, rule/skill/MCP references, and a simplified loop. To get the full definition, call the Agent detail endpoint.

```bash
curl -u "$AGENTFLOW_USER:$AGENTFLOW_PASS" "$AGENTFLOW_URL/api/bootstrap"
```

## Agents

Core fields of an `AgentDefinition`:

```json
{
  "id":"agent-dev",
  "name":"Developer Agent",
  "version":1,
  "description":"Implement development tasks",
  "prompt":"Read the task input {{input}} and the relevant source, then make the smallest complete change...",
  "rules":["rule-secure"],
  "skills":["skill-go"],
  "mcpServers":["gongfeng"],
  "executorId":"codebuddy",
  "model":"model-name",
  "loop":{"enabled":true,"maxIterations":3,"exitCondition":"all_gates_pass","onExhausted":"human"},
  "interventions":[],
  "artifactOutputs":[],
  "verification":[]
}
```

### `GET /api/agents`

Returns the full `AgentDefinition[]` with `200`. With `projectId`, it returns only that project's roles plus roles that other projects have explicitly shared; legacy roles with no owner are not returned as global roles.

### `PUT /api/agents`

`id`, `name`, and `projectId` are required (when updating an existing role, its current `projectId` can be reused), and a `version` of `0` becomes `1`. Success returns `200` with the saved Agent; storage and version errors return `400`.

```bash
curl -u "$AGENTFLOW_USER:$AGENTFLOW_PASS" -X PUT \
  -H 'Content-Type: application/json' \
  -d '{"id":"agent-dev","name":"Developer Agent","projectId":"platform","version":1,"rules":[],"skills":[],"mcpServers":[],"loop":{"enabled":false},"verification":[]}' \
  "$AGENTFLOW_URL/api/agents"
```

### `GET /api/agents/{id}`

Returns the full Agent with `200`; a missing Agent returns `404`.

### `GET /api/agents/{id}/revisions`

Returns the Agent's `DefinitionRevision[]` with `200`; a missing Agent returns `404`. A revision has `id`, `kind`, `entityId`, `version`, `revision`, `name`, `summary`, `payload`, and `createdAt`.

### `GET /api/agents/{id}/revisions/{revisionId}`

Returns one historical version that belongs to the Agent; returns `404` when it does not exist or does not belong to the Agent.

### `POST /api/agents/{id}/revisions/{revisionId}/restore`

No request body. Success returns `200` with the restored Agent; a missing Agent returns `404`; an invalid revision or a failed restore is usually `400`.

### `DELETE /api/agents/{id}`

Deletes a role definition. Precondition: the role is not referenced by any flow and is not shared; otherwise it returns `409` with the reason. Success returns `204`; a missing role returns `404`.

## Rules and skills

### `GET /api/rules`

Returns `RuleDefinition[]` with the fields `id`, `name`, `projectId`, `shared`, `description`, `content`, `priority`, and `updatedAt`, with `200`. The `projectId` query parameter limits the result to that project's assets.

### `PUT /api/rules`

`id`, `name`, and `projectId` are required. With `shared=true`, other projects can use the rule read-only; sharing cannot be turned off while a shared role still references it. Success returns `200 {"ok":true}`; failures return `400/404/409`.

### `DELETE /api/rules?id={id}`

Deletes a rule. Precondition: it is not shared and not referenced by any role; otherwise `409`. Success returns `204`; a missing id returns `400`; a rule that does not exist returns `404`.

### `GET /api/skills`

Returns `SkillDefinition[]` with `200`. The `projectId` query parameter limits the result to that project's assets. The file list comes from `fileRefs`, and the body is downloaded through `GET /api/skills/:id/files/SKILL.md`.

### `PUT /api/skills`

`id`, `name`, and `projectId` are required. On creation, for older clients, `content` is still accepted and the server stores it as a `SKILL.md` file, with a per-file limit of 10 MiB. Updating an existing skill saves only the metadata. The `files` map is ignored; use `POST /api/skills/:id/files` to upload files.

With `shared=true`, other projects can use the skill read-only, and sharing cannot be turned off while a shared role still references it. Success returns `200 {"ok":true}`; failures return `400/404/409`.

### `DELETE /api/skills?id={id}`

Deletes the skill and its `skill_files` binary files. Precondition: it is not shared and not referenced by any role; otherwise `409`. Success returns `204`; a missing id returns `400`; a skill that does not exist returns `404`.

```bash
curl -u "$AGENTFLOW_USER:$AGENTFLOW_PASS" -X PUT \
  -H 'Content-Type: application/json' \
  -d '{"id":"rule-secure","name":"Security guidelines","content":"Never commit secrets","priority":100}' \
  "$AGENTFLOW_URL/api/rules"
```

## MCP servers

An `MCPServerDefinition` has the fields `id`, `name`, `description`, `transport`, `command`, `args`, `workingDirectory`, `installScript`, `fileRefs`, `url`, `environment`, `headers`, `authType`, `timeoutSec`, and `updatedAt`. `authType=github-token` means the runtime injects the requirement owner's GitHub token into the official GitHub MCP, and the asset itself must not store a personal token. The contents of uploaded stdio files are stored in `mcp_files`, and the payload keeps only the `fileRefs` list.

### `GET /api/mcp-servers`

Returns `MCPServerDefinition[]` with `200`.

### `PUT /api/mcp-servers`

`id` is required. With `transport=http`, an `http://` or `https://` URL is required; with `transport=stdio` or empty, `command` is required; `timeoutSec` ranges from 0 to 600. Success returns `200 {"ok":true}` and reloads the sync configuration; validation failures return `400`.

### `POST /api/mcp-servers/:id/files`

Uploads a stdio MCP folder or ZIP. The multipart file field is `files`, and folder relative paths are passed in a `paths` field in the same order. An upload batch replaces that MCP's entire file tree, and the content is stored in MySQL; limits are 1MB per file, 64MB in total, and at most 500 files. ZIP path traversal, absolute paths, and symlinks are rejected.

### `GET|DELETE /api/mcp-servers/:id/files/:path`

Downloads or deletes one uploaded file. After a delete, the MCP payload's `fileRefs` is refreshed to match.

### `POST /api/mcp-servers/import`

Bulk import. The request can be:

- a single MCP object;
- an array of MCP objects;
- `{"mcpServers": ...}` or `{"servers": ...}`;
- an object map keyed by server id.

Every entry is validated and saved one by one; success returns `200`:

```json
{"imported":2,"servers":[{"id":"gongfeng","name":"Gongfeng","transport":"http","url":"https://..."}]}
```

Invalid JSON, an empty list, or an entry that fails validation returns `400`. A duplicate `id` within one import (ignoring leading/trailing whitespace and case) also returns `400`, and the whole batch is not saved.

```bash
curl -u "$AGENTFLOW_USER:$AGENTFLOW_PASS" -X POST \
  -H 'Content-Type: application/json' \
  -d '[{"id":"docs","name":"Docs MCP","transport":"http","url":"https://mcp.example.com","timeoutSec":30}]' \
  "$AGENTFLOW_URL/api/mcp-servers/import"
```

## Executors

### `GET /api/executors`

Returns the read-only built-in CLI catalog (CodeBuddy, Codex, Claude Code, plus OpenCode, Cursor CLI, Antigravity, Kimi Code, Pi, DeepSeek Harness, and ZCode). CLIs cannot be added or modified through the API; models are set on the Agent, and the API key/base URL come from the personal settings of the requirement owner (the project Owner when none is set).

## Sandbox profiles

A docker sandbox's Dockerfile lives in the sandbox and is shared with it; there is no separate Dockerfile asset. A native sandbox has only environment variables and uses the tools already installed on the machine that actually runs it (the user's runner, a cloud Runner, or the platform host), with repositories cloned shared from that machine's repository cache. The old `/api/dockerfiles`, `/api/environments`, environment install scripts, and the `local` type have been removed; existing deployments must complete [sandbox migration 041](../deployment.md#migrating-existing-sandboxes-to-inline-assets) before starting the new version.

### `GET /api/sandboxes`

Returns `SandboxProfile[]` with `200`. The fields are `id`, `name`, `driver` (`native|docker`; saving `seatbelt` or `bwrap` is normalized to `native`, which resolves to seatbelt on macOS and bwrap on Linux at run time; a `local` row that has not been migrated also reads back as `native`), `dockerfile`, `readOnlyRootFS`, `environment`, and the optional `toolchain`, `cpuMillicores`, `memoryMiB`, and `storageMiB`. `toolchain` records the tools and versions inside the sandbox so Agents can choose a sandbox. `dockerfile` is `{content, files}`, where `files` holds the build context files (relative path -> content).

### `PUT /api/sandboxes`

`id` is required; success returns `200 {"ok":true}`, and validation or storage failures return `400`. `docker` must carry a non-empty `dockerfile.content`; `dockerfile` and `readOnlyRootFS` take effect only for `docker` and are discarded on save when changed to `native`. Keys in `files` must be safe relative paths, and variable names must not contain `=` or NUL. A `driver` of `local` returns `400`.

A Docker sandbox can set the integers `cpuMillicores`, `memoryMiB`, and `storageMiB`. `1000` millicores equal 1 core.
When set, CPU must be at least `10` millicores, memory at least `6` MiB, and storage at least `1` MiB.
Omit them or pass `0` to use the runner's configuration. When both are set, the smaller value is used.
`storageMiB` limits the container's writable layer, and is skipped automatically when the runner's Docker storage backend does not support quotas.
These three fields can be omitted or `0` for a native sandbox.

### `DELETE /api/sandboxes?id={id}`

Deletes a sandbox configuration. Precondition: it is not the built-in `generic-docker`, is not shared, and is not referenced by any LOOP; otherwise `409`. Success returns `204`.

```bash
curl -u "$AGENTFLOW_USER:$AGENTFLOW_PASS" -X PUT \
  -H 'Content-Type: application/json' \
  -d '{"id":"sandbox-go","name":"Go isolated environment","projectId":"my-project","driver":"docker","cpuMillicores":1500,"memoryMiB":2048,"storageMiB":8192,"dockerfile":{"content":"FROM golang:1.23\nWORKDIR /workspace\n"},"readOnlyRootFS":false}' \
  "$AGENTFLOW_URL/api/sandboxes"
```

`/api/sandboxes` manages only the configurations that LOOPs reference; it does not create, query, or reclaim runtime sandboxes, and sandbox reclamation is not a public API.
