# LoopForge RSI Workbench: Usage and Architecture

> The RSI (Recursive Self-Improvement) workbench takes the **LOOP (workflow)** as its core dimension. It automatically tracks the cost, efficiency, and quality metrics of every business run and, according to the user's **optimization priorities (P1 > P2 > …)** and **batch interval**, produces improved drafts of role prompts and rules. After isolated historical replay and a small-traffic canary, they are released safely, and you can roll back to any historical version with one click at any time.

---

## 1. Core idea and the three-stage loop

The RSI workbench boils the self-improvement of each LOOP down to a clear **three-stage loop**:

```mermaid
flowchart LR
    A["1. Monitoring (monitor)<br/>Continuously collect run metrics and trajectory anomalies"] -->|"Accumulated runs reach the batch size N<br/>or click 'Start optimization now'"| B["2. Optimizing (optimize)<br/>Generate a draft by P1>P2 priority<br/>+ isolated historical replay validation"]
    B -->|"Replay passes, human confirms 'Start canary'"| C["3. Canary (gray)<br/>50% of traffic compares old and new versions<br/>Keep comparing real business metrics"]
    C -->|"Confirm 'Release v(N+1)'"| A
    C -->|"Poor result, 'Stop canary'"| A
    B -->|"Replay fails / errors<br/>Show the specific reason and allow a retry"| A
```

- **Explicit on/off and independent configuration per LOOP**: automatic evolution is off by default for every LOOP (so an unconfigured LOOP cannot burn tokens unexpectedly after an upgrade), and you turn on the switch as needed. Priorities, batch interval, and analysis model are all managed per LOOP; the settings entry in the top right still keeps the L0-L3 autonomy levels for roles/rules and the pinned validation samples.
- **Every change is comparable, verifiable, and reversible**: besides the optimization proposals RSI generates automatically, changes made through **Chatbot conversation edits**, **manual asset edits**, and **version rollbacks** are also brought into the LOOP version trend and the Diff view.

---

## 2. UI and features in detail

### 1. Home: the LOOP evolution list (`#/evolution`)

Opening the "RSI Workbench" goes straight to the LOOP-level list. The top keeps just a refresh button, a status filter (`All / Monitoring / Optimizing / Canary`), and a name search. Each row shows the core state of one LOOP:

| Column | Description |
| --- | --- |
| **LOOP and latest analysis** | The LOOP name, the version currently in effect (`vN`), and a summary of the latest run's analysis (trajectory anomalies, a recent Chatbot change, or the reason the last optimization failed are called out directly on this row). |
| **Optimization priority · interval** | Shows the current optimization order and trigger interval with `›` (for example, `Save tokens › Fewer tool calls · every 5 runs`); hover to see the full `P1 > P2 > ...` chain, and click to open the settings dialog directly. |
| **Recent batch metrics** | Averages of the most recent statistics batch: **average tokens**, **average tool calls**, and the **LOOP composite score**. |
| **Status** | A badge for the current stage: `Monitoring` / `Optimizing` / `Canary` / `Sleeping` (3 consecutive no-gain runs put it to sleep automatically, and you can wake it manually at any time). |
| **Auto-evolution switch** | Starts and stops automatic evolution per LOOP; once paused it keeps collecting metrics but no longer starts new optimization proposals automatically. |

---

### 2. Optimization priority, batch interval, and a separate model

Click the preference pill of any LOOP on the home page, or the `Preferences · P1 ...` button at the top of the detail page, to open the settings dialog:

1. **Optimization priority (`P1 primary goal > P2 > P3 > P4`)**
   - Four core optimization dimensions to choose from:
     - **Reduce tokens (Save tokens)**: trim redundant context, repeated research, and useless output;
     - **Reduce tool calls (Fewer tool calls)**: reduce frequent repeated calls to the same tool and error retries;
     - **Shorten execution time (Faster runs)**: reduce serial rework between nodes and waiting time;
     - **Raise first-pass success (First-pass success)**: reduce failures and send-backs for rework, and raise the first-pass rate.
   - **Quick presets**: built-in `Save cost (Save tokens › Fewer tool calls)`, `Faster (Faster runs › Fewer tool calls)`, and `Stable (First-pass success › Save tokens)` set the order in one click.
   - **Ordering and conflict resolution**: selected items are pinned to the top by priority, with the first highlighted as **`P1 primary goal`**; you can adjust the order live with the **drag handle (`⋮⋮`)** or the **`↑` / `↓` buttons**. Unselected items sit below and are appended to the end when ticked.
