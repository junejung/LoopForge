# Main Bot Flow Handoff and Delivery Acceptance

> Historical design record: the old role-group collaboration, group checklists, automatic follow-up, and the write entry point for switching back to a LOOP have been removed, and this document is no longer used to start or operate anything. For the current implementation and environment selection, see [Conversation workspaces](conversation-workspaces.md).

In free-form collaboration, `waiting` means waiting for further instructions; it does not imply a human approval gate. Node execution finishing, the verification result, and user acceptance are three independent facts.

- `runs_control_get` returns the current mode, the wait reason, the available actions, the nodes of the original LOOP that can be continued, and the acceptance evidence.
- `runs_group_sop` takes `{nodeId}`, archives the latest group-chat handoff, and continues from the given node of the original LOOP; existing files are not rolled back.
- `runs_group_complete` takes `{reason}` and accepts the collaborative delivery based on the user's explicit acceptance, without re-running the LOOP. It keeps the actual node executions, tests that did not run or failed, and the group members' execution history, and completes the run, task, issue, and operation task in a single transaction.
- `runs_group_sop_status` queries a background operation; `runs_group_sop_retry` retries a failed operation.

An operation that returns a job only means it was accepted. The bot should submit a short reply and end the round; the background work runs after the reply and the workspace save finish. Do not wait for the job in the same round. The current user message, the initiator, and the generation are bound by the conversation gateway and cannot be forged by the model through parameters. A canceled, replaced, or unfinished reply cannot advance the flow; an explicit retry binds to a new user message. An unattended scheduled task cannot call these three control write tools.

The acceptance evidence is stored in the run's `workflowSnapshot.groupCompletion`, including the initiator, the basis, the source conversation/generation/message sequence, and the time; the requirement's operation history also records the initiator and the basis. Acceptance does not turn tests that never ran into passes, and it does not mean the MR has been merged.

Before deploying, you can run `migrations/017_bot_sop_controls.sql` by hand to add the operation-type and message-source fields to the original handoff task table. The script creates no tasks and changes no historical data; environments whose columns AutoMigrate has already added do not need to run it again.

Regression tests use an in-memory test database by default. Setting `AGENTFLOW_BOT_SOP_TEST_MYSQL_DSN` lets them verify the full tool call, the transactional loop, duplicate requests, an explicit retry after cancellation, and the handoff timing on a dedicated local Docker MySQL. That test accepts only `127.0.0.1` and temporary databases with the `agentflow_handoff_jobs_test_` prefix, and needs no production credentials or model calls.
