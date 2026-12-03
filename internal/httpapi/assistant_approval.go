package httpapi

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"regexp"
	"strings"

	"agentflow/internal/domain"
	"agentflow/internal/repo"

	"github.com/gin-gonic/gin"
)

// Approval modes for platform writes and writes outside the sandbox (external MCP, commands such as git push); development operations inside the workspace sandbox run by default.
// confirm  Ask for approval: platform drafts run after the user confirms (default).
// assisted Approve for me: a pure AI final decision, where a rules fast path or an independent review model allows or denies directly,
// without producing a manual confirmation card.
//
// auto     Full access: the platform runs every draft directly, without approval cards.
const (
	AssistantApprovalConfirm  = "confirm"
	AssistantApprovalAssisted = "assisted"
	AssistantApprovalAuto     = "auto"
)

func normalizeAssistantApprovalMode(mode string) string {
	switch strings.ToLower(strings.TrimSpace(mode)) {
	case AssistantApprovalAssisted:
		return AssistantApprovalAssisted
	case AssistantApprovalAuto:
		return AssistantApprovalAuto
	default:
		return AssistantApprovalConfirm
	}
}

// Check the account attached by the browser against the account that
// authenticated this request. Existing API clients may omit the field.
func requireAssistantApprovalUser(c *gin.Context, currentID, approvalUserID int64) bool {
	if approvalUserID != 0 && approvalUserID != currentID {
		c.JSON(http.StatusConflict, gin.H{"error": "the signed-in account changed; refresh the page and try again"})
		return false
	}
	return true
}

var assistantRiskyToolPattern = regexp.MustCompile(`(_delete|_publish|_dispatch|_start|_cancel|_reject|_run|_restore|_pass|_retry|_pause|_resume|_reopen)$`)

// assistantRiskyToolName reports whether a platform write tool is a dangerous operation (delete, publish,
// dispatch, or start). In assisted mode the gateway blocks such tools and turns them into drafts.
func assistantRiskyToolName(tool string) bool {
	tool = strings.TrimSpace(tool)
	if tool == "sync_start" {
		return true
	}
	return assistantRiskyToolPattern.MatchString(tool)
}

// assistantDraftRisky retains the legacy tool-name classification. Assisted
// approval uses the independent reviewer instead.
func assistantDraftRisky(d assistantDraft) bool {
	return assistantRiskyToolName(d.Tool)
}

// resolveAssistantDrafts does two things before a reply is sent down:
//  1. Run the dependency pre-check (assistantDraftWarnings) on every draft, so the reasons it
//     would certainly fail are shown to the user up front instead of as a 409 after they click save;
//  2. Route by approval mode: confirm keeps every draft for manual confirmation; assisted lets the AI/rules
//     make the final decision (approved drafts run automatically; rejected or conflicting ones are marked as denied by the AI, without
//     showing a manual approval card); auto runs them automatically. Automatically handled drafts are marked Auto so the frontend renders
//     them as read-only execution receipts rather than pending approval cards.
func (h *assistantHandlers) resolveAssistantDrafts(ctx context.Context, user domain.User, projectID string, drafts []assistantDraft, mode string) []assistantDraft {
	out := make([]assistantDraft, 0, len(drafts))
	auto := make([]assistantDraft, 0, len(drafts))
	for _, draft := range drafts {
		// Review receipts are host-generated, never accepted from model output.
		draft.Review = nil
		draft.Decision = ""
		draft.Body = injectAssistantDraftProjectID(draft.Tool, draft.Body, projectID)
		draft.Warnings = h.assistantDraftWarnings(draft)
		if mode == AssistantApprovalAssisted {
			draft.Auto = true
			if len(draft.Warnings) > 0 {
				draft.Review = &assistantApprovalReview{
					Outcome:           "deny",
					RiskLevel:         "medium",
					UserAuthorization: "unknown",
					Model:             assistantApprovalRuleModel,
					Rationale:         truncateRunes(strings.Join(draft.Warnings, "; "), 120),
				}
				draft.Decision = domain.AssistantDraftRejected
				out = append(out, draft)
				continue
			}
			args := map[string]any{"path": draft.Path, "query": draft.Query}
			if len(draft.Body) > 0 {
				var body any
				_ = json.Unmarshal(draft.Body, &body)
				args["body"] = body
			}
			review := reviewAssistantAction(withApprovalActionSource(ctx, approvalSourceBuiltinPlatform), draft.Tool, assistantPublicOperations[draft.Tool].Description, args)
			draft.Review = &review
			if review.allows() {
				auto = append(auto, draft)
				continue
			}
			draft.Decision = domain.AssistantDraftRejected
			out = append(out, draft)
			continue
		}
		// Drafts with warnings (dependency conflicts, nodes without a bound role, and other cases that will certainly fail or are incomplete)
		// are not run automatically even in auto mode; they fall back to a confirmation card with the warnings.
		if len(draft.Warnings) == 0 && mode == AssistantApprovalAuto {
			draft.Auto = true
			auto = append(auto, draft)
			continue
		}
		out = append(out, draft)
	}
	if len(auto) > 0 {
		applied := h.applyAssistantDrafts(withAssistantExecMode(ctx, assistantExecMode{AutoWrite: true}), user, projectID, auto)
		out = append(out, applied...)
	}
	return out
}