2. **Runs per batch (1-100, default 10)**
   - Quick buttons `every 5 / 10 / 15 / 20 / 30 runs` and a custom input are provided.
   - When the new terminal business runs accumulated in the current batch reach this threshold, the background automatically triggers an optimization decision and proposal generation.
3. **Analysis and optimization model**
   - **Follow default** (uses the model of the person who saved the policy or the project default; background automatic jobs **do not use** the platform's shared CodeBuddy key by default, so unattended jobs cannot consume the shared quota);
   - or switch to **Custom**, and freely choose an executor (CodeBuddy / Codex / Claude Code, and so on) and a specific model for a single LOOP.

---

### 3. LOOP detail page (`#/evolution/sops/:workflowId`)

Click any LOOP to open its detail page, which has four parts from top to bottom:

#### (1) Header action bar and live status banner
- **Action bar**: `Preferences · P1 ...`, `Versions & rollback · vN`, `Start optimization now` (available while monitoring), and `View full proposal` (available while optimizing or in canary).
- **Status banner (all key states are shown openly; nothing stalls silently)**:
  - **Optimizing**: shows that a draft is being generated, or the progress of historical sample replay (`x/y` completed); once validation passes, it directly prompts "Optimization complete. Start the canary?" with a one-click `Start canary` button.
  - **Canary**: shows the traffic split (50% by default), the sample counts collected by the control and candidate groups and the verdict, with `Stop canary` and `Release v(N+1)` buttons.
  - **Last optimization did not pass**: if the asynchronous replay validation, a static check, or a model call fails, the specific error is called out at the top, with `View failure details` and `Retry optimization`.
  - **Threshold reached / still accumulating**: when `pending >= batchSize` is met, or a historical proposal just ended and new runs are accumulating, the banner shows the current count clearly.

#### (2) Five core metric cards
One screen shows 5 core metrics for the version in effect (compared with the previous version as an increase or decrease; green means improved and red means worse), and the **`P1 primary goal`** badge is marked on the matching metric card:

| Metric | How it is calculated |
| --- | --- |
| **LOOP score (0-100)** | If the batch has automatic evaluation results (`RunEval`), the average evaluation score is used directly; with no evaluation yet, a continuous weighted formula applies: a first-pass success is **65 points of outcome stability** + **35 points of continuous efficiency** (tokens 15 + tools 10 + duration 10); a success after rework counts efficiency at 0.6x; a failed run earns no efficiency points (8-18 points), which guarantees `failed < succeeded after rework < first-pass success`. |
| **Average tokens** | Total tokens of the batch's terminal business runs ÷ run count. |
| **Average tool calls** | Total tool calls in the batch ÷ run count. |
| **Average execution time** | Mean effective execution time in the batch. |
| **First-pass success rate** | First-pass successes without rework ÷ the batch's run count. |

#### (3) Tab 1: version history trend and recent canary data
- **Official version history**:
  - Switch among the 5 metrics for a Canvas line trend chart (adapts to light and dark themes automatically).
  - The version table below lists each official version's run count, score, tokens, tool calls, duration, and first-pass success rate.
  - If, with the workflow version number unchanged, an associated role/rule was changed through **Chatbot**, **manual edit**, or **rollback**, the system splits the current version into "before the change" and "after the change (such as `v2 · Chatbot` / `v2 · Rollback`)" points by change time, so the effect of the change can be compared at a glance.
  - Each row has a **`Roll back to vN`** or **`Version history / Choose a version to roll back to`** shortcut on the right.
- **Recent canary data**:
  - Shows the `old version → candidate` status of each canary round with a metric-by-metric comparison; click `Details` to expand and see whether each canary run was routed to the "old-version control" or the "candidate", along with its individual consumption.

#### (4) Tab 2: this change and its problems
- **Batch statistics evidence bar**: summarizes the batch's sample size, total tokens, total tool calls, average duration, and first-pass success rate.
- **Problems found this round**: problem cards, hit counts, and the matching optimization direction, ordered by the LOOP's optimization priority (`P1 · ...`, `P2 · ...`).
- **Files changed (side-by-side Diff)**:
  - By default it shows "before (original)" and "after (candidate)" in a **side-by-side (split) diff**, and you can switch to the "inline view" with one click.
  - With multiple changed files you can switch between tabs; when there is no RSI proposal in progress, the latest **Chatbot / manual change Diff** is also shown directly.

---

### 4. Version timeline and one-click rollback to a specific `vN`

Every release, Chatbot edit, manual edit, and rollback of any role prompt or rule is saved as an immutable version (`asset_versions`):

1. **Entry 1 (top button)**: click **`Versions & rollback · vN`** in the top right of the LOOP detail page to open the version timeline drawer; if the LOOP is linked to several roles or rules, you can switch between assets at the top of the drawer.
2. **Entry 2 (version history table)**: click **`Roll back to vN`** or **`Choose a version to roll back to`** directly on the right of the "version history trend" table.
3. **Compare and rollback behavior**:
   - In the drawer, click `Compare` on any historical version to first see the full Diff of `vN → current body`;
   - After you click `Roll back to this version` and confirm, the backend writes the body of `vN` back to the live asset and **appends** a new version record with `source = rollback` (no historical version is overwritten or deleted); completed run records are unaffected, and the page's trends and metrics refresh automatically.

---

## 3. Background automation

```mermaid
sequenceDiagram
    participant Run as Business run (terminal)
    participant Det as Automatic trajectory detection<br/>(sweepSOPDetections)
    participant Batch as Automatic batch trigger<br/>(sweepSOPBatches)
    participant Imp as Priority improver<br/>(runProposalJob)
    participant Rep as Isolated historical replay<br/>(StartEvolutionReplay)

    Run->>Det: Every 10s scan new runs of enabled LOOPs
    Det-->>Det: Check repeated steps / repeated tool calls / call failures
    Run->>Batch: Scan at startup / every 30s / on opening the workbench or saving a policy
    Batch->>Batch: Count this round's pendingRuns >= batchSize<br/>Resolve the execution identity (with the platform shared key as a fallback)
    Batch->>Imp: Build the layered priority prompt (P1 > P2 > ...)<br/>Pick the bottleneck role and representative samples by P1→P2
    Imp->>Imp: Generate candidate body + StaticCheck static guardrail validation
    Imp->>Rep: Strip business credentials and MCP, replay historical samples in isolation
    Rep-->>Batch: Replay done → enters "awaiting canary confirmation" or exposes the specific failure reason
```

### 1. Automatic trajectory detection
- The background `monitorSOPDetection` periodically scans new completed runs for every enabled LOOP policy, with no need for the old project-level master switch.
- The detection model is the one configured specifically for that LOOP, falling back to the default model when none is configured.

### 2. Automatically start optimization when the batch interval is reached
- **When it triggers**: one scan right when the service starts; a scheduled scan every 30 seconds in the background; an immediate check after a LOOP policy is changed (`GET /api/evolution/overview` stays strictly read-only, with no write side effects).
- **Explicit enablement per LOOP**: only LOOPs whose automatic-evolution switch is explicitly on (`Enabled = true`) are scanned; a LOOP that is unconfigured or has the switch off never triggers automatic optimization in the background or consumes tokens.
- **Failure debounce without losing samples**: if a proposal fails (`failed`), the run count accumulated in the current batch is not reset; after a 10-minute cooldown the system retries automatically (immediately if a new run completes or someone clicks "Retry optimization").
- **Project-level token budget pre-check**: a daily and a monthly RSI token budget can be set per project (`PUT /api/evolution/budget`); automatic batch triggers, automatic trajectory detection, and automatic reflective fixes all pre-check the budget first and automatically pause background triggers once it is exceeded.
- **Exponential sleep after consecutive no-gain runs, with manual wake-up**: after 3 consecutive optimizations of the same LOOP produce no meaningful gain (failure, replay/canary not meeting the bar, or being sent back), it automatically enters the **`Sleeping (sleeping)`** state, with the sleep interval growing step by step: **1 day → 3 days → 7 days → 14 days at most**; a user can click "Turn auto-evolution back on" in the list or on the detail page at any time to wake it and reset the backoff counter.
- **Strict identity and credential isolation**: background automatic detection, automatic batch optimization, and automatic reflective fixes use strictly only the identity of the write-access member who explicitly turned on or saved that LOOP's policy (`policy.UpdatedBy`), never borrowing the personal key of a read-only member (`viewer`) or any other member, and **by default do not allow automatic jobs to fall back to the platform's shared CodeBuddy key** (allowed only when operations explicitly sets `AGENTFLOW_EVOLUTION_AUTO_ALLOW_SHARED_KEY=true`).

### 3. How priorities actually shape the optimization result
1. **Prompt conflict resolution**: `SOPPreferencePromptGuidance` turns the user's ordering into explicit layered instructions: first make sure the **P1 primary goal** gets a real gain, optimize secondary goals only as a side effect and only if they do not harm a higher priority, and never break artifact correctness or acceptance gates.
2. **Bottleneck role selection**: when a LOOP contains several private roles, it compares each node's consumption (tokens / tool calls / execution time / failures and rework count) in `P1 → P2 → …` order and automatically locks onto the most critical role to optimize.
3. **Sample and problem ordering**: `BuildSOPPreferenceFinding` sorts by `P1 → P2 → …` across several levels to pick the most representative historical samples to feed the improver; the problem list on the detail page is likewise ordered by priority.

---

## 4. Security boundaries and replay isolation

To keep historical replay from causing side effects in the real business environment, the engine applies strict isolation and admission checks during the replay stage:

| Item | Isolation / check policy | Notes |
| --- | --- | --- |
| **Asset change scope** | Only the current project's **private role prompts and private rule bodies** may be changed | Shared or platform-level assets cannot be changed directly, to avoid cross-project contamination. |
| **Credential and tool isolation** | Replay automatically strips Git credentials, deployment credentials, project MCP, platform MCP, knowledge bases, and business notifications | Only model inference credentials are kept, and it runs in a separate temporary workspace. |
| **Command acceptance gate (`mode: "command"`)** | **Replay is allowed only in a cloud, unprivileged Docker sandbox, and the gate command is forced to run with `--network none`** | During replay the Agent container can still call the model API (business credentials and MCP have been stripped), but the command gate runs separately inside a temporary `--network none` (`--cap-drop=ALL`) container with only the replay workspace mounted; `native`, privileged containers, and remote Runners are always rejected. |
| **MR verification gate** | **Replay rejected** | Avoids checking or operating on a real MR during replay. |
| **Bound code repository (Git / MR)** | **Replay rejected** | The first release does not support historical replay of flows with a repository (Git / MR). |
| **Script / command / sub-LOOP nodes** | **Replay rejected** | Only flows made up of Agent nodes and approval nodes are allowed. |
| **Role lifecycle scripts (Hooks)** | **Replay rejected** | Prevents hook scripts from performing external writes. |
| **Per-node external credentials (`CredentialEnv`)** | **Replay rejected** | Prevents replay from reaching external production or test systems. |
| **Static check guardrail (`StaticCheck`)** | Enforced | Rejects candidates with an empty body, an unchanged body, an overlong body, a body that shrinks by more than 2/3, or that loses key placeholders such as `{{input}}`. |

---

## 5. Core API and code structure at a glance

### 1. Core LOOP-level API

| Method | Path | Purpose |
| --- | --- | --- |
| `GET` | `/api/evolution/overview?projectId=…&days=14` | Get the project's RSI overview and LOOP list (with status, priority, and recent batch metrics); a LOOP that has reached its threshold triggers the background check automatically |
| `GET` | `/api/evolution/sops?projectId=…&days=14` | Get the project's LOOP summary list |
| `GET` | `/api/evolution/sops/{workflowId}?projectId=…&days=14` | Get the LOOP detail (5 core metrics, version trend, canary rounds, problem list, side-by-side Diff, external change records, linked assets and version count) |
| `PUT` | `/api/evolution/sops/{workflowId}/policy` | Save a single LOOP's on/off switch, the ordered priority list `preferences`, the batch interval `batchSize`, and its dedicated `model` |
| `POST` | `/api/evolution/sops/{workflowId}/optimize` | Start a preference-driven optimization proposal for this LOOP right away |
| `GET` | `/api/evolution/assets/{kind}/{id}/versions` | Get the full version history and current body of a role/rule |
| `POST` | `/api/evolution/assets/{kind}/{id}/rollback` | Roll a role/rule back to the given historical `version` |
| `POST` | `/api/evolution/proposals/{id}/approve` | Start a canary (`mode: "canary"`) or a full release (`mode: "release"`) |
| `POST` | `/api/evolution/proposals/{id}/reject` | Reject a proposal or stop a canary |

For the lower-level proposal, queue, replay comparison, and sample endpoints, see [docs/api/evolution.md](api/evolution.md).

### 2. Frontend and backend modules

| Module | Main files | Responsibility |
| --- | --- | --- |
| **Domain model** | `internal/domain/evolution.go` | LOOP policy, metrics, version trend points, canary rounds, external edits, asset references, and proposal structures |
| **Metrics and algorithms** | `internal/evolution/sop_metrics.go`<br/>`internal/evolution/improver.go`<br/>`internal/evolution/replay.go` | LOOP scoring algorithm, version trend and external-edit splitting, priority prompt generation, multi-level sample ordering, compact Diff, and replay verdict |
| **Storage layer** | `internal/repo/evolution.go` | `EvolutionRepo` (LOOP policy, proposals, replays, immutable asset versions, run pins, external-edit version records) |
| **API and scheduling** | `internal/httpapi/evolution_sop.go`<br/>`internal/httpapi/evolution_jobs.go`<br/>`internal/httpapi/evolution_detection.go`<br/>`internal/httpapi/evolution.go` | LOOP list/detail/policy/optimize endpoints, automatic batch scanning, automatic trajectory detection, asynchronous proposal generation, and replay monitoring |
| **Engine replay isolation** | `internal/engine/evolution_replay.go` | Replay admission safety checks, credential/MCP stripping, and reuse of upstream node outputs that are unaffected |
| **Frontend workbench** | `web/app/evolution-sop.js`<br/>`web/app/evolution-sop.css`<br/>`web/evolution.js` | LOOP list, priority sorting dialog, detail page metrics/trend/canary/side-by-side Diff, version timeline drawer, and one-click rollback |

---

## 6. Troubleshooting

1. **A LOOP has run N times. Why has it not entered "Optimizing" yet?**
   - Open the LOOP's detail page and look at the top banner, or at the summary under its row on the home list:
     - **It says "Last optimization did not pass: …"**: automatic optimization was triggered but a specific condition blocked it (such as a bound code repository, an MR verification or script node, no usable model credentials, or a shared-asset role). Fix what it says and click "Retry optimization".
     - **It says "New runs still accumulating this round (x/N)"**: an already finished proposal consumed the older runs, and it triggers automatically once new runs reach `N`; you can also click "Start optimization now".
     - **The switch is off**: turn on the "Auto-evolution" switch on the right of the home page to resume.
2. **If I change a role prompt through Chatbot or by hand, will RSI notice?**
   - Yes. On save, the backend writes `asset_versions` automatically (marked `Chatbot edit` or `Manual edit`), the "version history trend" on the LOOP detail page automatically splits the metrics before and after the change, and the side-by-side Diff appears under "This change and its problems".
3. **After a release or an edit things got worse. How do I return to an earlier `vN`?**
   - On the LOOP detail page, click **`Versions & rollback`** in the top right, or click **`Roll back to vN`** on the right of the "version history trend" table; after you confirm, the old body is restored losslessly and a rollback version is recorded.
