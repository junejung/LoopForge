import { lfT } from "./i18n.js";
const states = {
  running: { state: "running", label: lfT("正在回复", "Replying"), icon: "arc-spinner", busy: true },
  // An external write is paused until the speaker answers: a still clock, not
  // a spinner, because nothing is running while the turn waits for a person.
  waiting_approval: { state: "waiting_approval", label: lfT("待审批", "Awaiting approval"), icon: "pending-approval" },
  // A finished reply no longer draws a check mark: the sidebar only flags
  // running, failed and waiting-for-the-reader states, so not every row
  // carries a "replied" check.
  completed: { state: "completed", label: lfT("回复完成", "Reply complete") },
  failed: { state: "failed", label: lfT("回复失败", "Reply failed"), icon: "alert" },
  // A manual stop is a finished state like a completed reply: the sidebar no
  // longer shows a stop square, which would leave stopped conversations with
  // an icon that looks clickable again.
  cancelled: { state: "cancelled", label: lfT("已停止回复", "Reply stopped") },
  interrupted: { state: "interrupted", label: lfT("回复已中断", "Reply interrupted"), icon: "warning" },
  idle: { state: "idle", label: lfT("当前没有生成中的回复", "No reply in progress"), icon: "chat" },
};

// A generation describes a model reply, never the completion of a project/task.
// Only the selected session supplies live generation/submission information.
// Pending external writes only count while a turn is still running: once it
// ends there is nothing left to approve.
export function sessionReplyStatus(session, { generation, busy = false, approvalCount = 0 } = {}) {
  const matching = generation && (!generation.sessionId || generation.sessionId === session.id);
  const value = busy
    ? approvalCount > 0
      ? "waiting_approval"
      : "running"
    : (matching && generation.status) || session.generationStatus;
  return states[value === "canceled" ? "cancelled" : value] || states.idle;
}

// A completed reply the reader has not opened yet carries a blue dot, as in
// Codex; once read, a completed row is quiet again.
const unreadState = { state: "unread", label: lfT("有新回复未读", "New reply unread"), dot: true };

export function sidebarReplyStatus(status, unread = false) {
  return unread && status.state === "completed" ? unreadState : status;
}

// Run sessions only earn a chip while something needs the reader: a running
// LOOP, a run waiting for a person, or a failure. Finished runs stay quiet; the
// title already says which LOOP they belong to.
const runStates = {
  running: { state: "running", label: lfT("运行中", "Running") },
  waiting: { state: "waiting", label: lfT("待处理", "Needs action") },
  failed: { state: "failed", label: lfT("失败", "Failed") },
};

export function runSessionState(session) {
  if (!session?.shared || !session?.runId) return null;
  const state = runStates[session.runStatus];
  if (!state) return null;
  return { ...state, label: session.runStatusLabel || state.label };
}

// The hover text of a history row. A run conversation's title says what the
// run does, so its LOOP and run state are named here instead of in the row.
export function sessionTooltip(session, { projectName = "", replyLabel = "" } = {}) {
  const run = Boolean(session?.shared && session?.runId);
  const title = session?.displayTitle || session?.title || lfT("新对话", "New conversation");
  const sop = run && session.sopName && !title.includes(session.sopName) ? session.sopName : "";
  return [title, projectName, sop, run ? session.runStatusLabel || replyLabel : replyLabel]
    .filter(Boolean)
    .join(" · ");
}