// assistantGlobalSaveTool reports whether the save targets a platform-level resource that belongs to no project.
// Projects themselves, business domains, and sync configs have no projectId field.
func assistantGlobalSaveTool(tool string) bool {
	switch strings.TrimSpace(tool) {
	case "projects_save", "business_domains_save", "sync_config_save":
		return true
	default:
		return false
	}
}

// injectAssistantDraftProjectID fills in a missing projectId and name on save drafts.
// The model sometimes omits these fields (validation only compares them when present) while the platform save endpoint requires them;
// injecting them before automatic execution avoids writes that would certainly fail. Platform-level resources do not belong to the conversation's project:
// do not inject, and strip a projectId the model filled in by mistake, otherwise the confirmation card would show a new project as
// "Project: <current project>".
func injectAssistantDraftProjectID(tool string, body json.RawMessage, projectID string) json.RawMessage {
	tool = strings.TrimSpace(tool)
	projectID = strings.TrimSpace(projectID)
	if tool == "assistant_tasks_save" || (!strings.HasSuffix(tool, "_save") && tool != "workflows_clone") || len(body) == 0 {
		return body
	}
	var obj map[string]any
	if json.Unmarshal(body, &obj) != nil || obj == nil {
		return body
	}
	changed := false
	if assistantGlobalSaveTool(tool) {
		if _, exists := obj["projectId"]; exists {
			delete(obj, "projectId")
			changed = true
		}
	} else if projectID != "" {
		if raw, exists := obj["projectId"]; !exists || func() bool { s, _ := raw.(string); return strings.TrimSpace(s) == "" }() {
			obj["projectId"] = projectID
			changed = true
		}
	}
	if raw, exists := obj["name"]; !exists || func() bool { s, _ := raw.(string); return strings.TrimSpace(s) == "" }() {
		if id, _ := obj["id"].(string); strings.TrimSpace(id) != "" {
			obj["name"] = id
			changed = true
		}
	}
	if !changed {
		return body
	}
	out, err := json.Marshal(obj)
	if err != nil {
		return body
	}
	return out
}

