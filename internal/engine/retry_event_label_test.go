package engine

import (
	"strings"
	"testing"

	"agentflow/internal/domain"
)

// The web and chatbot send the retry label itself as the reason, and Retry
// falls back to it when the reason is empty, so the timeline and telemetry
// must not print the label twice ("Resume from interruption: Resume from
// interruption").
func TestRetryEventDoesNotRepeatRetryLabel(t *testing.T) {
	t.Parallel()
	for _, tc := range []struct {
		name, nodeID, reason, context string
		wantEvent, wantTelemetry      string
	}{
		{"resume with label as reason", "", "Resume from interruption", "", "Resume from interruption", "Resume from interruption"},
		{"resume without reason", "", "", "", "Resume from interruption", "Resume from interruption"},
		{"resume with label and context", "", "Resume from interruption", "Dependencies are installed", "Resume from interruption\n\nHuman-provided context:\nDependencies are installed", "Resume from interruption"},
		// The web's withHumanContext also folds the context into the reason.
		{"web resume with context folded into reason", "", "Resume from interruption\n\nHuman-provided context:\nDependencies are installed", "Dependencies are installed", "Resume from interruption\n\nHuman-provided context:\nDependencies are installed", "Resume from interruption\n\nHuman-provided context:\nDependencies are installed"},
		{"web rerun with context folded into reason", "first", "Rerun from selected step\n\nHuman-provided context:\nCheck upstream first", "Check upstream first", "Rerun from selected step\n\nHuman-provided context:\nCheck upstream first", "Rerun from selected step\n\nHuman-provided context:\nCheck upstream first"},
		{"rerun chosen node with label as reason", "first", "Rerun from selected step", "", "Rerun from selected step", "Rerun from selected step"},
		{"resume with own reason", "", "Environment fixed", "", "Resume from interruption: Environment fixed", "Resume from interruption: Environment fixed"},
		{"rerun chosen node with own reason", "first", "Extra note", "", "Rerun from selected step: Extra note", "Rerun from selected step: Extra note"},
		// The chatbot retry card sends only the failed node, no reason.
		{"chatbot retry of failed node without reason", "second", "", "", "Rerun from selected step", "Rerun from selected step"},
		// i18n:zh-fixture: clients that predate the English labels still send the Chinese wording.
		{"legacy Chinese resume label as reason", "", "从中断处继续", "", "Resume from interruption", "Resume from interruption"},
		{"legacy Chinese rerun label as reason", "first", "从指定节点重跑", "", "Rerun from selected step", "Rerun from selected step"},
		{"legacy Chinese label with folded Chinese context", "", "从中断处继续\n\n人工补充上下文：\n依赖已装好", "依赖已装好", "Resume from interruption\n\n人工补充上下文：\n依赖已装好", "Resume from interruption\n\n人工补充上下文：\n依赖已装好"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()
			e, s := newRecoveryEngine(t)
			e.executeRuns = false
			wf := domain.WorkflowDefinition{ID: "retry-label", Nodes: []domain.WorkflowNode{{ID: "first"}, {ID: "second"}}, Edges: []domain.WorkflowEdge{{ID: "first-second", Source: "first", Target: "second", When: "success"}}}
			run := domain.Run{ID: "run-retry-label", WorkflowID: wf.ID, WorkflowSnapshot: wf, Status: "failed", Nodes: map[string]*domain.NodeRun{
				"first":  {NodeID: "first", Status: "succeeded"},
				"second": {NodeID: "second", Status: "failed", Error: "boom"},
			}}
			if err := s.PutRun(run); err != nil {
				t.Fatal(err)
			}
			if err := e.Retry(run.ID, tc.nodeID, tc.reason, tc.context); err != nil {
				t.Fatalf("retry: %v", err)
			}
			got, _ := s.Run(run.ID)
			var event, telemetry string
			for _, ev := range got.Events {
				if ev.Type == "node.retry_requested" {
					event = ev.Message
				}
			}
			for _, item := range got.Telemetry {
				if item.Name == "node.retry_requested" {
					telemetry = item.Message
				}
			}
			if event != tc.wantEvent {
				t.Fatalf("retry event = %q, want %q", event, tc.wantEvent)
			}
			if telemetry != tc.wantTelemetry {
				t.Fatalf("retry telemetry = %q, want %q", telemetry, tc.wantTelemetry)
			}
			retried := tc.nodeID
			if retried == "" {
				retried = "second"
			}
			// i18n:zh-compat: the web folds context in under the Chinese heading.
			if feedback := got.Nodes[retried].Feedback; feedback != "" && strings.Count(feedback, "Human-provided context:")+strings.Count(feedback, "人工补充上下文：") > 1 {
				t.Fatalf("node feedback repeats the human context: %q", feedback)
			}
		})
	}
}

// Reject and retry from the web both send the context twice: folded into the
// reason by withHumanContext and on its own.
func TestComposeHumanFeedbackKeepsFoldedContextOnce(t *testing.T) {
	t.Parallel()
	for _, tc := range []struct{ reason, context, want string }{
		{"Verification failed\n\nHuman-provided context:\nFix the unit test first", "Fix the unit test first", "Verification failed\n\nHuman-provided context:\nFix the unit test first"},
		{"Verification failed", "Fix the unit test first", "Verification failed\n\nHuman-provided context:\nFix the unit test first"},
		{"", "Fix the unit test first", "Human-provided context:\nFix the unit test first"},
		{"Verification failed", "", "Verification failed"},
		// Only a block that ends the reason counts as already folded in.
		{"Human-provided context:\nFix the unit test first\nand something else", "Fix the unit test first", "Human-provided context:\nFix the unit test first\nand something else\n\nHuman-provided context:\nFix the unit test first"},
		// i18n:zh-fixture: a web console that folds the context in under the Chinese heading.
		{"验证未通过\n\n人工补充上下文：\n先修单测", "先修单测", "验证未通过\n\n人工补充上下文：\n先修单测"},
	} {
		if got := composeHumanFeedback(tc.reason, tc.context); got != tc.want {
			t.Errorf("composeHumanFeedback(%q, %q) = %q, want %q", tc.reason, tc.context, got, tc.want)
		}
	}
}
