import { actionName, draftName } from "./platform.js";
import { lfT } from "./i18n.js";

const canonical = (value) =>
  Array.isArray(value)
    ? value.map(canonical)
    : value && typeof value === "object"
      ? Object.fromEntries(
          Object.keys(value)
            .sort()
            .filter((key) => value[key] !== undefined)
            .map((key) => [key, canonical(value[key])]),
        )
      : value;
export function reviewedOperation(draft, review = {}) {
  const actual = {
    tool: draft.tool,
    path: draft.path,
    query: draft.query,
    body: draft.body,
  };
  if (
    review.expected &&
    JSON.stringify(canonical(actual)) !==
      JSON.stringify(canonical(review.expected))
  )
    throw Object.assign(Error(lfT("操作内容已更新，请重新核对后再确认。", "The action was updated. Review it again before confirming.")), {
      draftChanged: true,
    });
  const result =
    review.bodyPatch && draft.tool === "issues_import_tapd"
      ? {
          ...draft,
          body: {
            ...draft.body,
            repositoryIds: review.bodyPatch.repositoryIds,
            repositoryId: "",
          },
        }
      : draft;
  const invalid = operationValidation(result);
  if (invalid) throw Error(invalid);
  return result;
}

export function operationValidation(draft) {
  if (!draft?.tool) return lfT("缺少操作名称，无法执行。", "The action has no name, so it cannot run.");
  if (draft.tool === "issues_import_tapd") {
    if (
      typeof draft.body?.projectId !== "string" ||
      !draft.body.projectId.trim()
    )
      return lfT("请先指定导入的目标项目。", "Choose the project to import into first.");
    if (typeof draft.body?.url !== "string" || !draft.body.url.trim())
      return lfT("缺少 TAPD 需求链接。", "The TAPD requirement link is missing.");
    if (!repositoryIds(draft.body).length)
      return lfT("请至少选择一个代码仓库后再确认导入。", "Choose at least one repository before confirming the import.");
  }
  return "";
}
export function repositoryIds(body) {
  return [
    ...new Set(
      [
        ...(Array.isArray(body?.repositoryIds) ? body.repositoryIds : []),
        body?.repositoryId,
      ]
        .filter((id) => typeof id === "string" && id.trim())
        .map((id) => id.trim()),
    ),
  ];
}
// Platform-level resources belong to no project; the session's project must not
// be shown as theirs (a new project would read "Project: <current project>").
const GLOBAL_SAVE_TOOLS = new Set([
  "projects_save",
  "business_domains_save",
  "sync_config_save",
]);
// repo.GenericBackendDeliveryWorkflowID, bound to new projects by default.
const DEFAULT_PROJECT_WORKFLOW = "generic-backend-delivery";
export function operationSummary(
  draft,
  { projects = [], references = [], projectId = "", runs = [] } = {},
) {
  const body = draft.body || {};
  const project = GLOBAL_SAVE_TOOLS.has(draft.tool)
    ? ""
    : body.projectId || projectId;
  const named = (type, id) =>
    references.find((r) => r.type === type && r.id === id)?.name || id;
  const target = draft.path?.id || body.id;
  const name = draftName(draft);
  const existingProject =
    draft.tool === "projects_save" && projects.some((p) => p.id === target);
  // Mirrors saveProject: a new project without a workflowId is bound to the
  // generic backend LOOP, so the card says so instead of showing nothing.
  // A requirement that opts out of LOOP drops its workflowId on save.
  const withoutSOP =
    draft.tool === "issues_save" &&
    String(body.sopMode ?? "")
      .trim()
      .toLowerCase() === "none";
  const defaultWorkflowName =
    references.find((r) => r.type === "sop" && r.id === DEFAULT_PROJECT_WORKFLOW)?.name ||
    lfT("通用后端交付 LOOP", "Generic backend delivery LOOP");
  const sop = withoutSOP
    ? lfT("不使用 LOOP", "No LOOP")
    : body.workflowId
      ? named("sop", body.workflowId)
      : draft.tool === "projects_save" && !existingProject
        ? lfT(`${defaultWorkflowName}（默认）`, `${defaultWorkflowName} (default)`)
        : "";
  const targetType = targetReferenceType(draft.tool);
  // A run of this conversation is already loaded with its LOOP snapshot.
  const run =
    targetType === "run" ? runs.find((r) => r?.id === target) : undefined;
  const runLoop = run?.workflowSnapshot?.name;
  const targetName = !target
    ? ""
    : draft.tool?.startsWith("projects_")
      ? projects.find((p) => p.id === target)?.name || target
      : runLoop
        ? `${runLoop} · ${target}`
        : targetType
          ? named(targetType, target)
          : target;
  const nodeName =
    body.nodeId &&
    (run?.workflowSnapshot?.nodes?.find((n) => n.id === body.nodeId)?.name ||
      body.nodeId);
  const fields = [
    [
      lfT("项目", "Project"),
      project ? projects.find((p) => p.id === project)?.name || project : "",
    ],
    [lfT("名称", "Name"), name],
    // A resolved target that repeats the name says nothing new.
    [
      lfT("目标", "Target"),
      targetName === name && targetName !== target
        ? ""
        : targetName,
    ],
    [lfT("TAPD 链接", "TAPD link"), body.url],
    [
      lfT("代码仓库", "Repositories"),
      repositoryIds(body)
        .map((id) => named("repository", id))
        .join(lfT("、", ", ")),
    ],
    ["LOOP", sop],
    [lfT("节点", "Step"), nodeName],
    [lfT("说明", "Description"), body.description || body.reason],
  ].filter(
    ([, value]) => value !== undefined && value !== null && value !== "",
  );
  const effect =
    {
      issues_import_tapd:
        lfT("从 TAPD 导入需求并关联所选仓库，导入后继续当前对话。", "Imports the requirement from TAPD and links the selected repositories, then the conversation continues."),
      issues_dispatch: lfT("为这条需求派发 LOOP，创建新的运行。", "Dispatches a LOOP for this requirement and creates a new run."),
      runs_start: lfT("启动一次新的 LOOP 运行。", "Starts a new LOOP run."),
      runs_approve: lfT("批准此节点，流程将继续执行后续节点。", "Approves this step so the flow continues with the next steps."),
      runs_reject: lfT("退回此节点，流程将按 LOOP 的退回路径继续。", "Sends this step back and the flow continues along the LOOP's rejection path."),
      issues_clarification_save: lfT("保存澄清结果，并回写需求的外部来源。", "Saves the clarification and writes it back to the requirement's external source."),
      projects_save: existingProject
        ? lfT("修改这个项目的设置。", "Changes this project's settings.")
        : lfT("新建一个独立项目，不归属当前对话所在的项目。", "Creates a new standalone project, separate from this conversation's project."),
    }[draft.tool] || lfT(`${actionName(draft.tool)}，使用下方列出的目标与参数。`, `${actionName(draft.tool)} with the target and parameters listed below.`);
  return { title: actionName(draft.tool), fields, effect };
}
// The object an operation acts on, as the reference type the workbench
// reference API returns. Projects come from the project list instead.
const TARGET_REFERENCE_TYPES = [
  ["issues_", "issue"],
  ["runs_", "run"],
  ["workflows_", "sop"],
  ["agents_", "agent"],
  ["skills_", "skill"],
];
function targetReferenceType(tool) {
  return (
    TARGET_REFERENCE_TYPES.find(([prefix]) => tool?.startsWith(prefix))?.[1] ||
    ""
  );
}
// For an existing project edit, resolve its private references in that project.
// A new project has no reference catalog yet, so use the chat's project.
export function operationReferenceProject(draft, projectId = "", projects = []) {
  if (draft?.tool === "projects_save") {
    const target = draft.path?.id || draft.body?.id;
    if (target && projects.some((item) => item.id === target)) return target;
  }
  return GLOBAL_SAVE_TOOLS.has(draft?.tool)
    ? projectId
    : draft?.body?.projectId || projectId;
}
// IDs on the confirmation card that need a display name: the bound LOOP, the
// repositories and the object the operation acts on. TAPD import loads its
// repository choices separately.
export function operationReferenceLookups(draft) {
  if (!draft?.tool) return [];
  const body = draft.body || {};
  const out = [];
  const add = (type, id) => {
    const value = typeof id === "string" ? id.trim() : "";
    if (value && !out.some((r) => r.type === type && r.id === value))
      out.push({ type, id: value });
  };
  add("sop", body.workflowId);
  if (draft.tool !== "issues_import_tapd")
    for (const id of repositoryIds(body)) add("repository", id);
  const target = operationTargetReference(draft);
  if (target) add(target.type, target.id);
  return out;
}
// The object an operation writes or acts on, as a reference lookup; null when
// the draft names none (a new object whose ID the platform will assign).
export function operationTargetReference(draft) {
  const type = targetReferenceType(draft?.tool);
  const raw = draft?.path?.id || draft?.body?.id;
  const id = typeof raw === "string" ? raw.trim() : "";
  return type && id ? { type, id } : null;
}
export function operationError(value) {
  const text =
    value instanceof Error ? value.message : String(value || lfT("操作失败", "Action failed"));
  try {
    const data = JSON.parse(text);
    if (typeof data.error === "string") return data.error;
    if (typeof data.error?.message === "string") return data.error.message;
  } catch {
    /* Plain text errors need no conversion. */
  }
  return text;
}
