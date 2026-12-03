import { useEffect, useMemo, useState } from "react";
import { api, parseReply } from "./api.js";
import { lfT } from "./i18n.js";

export const loopRunStatus = {
  succeeded: lfT("已完成", "Done"), running: lfT("运行中", "Running"), waiting: lfT("待确认", "Needs review"),
  waiting_approval: lfT("待确认", "Needs review"), pending: lfT("待执行", "Pending"), queued: lfT("排队中", "Queued"),
  failed: lfT("失败", "Failed"), canceled: lfT("已取消", "Cancelled"), cancelled: lfT("已取消", "Cancelled"),
  skipped: lfT("已跳过", "Skipped"), paused: lfT("已暂停", "Paused"),
};

export function loopRunStatusLabel(item, { step = false } = {}) {
  if (item?.pauseRequested) return loopRunStatus.paused;
  if (step && item?.status === "waiting_approval" && (item.activity?.includes("用户暂停") || item.activity?.includes("paused by user"))) // i18n:zh-compat
    return loopRunStatus.paused;
  if (step && item?.status === "succeeded")
    return /^(?:人工(?:通过|跳过)|Script skipped manually|Approved manually)/.test(item.activity || "") ? lfT("人工跳过", "Skipped manually") : lfT("执行完成", "Finished"); // i18n:zh-compat
  return loopRunStatus[item?.status] || item?.status;
}

export function openLoopRun(runId) {
  if (window.parent !== window) {
    window.parent.postMessage(
      { type: "agentflow-chat-open-view", view: "runs", runId },
      location.origin,
    );
  } else location.href = `/#/runs/${encodeURIComponent(runId)}`;
}

export function runFailureGuidance(node) {
  if (!["failed", "waiting_approval"].includes(node?.status)) return null;
  const error = node.error || "";
  const kind = node.recoveryState || node.failureKind || (/origin differs from the frozen clone url/i.test(error)
    ? "repository_snapshot_mismatch"
    : !node.gateResult && /(未收到 |未调用 |clear |^)submit_gate_result|without a terminal result/i.test(error) // i18n:zh-compat
      ? "missing_node_result"
      : "");
  if (kind === "repository_snapshot_mismatch") return {
    kind,
    reason: lfT("工作区连接的仓库地址与本次运行发起时保存的地址不同。", "The workspace repository URL differs from the one saved when this run started."),
    next: lfT("项目已更换绑定时，请按当前配置发起新运行。原运行重试或更新 LOOP 定义仍使用发起时保存的仓库。若绑定没变，请修复工作区后重试。", "If the project's repository binding has changed, start a new run with the current configuration. Retrying the original run or updating the LOOP definition keeps the repository saved at start. If the binding has not changed, fix the workspace and retry.")
  };
  if (kind === "missing_node_result") return {
    kind,
    reason: lfT("执行器退出前没有提交可验证的节点结果，流程停在这里。", "The executor exited before submitting a result this step could verify, so the flow stopped here."),
    next: lfT("先查看这次执行的产物和 Worker 日志，再重试当前节点。若反复发生，请核对角色与门禁配置。", "Check the artifacts and worker logs from this execution, then retry the current step. If it keeps happening, review the role and gate configuration.")
  };
  return null;
}

