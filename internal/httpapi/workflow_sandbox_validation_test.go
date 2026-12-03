package httpapi

import (
	"net/http"
	"path/filepath"
	"testing"

	"agentflow/internal/domain"
	"agentflow/internal/engine"
	"agentflow/internal/repo"
	"agentflow/internal/runtime"
	"agentflow/internal/tracker"
)

// TestWorkflowSaveRequiresExistingSandboxProfile checks the sandbox-profile
// check on the LOOP save path: a missing id and a nonexistent profile are both
// answered with 400 by requireWorkflowSandbox, and the wording stays unchanged.
func TestWorkflowSaveRequiresExistingSandboxProfile(t *testing.T) {
	s, err := repo.OpenTest()
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { s.Close() })
	if err := s.PutProject(domain.Project{ID: "alpha", Key: "ALPHA", Name: "Alpha"}); err != nil {
		t.Fatal(err)
	}
	h := New(s, engine.New(s, runtime.NewManager(filepath.Join(t.TempDir(), "workspaces"))), tracker.NewService(), "", "")

	missingID := requestJSON[map[string]string](t, h, http.MethodPut, "/api/workflows", domain.WorkflowDefinition{
		ID: "alpha-flow", Name: "Alpha flow", ProjectID: "alpha",
	}, http.StatusBadRequest)
	if missingID["error"] != "workflow sandboxProfileId is required" {
		t.Fatalf("missing sandboxProfileId error = %q", missingID["error"])
	}

	unknownID := requestJSON[map[string]string](t, h, http.MethodPut, "/api/workflows", domain.WorkflowDefinition{
		ID: "alpha-flow", Name: "Alpha flow", ProjectID: "alpha", SandboxProfileID: "ghost-sandbox",
	}, http.StatusBadRequest)
	if unknownID["error"] != "sandbox profile not found" {
		t.Fatalf("unknown sandboxProfileId error = %q", unknownID["error"])
	}

	if _, exists := s.Workflow("alpha-flow"); exists {
		t.Fatal("rejected workflow must not be stored")
	}
}
