package httpapi

import (
	"agentflow/internal/domain"
	"context"
	"github.com/gin-gonic/gin"
)

type assistantControlScopeKey struct{}
type assistantControlScope struct {
	RunID, SessionID, GenerationID string
	MessageIndex                   int
}

func assistantControlScopeFrom(ctx context.Context) assistantControlScope {
	if ctx != nil {
		scope, _ := ctx.Value(assistantControlScopeKey{}).(assistantControlScope)
		return scope
	}
	return assistantControlScope{}
}

func (h *runsHandlers) runControl(c *gin.Context) {
	run, ok := h.repo.RunState(c.Param("id"))
	if !ok {
		c.JSON(404, gin.H{"error": "task not found"})
		return
	}
	if _, ok := h.projectRunUser(c, run.ExecutionContext.ProjectID); !ok {
		return
	}
	c.JSON(200, h.runControlPayload(run))
}
func (h *runsHandlers) runControlPayload(run domain.Run) gin.H {
	mode, reason := "sop", ""
	actions := []string{}
	switch {
	case run.IsWorkspace():
		mode = "workspace"
		reason = "conversation workspaces are used on demand and do not run LOOP steps"
	case run.HistoricalGroup():
		reason = "legacy role collaboration record; there is no LOOP step to continue"
	default:
		for _, n := range run.Nodes {
			if n != nil && n.Status == "waiting_approval" {
				actions = append(actions, "runs_approve", "runs_reject")
				reason = "a step is waiting for manual approval"
				break
			}
		}
		if run.PauseRequested {
			actions = append(actions, "runs_resume")
			reason = "the LOOP is paused"
		}
	}
	return gin.H{"runId": run.ID, "projectId": run.ExecutionContext.ProjectID, "mode": mode, "status": run.Status, "pauseRequested": run.PauseRequested, "waitingReason": reason, "allowedActions": actions, "acceptance": run.WorkflowSnapshot.GroupCompletion, "notice": "A step finishing is not the same as tests passing or user acceptance; rely on the actual records"}
}
func (h *runsHandlers) rejectNonSOPControl(c *gin.Context, id string) bool {
	run, ok := h.repo.RunState(id)
	if !ok || (!run.IsWorkspace() && !run.HistoricalGroup()) {
		return false
	}
	if _, ok := h.projectRunUser(c, run.ExecutionContext.ProjectID); !ok {
		return true
	}
	c.JSON(409, gin.H{"code": "NON_SOP_RUN", "error": "this record does not run LOOP steps; use a regular conversation workspace or start a new LOOP run", "control": h.runControlPayload(run)})
	return true
}