// workflowDraftNodeWarnings checks the node completeness of a workflows_save draft:
// agent nodes must be bound to an existing role, and script nodes must have a script. A LOOP with a missing binding
// cannot run once saved, so surface it before the user confirms instead of failing at run time.
func (h *assistantHandlers) workflowDraftNodeWarnings(d assistantDraft) []string {
	if len(d.Body) == 0 {
		return nil
	}
	var wf struct {
		ProjectID string                `json:"projectId"`
		Nodes     []domain.WorkflowNode `json:"nodes"`
	}
	if json.Unmarshal(d.Body, &wf) != nil {
		return nil
	}
	var warns []string
	for _, node := range wf.Nodes {
		name := node.Name
		if name == "" {
			name = node.ID
		}
		switch strings.ToLower(strings.TrimSpace(node.Type)) {
		case "", "agent":
			if strings.TrimSpace(node.AgentID) == "" {
				warns = append(warns, fmt.Sprintf("Step %s is an agent step but has no role bound (missing agentId); it cannot run once saved", name))
				continue
			}
			// The static-site build node binds a platform role that has no
			// catalog row; the engine injects it when preview is enabled.
			if domain.IsPreviewBuildNode(node.ID) && domain.IsPreviewBuildAgent(node.AgentID) {
				continue
			}
			role, ok := h.repo.Agent(strings.TrimSpace(node.AgentID))
			if !ok {
				warns = append(warns, fmt.Sprintf("Step %s is bound to role %s, which does not exist; create the role first or use an existing one", name, node.AgentID))
			} else if strings.TrimSpace(wf.ProjectID) != "" && !workflowCanUseRole(role, wf.ProjectID) {
				warns = append(warns, fmt.Sprintf("Step %s is bound to role \"%s\", which does not belong to the current project and is not shared, so saving will fail; use a role from this project, or copy it into this project first", name, role.Name))
			}
		case "script":
			if strings.TrimSpace(node.Script) == "" {
				warns = append(warns, fmt.Sprintf("Step %s is a script step but has no script content; it cannot run once saved", name))
			}
		case "sop":
			if strings.TrimSpace(node.SOPWorkflowID) == "" {
				warns = append(warns, fmt.Sprintf("Step %s is a sop step but does not reference a workflow (missing sopWorkflowId)", name))
			}
		}
	}
	return warns
}

// assistantDraftRefID extracts the id of the draft's target resource (it may be carried in path, query, or body).
func assistantDraftRefID(d assistantDraft) string {
	for _, value := range []string{
		assistantPathValue(d.Path, "id"),
		assistantPathValue(d.Query, "id"),
		assistantPathValue(d.Path, "workflowId"),
		assistantPathValue(d.Query, "workflowId"),
	} {
		if value != "" {
			return value
		}
	}
	if len(d.Body) == 0 {
		return ""
	}
	var obj map[string]any
	if json.Unmarshal(d.Body, &obj) != nil {
		return ""
	}
	for _, key := range []string{"id", "workflowId"} {
		if v, ok := obj[key].(string); ok && strings.TrimSpace(v) != "" {
			return strings.TrimSpace(v)
		}
	}
	return ""
}

// assistantDraftWarnings mirrors the reference checks of the catalog delete endpoints and gives dependency-conflict warnings
// before the user confirms. An empty slice means there is no known conflict.
func (h *assistantHandlers) assistantDraftWarnings(d assistantDraft) []string {
	if h == nil || h.repo == nil {
		return nil
	}
	if tool := strings.TrimSpace(d.Tool); tool == "workflows_save" {
		if warns := append(h.workflowDraftNodeWarnings(d), workflowDraftGraphWarnings(d.Body)...); len(warns) > 0 {
			return warns
		}
	}
	id := assistantDraftRefID(d)
	if id == "" {
		if strings.HasSuffix(strings.TrimSpace(d.Tool), "_delete") {
			return []string{"The draft is missing the target resource id; execution will fail"}
		}
		return nil
	}
	switch strings.TrimSpace(d.Tool) {
	case "projects_delete":
		project, ok := h.repo.Project(id)
		if !ok || project.ArchivedAt != nil {
			return []string{fmt.Sprintf("Project %s does not exist or was deleted; execution will fail", id)}
		}
		ph := &projectsHandlers{deps: h.deps}
		if blockers := ph.projectDeleteBlockers(id); len(blockers) > 0 {
			return []string{"The project still has " + strings.Join(blockers, ", ") + "; stop them first, otherwise execution will fail"}
		}
		return []string{"After deletion the project is removed from the list; requirements, runs, and settings are kept and it can be restored"}
	case "agents_delete":
		agent, ok := h.repo.Agent(id)
		if !ok {
			return []string{fmt.Sprintf("Role %s does not exist; execution will fail", id)}
		}
		out := []string{}
		if agent.Shared {
			out = append(out, "A shared role cannot be deleted; stop sharing it first")
		}
		if names := h.repo.WorkflowNamesUsingAgent(agent); len(names) > 0 {
			out = append(out, fmt.Sprintf("The role is still referenced by %s (%s); remove the references first", warnCount(len(names), "flow"), strings.Join(names, ", ")))
		}
		return out
	case "rules_delete":
		rule, ok := h.repo.Rule(id)
		if !ok {
			return []string{fmt.Sprintf("Rule %s does not exist; execution will fail", id)}
		}
		return sharedAssetWarnings("rule", rule.Shared, h.agentNamesReferencing("rule", id), "role")
	case "skills_delete":
		skill, ok := h.repo.Skill(id)
		if !ok {
			return []string{fmt.Sprintf("Skill %s does not exist; execution will fail", id)}
		}
		return sharedAssetWarnings("skill", skill.Shared, h.agentNamesReferencing("skill", id), "role")
	case "sandboxes_delete":
		if id == repo.GenericDockerSandboxID {
			return []string{fmt.Sprintf("Built-in sandbox %s cannot be deleted", id)}
		}
		item, ok := h.repo.Sandbox(id)
		if !ok {
			return []string{fmt.Sprintf("Sandbox %s does not exist; execution will fail", id)}
		}
		return sharedAssetWarnings("sandbox", item.Shared, h.workflowNamesReferencingSandbox(id), "flow")
	case "workflows_delete":
		return h.workflowDeleteWarnings(id)
	default:
		return nil
	}
}

