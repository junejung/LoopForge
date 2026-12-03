## Quickstart

### Install

Merge `templates/settings-hook.json` into `~/.codebuddy/settings.json` or `<project>/.codebuddy/settings.json`.

The following hooks must be enabled: `SessionStart`, `UserPromptSubmit`, `PreToolUse`, `PostToolUse`, `Stop`.

### Check the output

After one normal session, check:
- `.codebuddy/skills/agent-observability/logs/metrics.ndjson`
- `.codebuddy/skills/agent-observability/logs/.state.json`

### Specify data source paths (optional)

By default `build_dashboard_data.py` reads `<skill_root>/logs/metrics.ndjson` and `<skill_root>/logs/.state.json`. **Behavior is completely unchanged when no arguments are passed.**

To read from another location, override them with `--metrics-path` / `--state-path`:

```bash
python3 scripts/build_dashboard_data.py \
  --metrics-path ~/Downloads/metrics.ndjson \
  --state-path  ~/Downloads/.state.json \
  --out dashboard/dashboard-data.json
```

Notes:

- If both arguments are empty (or omitted), the defaults under `<skill_root>/logs/` are used.
- Paths support `~` expansion (as in the `~/Downloads/...` example above).
- `source.metrics_ndjson` / `source.state_json` in the output `dashboard-data.json` **report the paths actually read**, so after an override they point at the files you gave, which makes it easy to verify where the data came from.

Key fields:
- `event=tool`: tool latency, `skill`, `rule`
- `event=usage`: `tokens`, `model`, `cost_usd`
- `event=stop`: end-of-session flush and total cost

### Export the slowest tool calls (optional)

`--top-slow N` generates `dashboard-data.json` and additionally prints the N slowest `event=tool` calls to the **terminal** (tool name + latency in ms, sorted by latency descending). When you are looking for "which tool call slowed the session down", you no longer have to dig through the raw ndjson.

```bash
python3 scripts/build_dashboard_data.py --top-slow 5
```

Example output (printed after `wrote ...`):

```
top-slow 5 tool calls (by ms):
  1. Bash    4820ms
  2. Grep    1230ms
  3. Read     310ms
```

Notes:

- **Off by default**: without the flag nothing extra is printed, and the existing output is unchanged character for character.
- **Read-only**: the result is only printed to the terminal and never written to `dashboard-data.json`, so the output structure is identical to the default and the dashboard is unaffected.
- Only `event=tool` events are counted; a missing or non-numeric `ms` falls back to `0`, consistent with the rest of the dashboard's statistics.
- If `N` exceeds the number of tool events, all of them are shown without error; if there are no tool events, the section is not printed.

### Custom model pricing overrides (optional)

For models the built-in price table `config/pricing.json` does not cover (self-hosted models, internal code names, or newly released models not yet added),
`cost_usd` cannot be computed. You do not need to edit the built-in file to add prices for them; write an override file that contains **only the differences**.

**Where**: by default `<project_root>/.codebuddy/agent-observability/pricing.overrides.json`
(`<project_root>` is the directory that contains `.codebuddy/`, e.g. `/Users/me/my-project`).

It is deliberately placed **outside** the `skills/` tree, for three reasons:

- `scripts/build-classic-hosts.py` syncs the whole `.codebuddy/skills` tree to `.claude/` and `.cursor/`,
  so putting the file inside the tree would cause `--check` drift on every change and copy your prices into the generated host bundles;
- `config/pricing.json` is an asset shipped with the skill and later updates would overwrite it; the override file is not touched;
- it is a plain data file: delete or rename it to disable it, and nothing needs restarting (each hook invocation is a fresh process).

**Format**: keys are model names (matched case-insensitively, ignoring leading/trailing whitespace) and values are the fields to override.
Units are exactly the same as `config/pricing.json`: **USD / 1M tokens**, and only four fields are allowed:
`input`, `output`, `cache_read`, `cache_write`.

```json
{
  "my-model": { "output": 9.0 },
  "gpt-4o": { "output": 99.0 }
}
```

**Merging is field-level**: the file above only changes `output`. `my-model` keeps the built-in values for `input`/`cache_read`/`cache_write`
(if the built-in table has no `my-model`, fields you did not override count as 0), and `gpt-4o`'s `input` is still the built-in `2.5`.
You can add models that are not in the built-in table, but you **cannot remove** built-in models or fields (merging can only add, never subtract).

**Two environment variables** (both support `~` expansion):

| Environment variable | Effect | Priority |
|---|---|---|
| `AOBS_PRICES_PATH` | **Replaces** the whole base table (the built-in `config/pricing.json` is no longer read) | Low |
| `AOBS_PRICING_OVERRIDES_PATH` | **Layers** a patch on top of that base table, pointing at any path | High |

When both are set, the fields in the override file take effect last.

> ⚠️ **Applies to new events only; not retroactive**: `cost_usd` is written into `metrics.ndjson` at hook time,
> so after you add a price only usage events **generated afterwards** are priced with it; historical costs already on disk are not recomputed.

**Problems degrade silently**: if the override file does not exist, the JSON is invalid, the top level is not an object, or a field value is not a number,
the code falls back to the pure built-in price table in all four cases, with no error and no output, and the hook still exits 0
(otherwise a single formatting typo would break the whole hook chain). So "I changed it but it had no effect" usually means the file was not read.
Run a diagnostic first:

```bash
python3 - <<'PY'
import sys
sys.path.insert(0, "scripts")
from core import emitter
print("path   :", emitter.resolve_overrides_path())
print("loaded :", emitter.load_price_overrides())
print("gpt-4o :", emitter.load_prices().get("gpt-4o"))
PY
```

`path` is the location actually read (not the one you assumed); an empty `loaded` means the file was not read or every field was judged invalid.

