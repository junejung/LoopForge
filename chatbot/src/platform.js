import { lfT } from "./i18n.js";
export const isWorkflowDocument = (name) => /\.(?:md|markdown|txt|ya?ml|json)$/i.test(name || "");

export const actionNames = {
  runs_start: lfT("启动 LOOP", "Start LOOP"),
  runs_approve: lfT("批准节点", "Approve step"),
  runs_reject: lfT("退回节点", "Send step back"),
  runs_retry: lfT("重试节点", "Retry step"),
  runs_cancel: lfT("取消运行", "Cancel run"),
  runs_pause: lfT("暂停运行", "Pause run"),
  runs_resume: lfT("继续运行", "Resume run"),
  issues_dispatch: lfT("派发 LOOP", "Dispatch LOOP"),
  issues_save: lfT("保存需求", "Save requirement"),
  issues_import_tapd: lfT("导入 TAPD 需求", "Import TAPD requirement"),
  issues_chat_clarify: lfT("发起 AI 需求澄清", "Start AI requirement clarification"),
  issues_clarification_save: lfT("保存并回写需求澄清", "Save and write back clarification"),
  issues_delete: lfT("删除需求", "Delete requirement"),
  issues_comments_add: lfT("添加需求评论", "Add requirement comment"),
  issues_reopen: lfT("重新打开需求", "Reopen requirement"),
  workflows_save: lfT("保存 LOOP", "Save LOOP"),
  workflows_clone: lfT("复制 LOOP", "Clone LOOP"),
  workflows_publish: lfT("发布 LOOP", "Publish LOOP"),
  agents_save: lfT("保存角色", "Save role"),
  assistant_tasks_save: lfT("保存定时任务", "Save scheduled task"),
};
// Chinese puts the entity after the verb with no space; English writes "Save role".
const L = (zh, en) => ({ zh, en });
const entities = {
  agents: L("角色", "role"),
  workflows: L("LOOP", "LOOP"),
  projects: L("项目", "project"),
  repositories: L("仓库", "repository"),
  rules: L("规则", "rule"),
  skills: L("技能", "skill"),
  mcp_servers: L("MCP 服务", "MCP server"),
  schedule_jobs: L("平台定时任务", "platform scheduled task"),
  assistant_tasks: L("助手定时任务", "assistant scheduled task"),
  runs: L("运行", "run"),
  issues: L("需求", "requirement"),
  sandboxes: L("沙箱", "sandbox"),
  executors: L("执行器", "executor"),
};
const verbs = {
  save: L("保存", "Save"),
  delete: L("删除", "Delete"),
  publish: L("发布", "Publish"),
  clone: L("复制", "Clone"),
  start: L("启动", "Start"),
  cancel: L("取消", "Cancel"),
  retry: L("重试", "Retry"),
  pause: L("暂停", "Pause"),
  resume: L("继续", "Resume"),
  run: L("执行", "Run"),
  import: L("导入", "Import"),
  restore: L("恢复", "Restore"),
};
export const actionName = (tool) => {
  if (actionNames[tool]) return actionNames[tool];
  const match = tool?.match(/^(.*)_([^_]+)$/);
  if (match && entities[match[1]] && verbs[match[2]]) {
    const verb = verbs[match[2]];
    const entity = entities[match[1]];
    return lfT(verb.zh + entity.zh, `${verb.en} ${entity.en}`);
  }
  return tool ? lfT(`执行 ${tool}`, `Run ${tool}`) : lfT("未指定操作", "Unspecified action");
};
// The name a draft saves. A requirement's name is its title: an issue has no
// name field, so a "name" a model adds to an issues_* body is never stored.
export const draftName = (draft) => {
  const body = draft?.body || {};
  return draft?.tool?.startsWith("issues_") ? body.title : body.name || body.title;
};
export const visibleSidebarArtifact = (a) =>
  !a.draft ||
  !!definitionTarget(a) ||
  (!a.draft.saved &&
    !a.draft.resolved &&
    !a.draft.inherited &&
    a.draft.decision !== "rejected");

export function definitionTarget(artifact, projectId = "") {
  if (!["sop", "role"].includes(artifact?.kind)) return null;
  if (artifact.draft && !artifact.draft.saved) return null;
  const saved =
    artifact.draft?.savedResult?.data || artifact.draft?.savedResult;
  const asset = artifact.asset || saved;
  if (!asset?.id) return null;
  const project =
    asset.projectId || artifact.draft?.body?.projectId || projectId;
  return {
    id: asset.id,
    href: `/${project ? `?projectId=${encodeURIComponent(project)}` : ""}#/${artifact.kind === "sop" ? "flow" : "agents"}/${encodeURIComponent(asset.id)}`,
    label: artifact.kind === "sop" ? lfT("打开 LOOP 编排", "Open LOOP designer") : lfT("打开角色定义", "Open role definition"),
  };
}

// After a new project is created from a chat the user wants to keep working in
// it, but the chat stays bound to its own project and the assistant cannot
// switch it. Link to the Studio with the new project selected.
export function projectEntryTarget(draft, currentProjectId = "") {
  if (draft?.tool !== "projects_save" || !draft.saved) return null;
  const saved = draft.savedResult?.data || draft.savedResult || {};
  const id = saved.id || draft.body?.id;
  if (!id || id === currentProjectId) return null;
  return {
    href: `/?projectId=${encodeURIComponent(id)}#/collaboration`,
    label: lfT(`进入项目「${saved.name || draft.body?.name || id}」继续对话`, `Open project "${saved.name || draft.body?.name || id}" and keep chatting`),
  };
}

// A historical approval draft may already have been approved in a later turn.
// Derive its current display state without rewriting its execution receipt.
export function reconcileOperation(artifact, runs) {
  const draft = artifact.draft;
  if (!draft || draft.saved || draft.inherited || draft.tool !== "runs_approve")
    return artifact;
  const run = runs.find((r) => r.id === draft.path?.id);
  const node = run?.nodes?.[draft.body?.nodeId];
  if (!["succeeded", "skipped"].includes(node?.status)) return artifact;
  return { ...artifact, source: lfT("已完成", "Done"), draft: { ...draft, resolved: true } };
}
