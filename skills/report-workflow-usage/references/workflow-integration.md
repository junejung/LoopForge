# Integrate the skill into a workflow

## External Agent workflows

Put the whole `report-workflow-usage` folder into the host's skill directory and mount it on the wrap-up Agent through whatever mechanism the host already has. In the workflow configuration, give that step:

| Input | Source |
|---|---|
| `AGENTFLOW_URL` | Address of the target platform |
| `AGENTFLOW_INSIGHT_TOKEN` | The CI / executor secret configuration; never put it in the node prompt |
| `AGENTFLOW_USAGE_FILE` | Absolute path of the final summary file for this execution |

Instruction you can use as is for the wrap-up node:

> Use $report-workflow-usage to report the external execution summary named by AGENTFLOW_USAGE_FILE to the configured data source. Validate first and use only the host's real usage; keep the original status and the idempotency ID. Return the receipt; on failure, keep the file, mark it as waiting for a back-fill report, and leave the main task result unchanged.

Schedule it after the business execution has ended and the final usage has been written to disk. Success, failure and cancellation must all reach the host's finalizer / finally / always-run step. A plain "on success, go to the next node" edge cannot guarantee that a failed execution is reported; if the host is killed, only a later back-fill report can cover it.

If the last Agent's usage has to be included in the total, the host calls the script directly after that Agent exits. This also applies to CI workflows that have no Agent:

```sh
python3 "$USAGE_SKILL_ROOT/scripts/report_usage.py" --check
python3 "$USAGE_SKILL_ROOT/scripts/report_usage.py"
```

`USAGE_SKILL_ROOT` is the absolute path of the unpacked skill. The host generates the JSON according to `contract.md` and does not rely on any particular CI vendor's variables. The working directory of the execution and the skill directory may differ.

Suggested host integration (pseudocode; adapt it to your own executor):

```text
run the main workflow and keep its succeeded/failed/cancelled status
wait for the executor to write the final usage to disk
save a stable, complete summary JSON (record ID, execution ID and finish time all fixed)
in the wrap-up step, call the skill or the script
  accepted/duplicate -> record the receipt
  failure -> keep the file and schedule a back-fill report; the main task result stays unchanged
```

The skill context does not pass process environment variables on by itself: make sure the script process that runs the skill can see the variables above. Credentials may only be injected by the host in a trusted execution environment, and must not be printed in logs.

## Mount it in AgentFlow

The platform's existing inheritance chain is: **workflow node → role definition → Skills → the skill files inside the execution environment**.

1. Create a skill under "Skills"; the recommended ID is `report-workflow-usage`.
2. After saving, upload the whole skill folder or a ZIP; keep the relative structure of `SKILL.md`, `scripts/`, `references/` and `agents/`.
3. In the "Roles" entry used by the wrap-up node, select this skill, and bind that role to the workflow node.
4. Configure the environment variables on the executor/Runner that runs it, and hand the node the **summary file of the external execution**. Selecting the skill does not create credentials or collect final tokens automatically.

No new workflow-level `skills` field or automatic install logic was introduced; there is no need to migrate the workflow schema or seed data at startup.

Runs that AgentFlow executes itself are already counted natively in analytics. Use this skill only when the node is responsible for collecting and forwarding the execution facts of another external system, and never report a Run of this platform again. Do not mount the skill on every business node, which would report the same total repeatedly.
