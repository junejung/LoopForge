package httpapi

import (
	"testing"

	"agentflow/internal/domain"
)

// The panel reads these four fields to detect an unavailable workspace and
// show a read-only notice. They used to be copied across five inline gin.H
// literals; after extracting the helper the values must stay identical.
func TestWorkspaceUnavailablePayloadKeepsShape(t *testing.T) {
	run := domain.Run{
		ID:     "run-1",
		Status: "succeeded",
		Repositories: []domain.RepositoryContext{{
			Name:       "loopforge",
			CloneURL:   "https://user:secret-token@example.com/loopforge.git",
			BaseBranch: "main",
			WorkBranch: "feat/x",
		}},
	}
	payload := workspaceUnavailablePayload(run, "The workspace has not been created yet or was cleaned up")

	if payload["available"] != false {
		t.Fatalf("available = %v, want false", payload["available"])
	}
	if payload["readOnly"] != true {
		t.Fatalf("readOnly = %v, want true", payload["readOnly"])
	}
	if payload["reason"] != "The workspace has not been created yet or was cleaned up" {
		t.Fatalf("reason = %v", payload["reason"])
	}
	if payload["runStatus"] != "succeeded" {
		t.Fatalf("runStatus = %v, want succeeded", payload["runStatus"])
	}
	details, ok := payload["repositoryDetails"].([]workspaceRepositoryDetail)
	if !ok || len(details) != 1 {
		t.Fatalf("repositoryDetails = %#v", payload["repositoryDetails"])
	}
	if details[0].Name != "loopforge" || details[0].WorkBranch != "feat/x" || details[0].BaseBranch != "main" {
		t.Fatalf("repository detail = %#v", details[0])
	}
	// Same as workspaceRepositoryDetails: credentials must not appear in the panel response.
	if details[0].CloneURL != "https://example.com/loopforge.git" {
		t.Fatalf("cloneUrl leaked credentials: %q", details[0].CloneURL)
	}
	if len(payload) != 5 {
		t.Fatalf("unexpected field count %d: %#v", len(payload), payload)
	}
}