// runProblems lists what a person has to act on: failed nodes with their
// error and human gates with what they wait for. Mirrors assistantRunProblems
// in internal/httpapi/assistant_run_view.go.
export function runProblems(run) {
  if (
    !run?.nodes ||
    ["succeeded", "canceled", "cancelled"].includes(run.status)
  )
    return [];
  const defs = run.workflowSnapshot?.nodes || [];
  const ids = [
    ...defs.map((n) => n.id),
    ...Object.keys(run.nodes)
      .filter((id) => !defs.some((n) => n.id === id))
      .sort(),
  ];
  const out = [];
  for (const id of ids) {
    const node = run.nodes[id];
    if (!node || !["failed", "waiting_approval"].includes(node.status))
      continue;
    const def = defs.find((n) => n.id === id) || {};
    const gate = node.gateResult || {};
    const recovery = run.pauseRequested ? null : runFailureGuidance(node);
    let reason = "";
    if (recovery) reason = recovery.reason;
    else if (node.status === "failed")
      reason =
        (node.error || "").trim() ||
        (gate.reason || "").trim() ||
        lfT("节点失败但没有记录错误，可以打开节点查看执行过程", "The step failed but no error was recorded; open the step to see what ran");
    else
      reason =
        [gate.reason, gate.actionRequired]
          .map((s) => (s || "").trim())
          .filter(Boolean)
          .join(lfT("；需要处理：", "; action required: ")) ||
        (node.error || "")
          .replace(/^\s*agent requested human confirmation:\s*/i, "")
          .trim() ||
        (def.type === "approval"
          ? approvalWaitReason(run, id)
          : lfT("等待人工确认", "Waiting for human confirmation"));
    const waiting = node.status === "waiting_approval" && !recovery && !run.pauseRequested;
    if (node.status === "waiting_approval" && !waiting && !recovery) continue;
    out.push({
      key: [run.id, id, node.attempt, node.reworkCount, node.status].join(":"),
      runId: run.id,
      nodeId: id,
      nodeName: def.name || id,
      kind: waiting ? "waiting_approval" : "failed",
      // approval: a gate set in the LOOP; agent: the agent asked a person.
      ...(waiting
        ? { gate: def.type === "approval" ? "approval" : "agent" }
        : {}),
      reason,
      ...(recovery ? { recovery, technicalDetail: node.error } : {}),
      expected: {
        status: node.status,
        attempt: node.attempt || 0,
        reworkCount: node.reworkCount || 0,
      },
    });
  }
  return out;
}
// approvalWaitReason explains why an approval (manual gate) node stops the run.
// Mirrors domain.ApprovalWaitReason in internal/domain/approval_reason.go.
export function approvalWaitReason(run, nodeId) {
  const wf = run?.workflowSnapshot || {};
  const nodes = wf.nodes || [];
  const edges = wf.edges || [];
  const index = nodes.findIndex((n) => n.id === nodeId);
  if (index < 0) return lfT("等待人工确认", "Waiting for human confirmation");
  const node = nodes[index];
  const name = (id) => lfT(`「${nodes.find((n) => n.id === id)?.name || id}」`, `"${nodes.find((n) => n.id === id)?.name || id}"`);
  let upstream = edges
    .filter((e) => e.target === nodeId && e.source)
    .map((e) => e.source);
  let downstream = edges
    .filter((e) => e.source === nodeId && e.target)
    .map((e) => name(e.target));
  if (!edges.length) {
    upstream = index > 0 ? [nodes[index - 1].id] : [];
    downstream = index + 1 < nodes.length ? [name(nodes[index + 1].id)] : [];
  }
  const completedUpstream = upstream
    .filter((id) => run?.nodes?.[id]?.status === "succeeded")
    .map(name);
  const joinZh = (names) => names.join("、");
  const joinEn = (names) => names.join(", ");
  const sop = (wf.name || "").trim()
    ? lfT(`LOOP「${wf.name.trim()}」`, `LOOP "${wf.name.trim()}"`)
    : lfT("该 LOOP", "This LOOP");
  let text = lfT(`${sop}在这一步设置了人工门禁`, `${sop} has an approval gate at this step`);
  text += completedUpstream.length
    ? lfT(`：${joinZh(completedUpstream)}已完成，需要有权限的成员检查结果后确认`, `: ${joinEn(completedUpstream)} completed, and an authorized member needs to review the results and approve`)
    : lfT("，需要有权限的成员确认", ": an authorized member needs to approve");
  text += downstream.length
    ? lfT(`，确认后继续${joinZh(downstream)}`, `, then the run continues with ${joinEn(downstream)}`)
    : lfT("，确认后运行结束", ", then the run ends");
  if (node.rejectTo) text += lfT(`；不通过可打回到${name(node.rejectTo)}重做`, `; if rejected, it goes back to ${name(node.rejectTo)} for rework`);
  text += lfT("。", ".");
  const instructions = (node.taskPrompt || "").trim();
  if (instructions) text += lfT(`确认要求：${instructions}`, ` Approval instructions: ${instructions}`);
  return text;
}
export function conversationRunIDs(session) {
  const ids = new Set();
  const add = (id) => {
    if (typeof id === "string" && /^run-[\w-]+$/.test(id)) ids.add(id);
  };
  add(session?.runId);
  for (const message of session?.messages || []) {
    (message.runIds || []).forEach(add);
    for (const asset of message.assets || [])
      if (asset.kind === "run") add(asset.id);
    for (const ref of message.references || [])
      if (ref.type === "run") add(ref.id);
    if (message.role !== "assistant") continue;
    const reply = parseReply(message);
    for (const draft of reply.drafts || []) {
      if (
        !draft.saved ||
        !["runs_start", "issues_dispatch", "runs_retry"].includes(draft.tool)
      )
        continue;
      const result = draft.savedResult?.data || draft.savedResult;
      add(result?.runId);
      add(result?.id);
    }
    // Historical replies predate runIds metadata. Resolve only explicit run IDs,
    // then verify each against the server and the conversation's project.
    for (const match of (reply.message || "").matchAll(/\brun-[a-zA-Z0-9_-]+/g))
      add(match[0]);
  }
  return [...ids];
}

// A retired free-collaboration run or a chat workspace is where the assistant
// edits files, not a LOOP: it has no nodes and never finishes, so the panel's
// "LOOP runs" list showed it as "Needs review · 0/0 steps" — even for a
// conversation that is itself such a run. None of them are listed.
export function isConversationWorkspaceRun(run) {
  return Boolean(
    run &&
      (run.workflowId === "free-collaboration" ||
        run.workflowId === "conversation-workspace" ||
        run.kind === "workspace"),
  );
}

export function useConversationRuns(session, refreshKey = 0) {
  const [state, setState] = useState({ sessionId: null, runs: [] });
  const ids = useMemo(() => conversationRunIDs(session), [session]);
  const key = ids.join(",");
  useEffect(() => {
    let current = true,
      timer;
    setState((old) => ({
      sessionId: session?.id,
      runs:
        old.sessionId === session?.id
          ? old.runs.filter((r) => ids.includes(r.id))
          : [],
    }));
    const load = async () => {
      const rows = await Promise.allSettled(
        ids.map((id) => api(`/api/runs/${encodeURIComponent(id)}`)),
      );
      if (!current) return;
      const runs = rows
        .filter((r) => r.status === "fulfilled")
        .map((r) => r.value)
        .filter(
          (run) =>
            (!session?.projectId ||
              run.executionContext?.projectId === session.projectId) &&
            !isConversationWorkspaceRun(run),
        );
      setState({ sessionId: session?.id, runs });
      if (
        runs.some(
          (run) =>
            !["succeeded", "failed", "canceled", "cancelled"].includes(
              run.status,
            ),
        )
      )
        timer = setTimeout(load, 2500);
    };
    if (ids.length) void load();
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [session?.id, session?.projectId, session?.updatedAt, key, refreshKey]);
  return state.sessionId === session?.id ? state.runs : [];
}
