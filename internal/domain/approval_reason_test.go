package domain

import (
	"strings"
	"testing"
)

func TestApprovalWaitReason(t *testing.T) {
	run := Run{WorkflowSnapshot: WorkflowDefinition{
		Name: "Backend delivery LOOP",
		Nodes: []WorkflowNode{
			{ID: "impl", Name: "Implement"}, {ID: "test", Name: "Test"},
			{ID: "gate", Name: "Release approval", Type: "approval", RejectTo: "impl", TaskPrompt: "Check the test report and the MR change scope"},
			{ID: "release", Name: "Release"},
		},
		Edges: []WorkflowEdge{{Source: "impl", Target: "gate"}, {Source: "test", Target: "gate"}, {Source: "gate", Target: "release"}},
	}}
	run.Nodes = map[string]*NodeRun{"impl": {Status: "succeeded"}, "test": {Status: "succeeded"}}
	got := ApprovalWaitReason(run, "gate")
	want := `LOOP "Backend delivery LOOP" has an approval gate at this step: "Implement", "Test" completed, and an authorized member needs to review the results and approve, then the run continues with "Release"; if rejected, it goes back to "Implement" for rework. Approval instructions: Check the test report and the MR change scope`
	if got != want {
		t.Fatalf("got  %s\nwant %s", got, want)
	}

	run.Nodes["impl"].Status = "skipped"
	want = strings.Replace(want, `"Implement", `, "", 1)
	if got := ApprovalWaitReason(run, "gate"); got != want {
		t.Fatalf("got  %s\nwant %s", got, want)
	}

	run.WorkflowSnapshot.Edges = nil
	run.WorkflowSnapshot.Nodes[2].TaskPrompt = ""
	run.WorkflowSnapshot.Nodes[2].RejectTo = ""
	if got := ApprovalWaitReason(run, "gate"); !strings.Contains(got, `"Test" completed`) || !strings.Contains(got, `then the run continues with "Release"`) || strings.Contains(got, "Approval instructions") {
		t.Fatalf("list-order fallback: %s", got)
	}
	if ApprovalWaitReason(run, "missing") != "" {
		t.Fatal("unknown node must yield empty reason")
	}
}

func TestApprovalWaitReasonFallbacks(t *testing.T) {
	run := Run{WorkflowSnapshot: WorkflowDefinition{
		Nodes: []WorkflowNode{{ID: "gate", Type: "approval"}},
	}}
	want := "This LOOP has an approval gate at this step: an authorized member needs to approve, then the run ends."
	if got := ApprovalWaitReason(run, "gate"); got != want {
		t.Fatalf("got  %s\nwant %s", got, want)
	}

	run.WorkflowSnapshot = WorkflowDefinition{
		Name:  "  ",
		Nodes: []WorkflowNode{{ID: "gate", RejectTo: "ghost"}, {ID: "next", Name: "  "}},
	}
	want = `This LOOP has an approval gate at this step: an authorized member needs to approve, then the run continues with "next"; if rejected, it goes back to "ghost" for rework.`
	if got := ApprovalWaitReason(run, "gate"); got != want {
		t.Fatalf("got  %s\nwant %s", got, want)
	}
}

func TestApprovalNeighborsIgnoresEmptyEdgeEnds(t *testing.T) {
	wf := WorkflowDefinition{
		Nodes: []WorkflowNode{{ID: "a", Name: "Alpha"}, {ID: "gate"}, {ID: "b", Name: "Beta"}},
		Edges: []WorkflowEdge{{Source: "", Target: "gate"}, {Source: "gate", Target: ""}, {Source: "a", Target: "gate"}},
	}
	run := Run{WorkflowSnapshot: wf, Nodes: map[string]*NodeRun{"a": {Status: "succeeded"}}}
	up, down := approvalNeighbors(run, 1)
	if strings.Join(up, ",") != `"Alpha"` || len(down) != 0 {
		t.Fatalf("up=%v down=%v", up, down)
	}
	if got := approvalSOPLabel(" Delivery "); got != `LOOP "Delivery"` {
		t.Fatalf("sop label: %s", got)
	}
}