**Hint on the dashboard**: item 4, "Model pricing", in the "Needs attention" card lists the models that **matched nothing in the price table**
(model name + number of usage events missing a cost). Models matched by fuzzy matching (longest substring) can be costed and do not appear there.
The fix is to add the model to the override file; when every model has a price, this item shows green.

### FAQ

- No logs: check the hook command path.
- Empty `ms`: usually an unpaired pre/post.
- No `usage`: `transcript_path` is missing, the tail has no usage, or the increment was already deduplicated.

### Known issues (unfixed)

- **The `raw_response` of failed tool events is often missing (a race between PostToolUse and the transcript being flushed to disk)**:
  Reproduced in a real CodeBuddy CLI scenario: a `Bash` call that deliberately fails (`exitCode=1`;
  the transcript's `function_call_result.providerData.toolResult.rawResponse` does carry
  `is_error:true`/`exitCode:1`/`tool_error_code`), yet the `tool` event finally written to `metrics.ndjson`
  has no `raw_response` field at all in its `tool_details`.
  Measured timestamps pin down the root cause: the PostToolUse hook recorded the call at `ts=...396.524`,
  but the `function_call_result` was actually flushed to the transcript at `timestamp=...396.609`,
  **85ms later**. At the moment the hook fired and scanned the transcript file, the CLI had not yet written the
  record containing the execution result, so `find_current_tool_context()` (`core/collector.py`) could only see the
  `function_call` (the request) and not the `function_call_result` (the result). It has been verified separately that the merge logic in
  `merge_tool_records()` / `tool_details_from_record()` is fine:
  once the data is really in the file, the complete `raw_response` is parsed correctly. The problem is purely that the read happens
  one step before the CLI writes to disk. `collect_transcript_entries()` uses a persisted incremental byte-offset
  cursor, and once this window is missed it never goes back to rescan in later calls, so the chance is lost for good. The direct consequence is that
  `tool_call_failed()` in `build_dashboard_data.py` (however its decision logic is changed) gets no
  data, so the "tool failure rate" and the `failures` list miss these fast-failing calls.
  To reproduce: have CodeBuddy run a command that is certain to fail quickly (such as `ls /path/does/not/exist`;
  the faster the command, the easier the reproduction, because the race window between hook firing and transcript flush is tighter),
  then check whether `tool_details.raw_response` exists on that `tool` event in `metrics.ndjson`,
  and compare the `timestamp` order of the `function_call` and `function_call_result` records in the matching transcript `.jsonl`.

  **Scope of impact (pinned down precisely, not guessed)**: `raw_response` has only two consumers in `build_dashboard_data.py`:
  `tool_call_failed()` (which feeds the `day.failures` count and `session.status` in `build_daily_and_sessions()`) and `build_failures()` (the data source of the
  "tool failure panel"). Measured on real data: only 2 of 107 tool events carried `raw_response`, and only
  `Bash` calls carry this field (other tools such as Read/Edit/Write/SendMessage never do and are not affected by
  this issue). When it is missing, `tool_call_failed()` defaults to "not failed", so the effect is **consistent
  under-reporting, never false alarms**: the tool failure rate, failure panel, and session status column may show "normal" and hide Bash failures that really
  happened. Turns, duration, dispatch, cost, tokens, skill/rule hits,
  devflow stage durations, and the session list itself are completely unaffected. It is a pure observability blind spot and does not affect how devflow actually
  runs.

  **Three fix attempts have all failed and all were rolled back (see "Fix directions tried and abandoned" below)**:
  The evidence that really blocks direction A is unusual: across three independent tests, as the budget grew from 160ms to 500ms to
  2000ms, the measured gap was each time exactly "a few tens to a hundred-plus milliseconds more than the budget" (206/564/2151ms).
  That does not look like waiting for a separate fixed delay; it looks more like **the hook's own synchronous wait blocking the CLI's flush to disk**,
  so the longer it waits, the later the result arrives. This causality has not been verified. Until it is, adding more synchronous waiting
  in the hook is most likely a dead end and is not recommended.

### Fix directions tried and abandoned (for future reference, to avoid repeating the same mistakes)

1. **Direction A: a synchronous bounded retry inside PostToolUse** (poll with `claim=False` until `raw_response` appears
   or a timeout, applied only to `tool_name=="Bash"`). Three real end-to-end verifications with budgets of 160ms/500ms/
   2000ms all failed, and the "gap ≈ budget + constant" pattern strongly suggests the waiting itself may slow down the CLI's
   flush to disk (see above). Do not increase the budget further until this causality is understood.
2. **Direction B: defer to a `pending_tool_emits` retry queue and fill in on the next hook trigger or session Stop**
   (probe with `claim=False`, then claim later with `claim=True`, to avoid consuming the call_id too early).
   The logic and unit tests pass, but end-to-end verification exposed a deeper, pre-existing architectural problem independent of this fix:
   `find_current_tool_context()` (the tool context lookup) and
   `emit_transcript_events()` (the usage token scan) share the same persisted byte-offset cursor
   (`core/state.py` keys it only by `(sid, transcript_path)`, not by purpose).
   `emit_transcript_events()` advances this cursor unconditionally on every `handle_post()`; once it moves
   past a section, any later tool-context retry within that range finds **no data at all**
   (not just a missing `raw_response`; even `call_id`/`arguments` are gone), which is worse than not fixing it.
   Verified for real twice: for both end-to-end test calls, `tool_details` was completely empty when finally written to disk.
   To make direction B viable, the tool context lookup first needs its own cursor, independent of the usage scan.
   That is a larger change that needs careful design, and no concrete plan exists yet.

For the implementation and rollback record of the two directions above, see the session memory (`project-agent-observability-raw-response-race`).
