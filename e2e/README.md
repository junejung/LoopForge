# Platform live test suite

Tests a real deployment: HTTP/API, runners, MySQL, model execution and browser pages. The default target is `http://127.0.0.1:8090`. Choose your own acceptance environment explicitly: the cases create, modify and clean up test resources.

```bash
cd e2e
npm ci
npx playwright install chromium
./run.sh unit     # Plain Node unit checks; no browser, platform or webtest dependency
./run.sh layout   # Isolated Chromium layout checks; no platform, login or webtest dependency
# Create an API token in the platform's personal settings first and pass it in through the current terminal environment.
export AGENTFLOW_E2E_BASE=http://127.0.0.1:8090
./run.sh api
./run.sh ui
```

### Run against the current code

To verify local changes that are not merged yet, use `local.sh`. It builds the currently checked-out code, starts a temporary platform, prepares a MySQL container, test users and tokens plus a local bare repository, and cleans everything up afterwards. The platform ships a built-in `generic-docker` sandbox; the cases create `e2e-native` on demand.

```bash
./local.sh                                         # All API cases
./local.sh api/30-runs.test.mjs api/35-runner-mode.test.mjs
AGENTFLOW_E2E_CODEBUDDY_API_KEY=ck_... ./local.sh api/40-model.test.mjs   # With a real model
./local.sh all                                     # API + UI
```

A fresh database has no knowledge base, generic templates or built-in roles, so assertions that depend on them are skipped locally. `local.sh` also enables a loopback-only acceptance login (`AGENTFLOW_LOCAL_LOGIN_USER`, for endpoints that accept only a web login session), creates a second, non-admin user B with its own token, and runs `migrations/001_run_obs_generated_columns.sql` once the tables are ready (migrations do not run at startup; without it the run-detail telemetry filter answers 400).

| Variable | Purpose |
| --- | --- |
| `AGENTFLOW_E2E_TOKEN` | API token of the test account. Must be provided explicitly; no other application's local configuration is read |
| `AGENTFLOW_E2E_TOKEN_B` | Token of a second **non-admin** user, used to verify the authorization boundaries for non-members, viewers, members and maintainers. These cases are skipped when it is unset; `local.sh` sets it automatically |
| `AGENTFLOW_E2E_BASE` | Acceptance environment, default localhost:8090 |
| `AGENTFLOW_E2E_MODEL` | Set to `1` explicitly to enable the paid model tests; off by default |
| `AGENTFLOW_E2E_MODEL_ID` | Model ID used by real agent nodes, for example `deepseek-v4.1-flash` |
| `AGENTFLOW_E2E_CLI_KEY` | Personal credential of the selected CLI for local runs |
| `AGENTFLOW_E2E_CLI_BASE_URL` | Optional custom model gateway for local runs |
| `AGENTFLOW_E2E_EXECUTOR` | Executor, default `codebuddy` |
| `AGENTFLOW_E2E_SANDBOX` | Sandbox used by LOOPs, default `e2e-native`: a native sandbox created automatically in the test project, where scripts run isolated on the deployment host (Linux needs bubblewrap) |
| `AGENTFLOW_E2E_MODEL_SANDBOX` | Sandbox used by the real-model cases; its image must contain the executor CLI. Defaults to `AGENTFLOW_E2E_SANDBOX` |
| `AGENTFLOW_E2E_REPO_CLONE_URL` | Repository cloned by the cases that need a code repository (read-only, never pushed). These cases are skipped when it is unset; `local.sh` points it at a local bare repository |
| `AGENTFLOW_E2E_REPO_BRANCH` | Baseline branch of that repository, default `main` |
| `AGENTFLOW_E2E_PROJECT` | Test project, default `e2e-auto` |
| `AGENTFLOW_E2E_VIEW_PROJECT` | Second project for the page walk-through, default `welcome` |
| `LOOPFORGE_TEST_USER` / `LOOPFORGE_TEST_PASSWORD` | Real password login for the UI; the user defaults to admin and the local password defaults to `.local/admin-password` |
| `AGENTFLOW_E2E_KEEP` | Set to `1` to keep the resources for diagnosis |
| `AGENTFLOW_E2E_KNOWN_ERRORS` | Regular expression. Temporarily ignores frontend errors that are already fixed but not yet deployed to the target environment, for example `'Content Security Policy'` |
| `E2E_CHROMIUM` | Optional Chromium path |

The API token and the UI login account must belong to the same user. Model keys are configured in the platform's personal settings, and the network environment must match the edition the key belongs to. The tests never write model keys into the test sources. Do not publish `.auth/`, raw failure traces or local credential files.

### Import model keys and Git tokens into a test deployment in bulk

Copy the configuration template to `.local/e2e-model-keys.json` (ignored by Git), or mount a private JSON file of the same format in CI. For each account fill in `apiKeys` and, optionally, the GitHub personal access token `gitToken`; passwords are read from the CI secret environment variable named by `passwordEnv`. Create the test accounts and set their passwords beforehand. Once the platform health check passes, run the following from the repository root (Node.js 20+). [Configuration template](model-keys.example.json)

```bash
export AGENTFLOW_E2E_BASE=http://127.0.0.1:8090
export AGENTFLOW_E2E_MODEL_KEYS_FILE="$PWD/.local/e2e-model-keys.json"
node e2e/setup-model-keys.mjs
```

If the pipeline already calls `node e2e/setup-auth.mjs`, pass the same environment variables to that step: it imports the credentials first and then creates the LoopForge test API token. Set `LOOPFORGE_TEST_USER` to choose the test account the token belongs to. Remote test platforms use HTTPS.