// workflowDeleteWarnings collects the conflicts before deleting a LOOP: generic templates cannot be deleted, runs are still in progress,
// or open issues are still bound to it.
func (h *assistantHandlers) workflowDeleteWarnings(id string) []string {
	workflow, ok := h.repo.Workflow(id)
	if !ok {
		return []string{fmt.Sprintf("LOOP %s does not exist; execution will fail", id)}
	}
	out := []string{}
	if workflow.Generic {
		out = append(out, "Generic templates cannot be deleted; to change one, save a new version instead")
	}
	running := 0
	for _, run := range h.repo.Runs() {
		if run.WorkflowID == id && (run.Status == "running" || run.Status == "waiting") {
			running++
		}
	}
	if running > 0 {
		out = append(out, fmt.Sprintf("This LOOP still has %s in progress; stop them before deleting", warnCount(running, "run")))
	}
	var boundIssues []string
	for _, issue := range h.repo.Issues() {
		if issue.WorkflowID == id && issue.Status != "closed" {
			boundIssues = append(boundIssues, issue.ID)
		}
	}
	if len(boundIssues) > 0 {
		out = append(out, fmt.Sprintf("This LOOP is still bound to %s (%s); rebind them first", warnCount(len(boundIssues), "open issue"), strings.Join(boundIssues, ", ")))
	}
	return out
}

// warnCount renders "1 run" or "2 runs" for the warning texts.
func warnCount(n int, noun string) string {
	if n == 1 {
		return fmt.Sprintf("%d %s", n, noun)
	}
	return fmt.Sprintf("%d %ss", n, noun)
}

func sharedAssetWarnings(kind string, shared bool, refNames []string, refKind string) []string {
	out := []string{}
	if shared {
		out = append(out, fmt.Sprintf("A shared %s cannot be deleted; stop sharing it first", kind))
	}
	if len(refNames) > 0 {
		out = append(out, fmt.Sprintf("The %s is still referenced by %s (%s); remove the references first", kind, warnCount(len(refNames), refKind), strings.Join(refNames, ", ")))
	}
	return out
}

func (h *assistantHandlers) agentNamesReferencing(kind, id string) []string {
	var names []string
	for _, agent := range h.repo.Agents() {
		refs := agent.Rules
		if kind == "skill" {
			refs = agent.Skills
		}
		for _, ref := range refs {
			if ref == id {
				names = append(names, agent.Name)
				break
			}
		}
	}
	return names
}

func (h *assistantHandlers) workflowNamesReferencingSandbox(id string) []string {
	var names []string
	for _, workflow := range h.repo.Workflows() {
		if workflow.SandboxProfileID == id {
			names = append(names, workflow.Name)
		}
	}
	return names
}
