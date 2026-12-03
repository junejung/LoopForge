---
name: report-workflow-usage
description: Report the real model usage of a finished external workflow execution to AgentFlow usage analytics. Use it in a wrap-up step after a workflow ends, or to back-fill or retry a report; supports multi-model summaries and project-scoped credentials. Not for re-reporting executions that AgentFlow already counts natively.
---

# Report external workflow usage

Read the complete execution summary provided by the host, validate it, then report it with this skill's script. By default, handle only the one execution the current workflow names explicitly.

## Workflow inputs

- `AGENTFLOW_URL`: base URL of the target AgentFlow.
- `AGENTFLOW_INSIGHT_TOKEN`: the data source token, injected by the host through a secret environment variable. Never put the token in prompts, command arguments, artifacts or logs, and never print environment variables.
- `AGENTFLOW_USAGE_FILE`: path of the final summary JSON file the host generated; you can also pass the file as an explicit argument.
- Python 3: the script depends only on the standard library.

When mounting the skill in a workflow, see [Workflow integration](references/workflow-integration.md). When you first produce or convert the input, read the [reporting contract](references/contract.md).

## Steps

1. Confirm the summary belongs to the external execution you were asked about and that its status is `succeeded`, `failed` or `cancelled`. Do not invent a separate "business execution" for the wrap-up node, and do not turn a successful report into a successful business result.
2. Use the real model usage returned by the executor/API. If the host already provides a file that matches the contract, use it as is; if it provides another format, convert it using only the field meanings you know. Do not estimate tokens, read other unrelated local sessions, or fill unknown usage with zeros. If real usage is missing, stop reporting and say which host data is needed; unknown cost may be `null` / `unknown`.
3. Run the scripts below from this skill's root directory. Script paths are relative to the skill root and the input file path is relative to the working directory; the working directory may differ from the skill directory.

```sh
python3 /absolute/path/to/report-workflow-usage/scripts/report_usage.py --check
python3 /absolute/path/to/report-workflow-usage/scripts/report_usage.py
```

In practice, replace the path with the root directory of the skill that is currently loaded. If `AGENTFLOW_USAGE_FILE` is not set, pass the path of the JSON file the host provided after the script. `--check` only validates the file; it does not use the network and does not need a token.

4. `accepted` or `duplicate` is a persisted success receipt. Return the report status, the record ID and the execution ID; do not claim that the business execution succeeded because of it. On failure, keep the original file and say it can be re-reported.

## Retries and limits

- Retrying with the same source, the same record ID and the same content is safe. Fix the record ID and execution ID before the first report; on a retry, do not refresh the time or IDs, and do not switch to another data source token.
- On network errors, 429 and 5xx the script tries at most 5 times by default; once they are used up, stop this report and leave it to the host's retry policy. 400, 401, 403, 409 and 413 are not retried automatically; for a 409, check the original facts and never generate a new ID to get around deduplication.
- Do not create data sources, widen user mappings, or change the workflow's main task result. At integration time, state which project's data source to use; once the user invokes this skill explicitly, or the host explicitly configures this reporting step, run it with the existing configuration without asking for confirmation each time.
- Only one source reports a given execution. Native AgentFlow Runs are already counted; never report the same Run again as an external execution.
- An Agent's final token counts are often complete only after that Agent exits. To include the wrap-up Agent's own consumption, the host must call the script after the session ends; never claim the full usage was reported while that Agent is still running.