- The import is skipped when no file path is given, the file is empty, or all credential values are empty. Blank strings and `null` both count as empty, and the matching existing credentials are kept. An explicitly specified file that cannot be read, a configuration error, or a login or save failure exits non-zero.
- `gitToken` is saved as the `github.com` HTTPS Git credential of that test account. Importing again updates the same credential. To import only a Git token, omit `apiKeys`. The test deployment must support per-host Git credentials.
- `dsh` is DeepSeek Harness and `kimi` is Kimi Code. CodeBuddy can store only one key per account; iOA and the China edition use `ioa` and `internal` respectively. For the international edition set `""` explicitly; omit the environment field to keep the account's existing setting.
- The import only stores credentials. Real-model cases still need `AGENTFLOW_E2E_MODEL=1` and an executor and model ID chosen per case. The test deployment must support the CLI used in the configuration.

## Coverage

- `api/00-smoke`: health, rejection of anonymous and forged identities, token permission boundaries and about 40 read endpoints.
- `api/10-catalog`: CRUD for rules, skill files, MCP, environments, sandboxes, roles and LOOPs; revision/restore/clone, reference protection, template adoption and repository registration.
- `api/20-issues`: requirements, comments, audit, clarification gate, dispatch, close and reopen, deletion (a requirement with run history needs a confirmed forced delete, a running one is refused, and a finished one can be force-deleted).
- `api/30-runs`: script execution, artifacts and workspace, approve/reject, rework, retry, pause/resume, cancel, child LOOPs and SSE.
- The "child LOOP with a code repository" cases in `api/30-runs` and `api/35-runner-mode`: the parent flow writes a file, the child LOOP reads it and writes another, and the parent flow reads that; they also check that nodes made no commit and the remote was not pushed, on the platform host and on a runner respectively.
- `api/35-runner-mode`: downloads, starts and binds a real runner, verifies artifact handoff across nodes and failure scenarios, then restores the default runner.
- `api/36-cloud-pool`: the worker/execution-pool path and shared sandbox when there is no personal runner.
- `api/40-model`: a real model generates a file that a script verifies; an agent in a child LOOP edits the parent flow's code; run evaluation, assistant Q&A, session saving and SSE; a new project requested in a project chat is drafted without belonging to the current project, and after a confirmed draft the next turn does not repeat the write.
- `api/45-delivery-model`: four real model roles complete planning, a code fix, an independent review and delivery; real Python tests, manual approval and a code-hash check after acceptance.
- `api/50-platform`: knowledge review queue, collaboration and dispatch, scheduled tasks, assistant tasks, platform MCP, and no credential leaks. Retrieval cases are skipped explicitly when the external knowledge base is not configured.
- `api/60-spaces`: requirement conversations: creation validation, editing and pinning, main timeline and thread messages, linked requirements, artifact versions and sandboxed preview, members and invitations, read-only panel.
- `api/62-integrations`: notification bots (secret is write-only), external data sources and ingestion tokens, business domains and project assignment history, IM account binding (web login session only). No external IM is contacted.
- `api/64-auth-permissions`: the local acceptance login (loopback + same-origin only), personal tokens that can be managed only with a login session, logout, the read/write boundaries of non-members/viewers/members/maintainers, and assistant attachments visible only to the uploader.
- `api/68-workspace-edit`: manual takeover of a stopped run's workspace: not writable while running, viewers cannot take over, `expectedSha256` overwrite protection and path validation, edit relay between other members, diff projection, and `resume` at an approval point cannot skip the approval.
- `api/69-assistant-sessions`: saving AI conversations (the author cannot be forged), rename, linking a requirement (optimistic concurrency), branch and edit, archive, delete, and sharing and permissions of project conversations.
- `ui/01-views`: walks every page in the demo project and the test project under a real password session; checks page content, the console and failed requests, and never mocks the login endpoint.
- `ui/02-interactions`: create a requirement, see it in the list, open its drawer and start a script LOOP; reach the approval queue from the sidebar, fill in context and approve; run-detail approval and required-tab assertions; designer edit and save, plus an optional real AI analysis.
- `ui/03-workbench-settings`: the AI workbench conversation list (open, search, rename, archive, delete), the personal credential wizard (format validation, save, clear), creating and deleting bots, the bot page permissions seen by viewers and members, and domain management editing with duplicate-identifier blocking.
- `public/`: public login, language/theme, real script approval, and regressions for the home draft and real-model chat; see the [run notes](public/README.md).

## Running a single file and artifacts

```bash
node --test --test-concurrency=1 api/40-model.test.mjs
npx playwright test ui/02-interactions.spec.mjs
npm run cleanup -- --all --dry-run
```

The HTML report and screenshots are written to `test-results/`; use `--output=<dir>` to write them elsewhere. Each file registers the resources it creates and cleans them up in reverse order; `run.sh` also runs a final sweep. The tests do not create external GitHub PRs/issues, write back to an external knowledge base, or send real enterprise notifications. Behavior that involves those services needs separate configuration and authorization, and a local pass cannot replace a live check against them.


Each `run.sh` invocation exports a unique `AGENTFLOW_E2E_RUN_TAG`. Its final sweep only removes resources belonging to that invocation. To inspect or clean an interrupted run, pass the same tag. `node cleanup.mjs --all --dry-run` lists the whole dedicated test project's leftovers; remove `--dry-run` only when no other suite is running there. Permission tests temporarily change fixture membership, so use separate projects for simultaneous acceptance runs. `api/05-cleanup-scope.test.mjs` protects an unrelated waiting workflow while sweeping another run.
