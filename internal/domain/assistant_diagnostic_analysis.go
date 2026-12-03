package domain

import (
	"fmt"
	"strings"
)

// AnalyzeAssistantDiagnostics is deterministic and works on an exported file
// without database access. It separates terminal facts from unknown causes.
func AnalyzeAssistantDiagnostics(d *AssistantDiagnostics) {
	if d == nil || d.Version < 2 {
		return
	}
	a := &AssistantDiagnosticAssessment{Outcome: "undetermined", Summary: "The available evidence is not enough to determine the cause of the failure"}
	d.Assessment = a
	d.Coverage = []string{
		"Collected: platform lifecycle, CLI process state, native error metadata and tool-call state, as redacted, size-limited excerpts.",
		"Not collected: prompts, reasoning text, tool arguments, successful tool output, full stdout, environment variables or credentials.",
		"Internal network waits, deadlocks or upstream account state that the CLI does not expose cannot be confirmed from this file.",
	}
	requestIDs := map[string]bool{}
	traceIDs := map[string]bool{}
	pending := analyzeDiagnosticTools(d, a, requestIDs, traceIDs)
	hasEarlyError := false
	for i := range d.Attempts {
		attempt := &d.Attempts[i]
		if attempt.CLIVersion == "" {
			a.Unknowns = appendUniqueDiagnostic(a.Unknowns, "The CLI version was not collected.")
		}
		if attempt.ExitCode != nil {
			a.Evidence = append(a.Evidence, fmt.Sprintf("Invocation %s: process exit code %d, protocol result %s", attempt.ID, *attempt.ExitCode, attempt.Status))
		}
		if attempt.FirstError != nil {
			hasEarlyError = true
			desc := attempt.FirstError.Kind
			if attempt.FirstError.StatusCode > 0 {
				desc = fmt.Sprintf("%s (HTTP %d)", desc, attempt.FirstError.StatusCode)
			}
			if attempt.FirstError.RequestID != "" {
				requestIDs[attempt.FirstError.RequestID] = true
			}
			if attempt.FirstError.TraceID != "" {
				traceIDs[attempt.FirstError.TraceID] = true
			}
			a.Evidence = append(a.Evidence, fmt.Sprintf("Invocation %s first captured an abnormal event: %s", attempt.ID, desc))
		}
		if p := attempt.Process; p != nil {
			if p.State == "start_failed" {
				a.Evidence = append(a.Evidence, fmt.Sprintf("The CLI process of invocation %s failed to start", attempt.ID))
			}
			if p.Signal != "" {
				a.Evidence = append(a.Evidence, "Invocation "+attempt.ID+" received process signal "+p.Signal)
				a.Unknowns = appendUniqueDiagnostic(a.Unknowns, "A process signal alone does not prove an OOM kill, an administrator action or a host failure.")
			}
			if (p.State == "running" || p.State == "unknown_after_interruption") && d.Status != "running" {
				p.State = "unknown_after_interruption"
				a.Evidence = append(a.Evidence, fmt.Sprintf("Invocation %s was still marked running when the platform record ended; no process exit event was received", attempt.ID))
			}
			if (d.Status == "running" || d.Status == "cancelled" || d.Status == "interrupted") && p.State != "start_failed" && p.StdoutLines == 0 && p.StderrLines == 0 {
				a.Evidence = append(a.Evidence, fmt.Sprintf("The CLI process of invocation %s started (PID %d) but has not produced any stdout/stderr output yet", attempt.ID, p.PID))
			}
		}
		for _, e := range attempt.Events {
			if e.RequestID != "" {
				requestIDs[e.RequestID] = true
			}
			if e.TraceID != "" {
				traceIDs[e.TraceID] = true
			}
		}
	}
	if d.Termination != nil {
		switch d.Termination.Code {
		case "USER_CANCELLED":
			a.Outcome = "cancelled_by_user"
			if hasEarlyError {
				a.Evidence = append(a.Evidence, "A CLI or upstream error was captured before the user stopped the run (see firstError); it may be why the wait was so long")
			}
		case "USER_STEER":
			a.Outcome = "redirected_by_user"
		default:
			a.Outcome = "termination_recorded"
		}
		a.Summary = d.Termination.Message
		a.Evidence = append(a.Evidence, "Termination reason recorded by the platform: "+d.Termination.Code)
		if d.Termination.Code == "CHECKPOINT_LOST" {
			if d.LastCheckpointAt != nil {
				a.Evidence = append(a.Evidence, "Last run instance heartbeat: "+d.LastCheckpointAt.UTC().Format("2006-01-02T15:04:05Z"))
			}
			a.Unknowns = appendUniqueDiagnostic(a.Unknowns, "This only confirms that the platform stopped saving execution state; this record alone cannot distinguish a process crash, a service restart, an OOM kill or an interrupted database write.")
			a.NextSteps = appendUniqueDiagnostic(a.NextSteps, "Search the platform and host logs by environment.instanceId, generationId and lastCheckpointAt.")
		}
	} else {
		switch d.Status {
		case "completed":
			a.Outcome, a.Summary = "completed", "This round has completed; CLI warnings and recovered tool errors are kept for troubleshooting"
		case "running":
			a.Outcome, a.Summary = "pending", "This round has not finished; this file is a snapshot of the execution state"
			if pending == 0 {
				a.Unknowns = appendUniqueDiagnostic(a.Unknowns, "No running tool was observed; the absence of output alone cannot distinguish a wait on model reasoning, a network wait or an internal CLI block.")
			}
		case "failed":
			if d.Failure != nil {
				a.Summary = d.Failure.Message
				a.Evidence = append(a.Evidence, "Failure phase: "+d.Failure.Phase+"; category: "+d.Failure.Code)
				if d.Failure.Code != "GENERATION_FAILED" && d.Failure.Code != "CLI_EXIT_NONZERO" && d.Failure.Code != "MISSING_RESULT" {
					a.Outcome = "failure_observed"
				}
				switch d.Failure.Code {
				case "AUTHENTICATION_FAILED", "PERMISSION_DENIED", "RATE_LIMITED", "QUOTA_EXCEEDED", "UPSTREAM_UNAVAILABLE":
					a.Unknowns = appendUniqueDiagnostic(a.Unknowns, "An upstream rejection or service error was observed; account configuration, rate-limit rules and internal service causes must be confirmed from upstream records.")
				case "NETWORK_ERROR":
					a.Unknowns = appendUniqueDiagnostic(a.Unknowns, "The specific network hop or proxy behind the connection failure is not exposed by the CLI.")
				case "CLI_EXIT_NONZERO", "MISSING_RESULT", "GENERATION_FAILED":
					a.Unknowns = appendUniqueDiagnostic(a.Unknowns, "The current error confirms that the execution failed but is not enough on its own to identify the CLI's internal root cause.")
				}
			}
		case "interrupted", "cancelled":
			a.Unknowns = appendUniqueDiagnostic(a.Unknowns, "No explicit termination initiator was recorded; this cannot be treated as a user-initiated stop.")
		}
	}
	if len(requestIDs) > 0 {
		a.NextSteps = appendUniqueDiagnostic(a.NextSteps, "The record contains a real requestId that can be correlated with upstream model service or gateway logs.")
	}
	if len(traceIDs) > 0 {
		a.NextSteps = appendUniqueDiagnostic(a.NextSteps, "The record contains a real traceId that can be correlated with distributed tracing logs.")
	}
	if d.Status != "completed" && d.Environment != nil && d.Environment.InstanceID != "" {
		a.NextSteps = appendUniqueDiagnostic(a.NextSteps, fmt.Sprintf("Search the platform server logs for diagnostic=%s and instance=%s to see the full backend record.", d.GenerationID, d.Environment.InstanceID))
	}
	if d.Truncated {
		a.Unknowns = appendUniqueDiagnostic(a.Unknowns, "Some evidence was truncated at the limit; the first error, the opening segment and the most recent records were each kept, and the truncation counts are in dropped.")
	}
	if len(a.Unknowns) > 0 && d.Status != "completed" {
		a.NextSteps = appendUniqueDiagnostic(a.NextSteps, "Check firstError, failed or unfinished tools (tools), termination and timeline first; for anything that cannot be confirmed, rely on unknowns.")
	}
}

