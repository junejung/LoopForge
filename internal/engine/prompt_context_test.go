package engine

import (
	"agentflow/internal/domain"
	"strings"
	"testing"
)

// A role node's brief comes from the role prompt alone: the node's taskPrompt
// (an approval node's "what needs confirmation" field) never reaches it, while the run input
// and upstream output always do, exactly once.
func TestRunContextReachesRolesAndNodeTaskPromptDoesNot(t *testing.T) {
	t.Parallel()
	wf := domain.WorkflowDefinition{Edges: []domain.WorkflowEdge{{Source: "source", Target: "report"}}}
	node := domain.WorkflowNode{ID: "report", TaskPrompt: "Write a short report"}
	run := domain.Run{Input: "Verify images, slides and web pages", Nodes: map[string]*domain.NodeRun{"source": {Output: "Preliminary research is done"}}}
	for _, role := range []*domain.AgentDefinition{nil, {Name: "Analyst"}, {Prompt: "Complete the analysis"}, {Prompt: "{{input}}\n{{upstream}}"}} {
		got := applyPromptPlaceholders(nil, wf, node, role, run)
		if strings.Contains(got, node.TaskPrompt) || strings.Contains(got, "Task for this node") {
			t.Fatalf("node taskPrompt must not reach a role node: %s", got)
		}
		for _, content := range []string{run.Input, "Preliminary research is done"} {
			if strings.Count(got, content) != 1 {
				t.Fatalf("run context must appear exactly once (%q): %s", content, got)
			}
		}
	}
}

func TestNodePromptAppendsOnlyToAgentTaskbook(t *testing.T) {
	t.Parallel()
	role := &domain.AgentDefinition{Name: "Shared role", Prompt: "Run the general checks"}
	run := domain.Run{}
	first := applyPromptPlaceholders(nil, domain.WorkflowDefinition{}, domain.WorkflowNode{ID: "small", Type: "agent", NodePrompt: "Check only the low-traffic config"}, role, run)
	second := applyPromptPlaceholders(nil, domain.WorkflowDefinition{}, domain.WorkflowNode{ID: "large", Type: "agent", NodePrompt: "Check only the high-traffic config"}, role, run)
	if !strings.Contains(first, "## Additional requirements for this node\n\nCheck only the low-traffic config") || strings.Contains(first, "Check only the high-traffic config") {
		t.Fatalf("first node prompt was not isolated: %s", first)
	}
	if !strings.Contains(second, "## Additional requirements for this node\n\nCheck only the high-traffic config") || strings.Contains(second, "Check only the low-traffic config") {
		t.Fatalf("second node prompt was not isolated: %s", second)
	}
	approval := applyPromptPlaceholders(nil, domain.WorkflowDefinition{}, domain.WorkflowNode{ID: "review", Type: "approval", TaskPrompt: "Confirm the result", NodePrompt: "Must not be injected"}, role, run)
	if strings.Contains(approval, "Must not be injected") {
		t.Fatalf("approval node received execution prompt: %s", approval)
	}
}

func TestPromptArtifactPlaceholderIgnoresStaleArtifacts(t *testing.T) {
	t.Parallel()
	wf := domain.WorkflowDefinition{Edges: []domain.WorkflowEdge{{Source: "source", Target: "report", Condition: &domain.WorkflowCondition{Type: "route", Values: []string{"small"}}}}}
	node := domain.WorkflowNode{ID: "report"}
	run := domain.Run{WorkflowSnapshot: wf, Nodes: map[string]*domain.NodeRun{
		"source": {Status: "succeeded", Attempt: 2},
	}, Artifacts: []domain.Artifact{
		{NodeID: "source", Attempt: 1, Name: "classification", Content: "stale"},
		{NodeID: "source", Attempt: 2, Name: "classification", Content: "active"},
	}}
	role := &domain.AgentDefinition{Prompt: "{{artifact.source.classification}}"}
	got := applyPromptPlaceholders(nil, wf, node, role, run)
	if strings.Contains(got, "stale") || !strings.Contains(got, "active") {
		t.Fatalf("prompt artifact selection = %q", got)
	}
}
