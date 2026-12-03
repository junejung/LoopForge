import { test } from "vitest";
import assert from "node:assert/strict";
import { runSessionState, sessionReplyStatus, sessionTooltip } from "../src/session-status.js";
import { createLocalConversations } from "../src/local-conversation-fixtures.js";

test("the current generation corrects an old sidebar snapshot without borrowing another session's state", () => {
  const row = { id: "current", generationStatus: "running" };
  assert.equal(sessionReplyStatus(row, { generation: { sessionId: "current", status: "failed" } }).state, "failed");
  assert.equal(sessionReplyStatus(row, { generation: { sessionId: "other", status: "failed" } }).state, "running");
  assert.equal(sessionReplyStatus({ ...row, generationStatus: "completed" }, { busy: true }).state, "running");
  assert.equal(sessionReplyStatus(row, { generation: { status: "cancelled" } }).state, "cancelled");
});

test("a finished reply does not claim that a task is finished or infer approval from an unknown status", () => {
  assert.equal(sessionReplyStatus({ id: "one", generationStatus: "completed" }).label, "Reply complete");
  assert.equal(sessionReplyStatus({ id: "two", generationStatus: "future-provider-state" }).state, "idle");
  assert.equal(sessionReplyStatus({ id: "three" }).state, "idle");
});

test("a reply paused for an external write waits instead of spinning", () => {
  const row = { id: "current", generationStatus: "running" };
  const waiting = sessionReplyStatus(row, {
    generation: { sessionId: "current", status: "running" },
    busy: true,
    approvalCount: 1,
  });
  assert.equal(waiting.state, "waiting_approval");
  assert.equal(waiting.label, "Awaiting approval");
  // A static clock icon and no busy flag, so neither the header nor the sidebar keeps spinning.
  assert.equal(waiting.icon, "pending-approval");
  assert.equal(waiting.busy, undefined);
  // Without pending approvals it stays running; no approval state lingers after the turn ends.
  assert.equal(sessionReplyStatus(row, { busy: true, approvalCount: 0 }).state, "running");
  assert.equal(
    sessionReplyStatus(row, { generation: { sessionId: "current", status: "failed" }, approvalCount: 2 }).state,
    "failed",
  );
  // An unknown status is not inferred to be awaiting approval.
  assert.equal(
    sessionReplyStatus({ id: "x", generationStatus: "future-provider-state" }, { approvalCount: 3 }).state,
    "idle",
  );
});

test("a manually stopped reply leaves no stop mark in the session list", () => {
  const stopped = sessionReplyStatus({ id: "stopped", generationStatus: "cancelled" });
  assert.equal(stopped.state, "cancelled");
  assert.equal(stopped.icon, undefined);
  // States that need a look after a stop still carry an icon.
  assert.equal(sessionReplyStatus({ id: "failed", generationStatus: "failed" }).icon, "alert");
  assert.equal(sessionReplyStatus({ id: "cut", generationStatus: "interrupted" }).icon, "warning");
});

test("the initial browser-local conversations contain finished messages rather than fictitious active generations", () => {
  const rows = createLocalConversations({ id: 7, loginName: "local" }, "model-original");
  assert.ok(rows.length > 1);
  assert.ok(rows.every((row) => row.generationStatus === "completed" && row.messages.at(-1).role === "assistant"));
  assert.ok(rows.every((row) => row.model === "model-original" && row.userId === 7));
});

test("a run conversation only carries a chip while the LOOP needs a person", () => {
  assert.equal(runSessionState({ id: "chat", runId: "run-1" }), null);
  assert.equal(runSessionState({ id: "sop-1", runId: "run-1", shared: true, runStatus: "succeeded" }), null);
  assert.deepEqual(
    runSessionState({ id: "sop-1", runId: "run-1", shared: true, runStatus: "waiting", runStatusLabel: "Needs action" }),
    { state: "waiting", label: "Needs action" },
  );
  assert.equal(runSessionState({ id: "sop-2", runId: "run-2", shared: true, runStatus: "running" }).label, "Running");
  assert.equal(
    runSessionState({ id: "sop-3", runId: "run-3", shared: true, runStatus: "failed", runStatusLabel: "Run failed" }).label,
    "Run failed",
  );
});

test("hover text names a run conversation's LOOP and run state, a chat's reply state", () => {
  const run = { id: "sop-1", runId: "run-1", shared: true, displayTitle: "#24 Login redesign", title: "Backend delivery LOOP", sopName: "Backend delivery", runStatusLabel: "Done" };
  assert.equal(
    sessionTooltip(run, { projectName: "AgentFlow", replyLabel: "No reply in progress" }),
    "#24 Login redesign · AgentFlow · Backend delivery · Done",
  );
  assert.equal(sessionTooltip({ ...run, runStatusLabel: "" }, { replyLabel: "Replying" }), "#24 Login redesign · Backend delivery · Replying");
  assert.equal(sessionTooltip({ id: "c", title: "Plain chat", sopName: "x" }, { replyLabel: "Reply complete" }), "Plain chat · Reply complete");
  assert.equal(sessionTooltip({ id: "n" }), "New conversation");
  // A title already led by the LOOP does not repeat it.
  assert.equal(
    sessionTooltip({ ...run, displayTitle: "Simulated 90s flow · Oct 13 11:23", sopName: "Simulated 90s flow" }),
    "Simulated 90s flow · Oct 13 11:23 · Done",
  );
});