// analyzeDiagnosticTools records tool failure and unfinished-tool evidence,
// collects tool request/trace IDs and returns the number of pending tools.
// Tools still running after the generation stopped are marked unfinished.
func analyzeDiagnosticTools(d *AssistantDiagnostics, a *AssistantDiagnosticAssessment, requestIDs, traceIDs map[string]bool) int {
	toolFailures, pending := 0, 0
	firstFailedTool := ""
	for i := range d.Tools {
		t := &d.Tools[i]
		if t.Status == "failed" {
			toolFailures++
			if firstFailedTool == "" {
				firstFailedTool = fmt.Sprintf("%s (source: %s)", t.Name, t.Source)
			}
		}
		if t.Status == "running" || t.Status == "unfinished" {
			if d.Status != "running" {
				t.Status = "unfinished"
			}
			pending++
			a.Evidence = append(a.Evidence, fmt.Sprintf("Tool %s (%s, source: %s) has a start record but no end record", t.Name, t.ID, t.Source))
		}
		if t.RequestID != "" {
			requestIDs[t.RequestID] = true
		}
		if t.TraceID != "" {
			traceIDs[t.TraceID] = true
		}
	}
	if toolFailures > 0 {
		a.Evidence = append(a.Evidence, fmt.Sprintf("Tool failures recorded: %d (first: %s); a tool error does not by itself mean the whole generation failed", toolFailures, firstFailedTool))
	}
	return pending
}

func appendUniqueDiagnostic(items []string, value string) []string {
	for _, item := range items {
		if strings.EqualFold(item, value) {
			return items
		}
	}
	return append(items, value)
}
