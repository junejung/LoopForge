package engine

import (
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"strings"

	"agentflow/internal/domain"
)

const (
	gateResultArtifactName = "__agentflow_gate_result"
	gateMissingRetryMarker = "__agentflow_missing_gate_result__"
)

type verificationRun struct {
	gate      domain.VerificationGate
	onFailure string
}

func gateResultPath(nodeID string, attempt int) string {
	return filepath.ToSlash(filepath.Join(".agentflow", "gate-results", safeRunnerPath(nodeID), fmt.Sprintf("attempt-%d.json", attempt)))
}

func gateResultContract(path string) domain.ArtifactContract {
	return domain.ArtifactContract{Name: gateResultArtifactName, Path: path, MediaType: "application/json", Required: false}
}

func clearGateResult(workspace, path string) error {
	if strings.TrimSpace(path) == "" {
		return nil
	}
	return os.RemoveAll(filepath.Join(workspace, filepath.FromSlash(path)))
}

func readGateResult(workspace, path string) (*domain.GateResult, error) {
	return readGateResultFrom(workspaceOutputs(workspace), path)
}

func readGateResultFrom(outputs nodeOutputs, path string) (*domain.GateResult, error) {
	raw, err := outputs.readFile(path)
	if err != nil {
		if errors.Is(err, fs.ErrNotExist) {
			return nil, nil
		}
		return nil, err
	}
	var result domain.GateResult
	if err := json.Unmarshal(raw, &result); err != nil {
		return nil, fmt.Errorf("submit_gate_result payload is invalid: %w", err)
	}
	result.Decision = strings.ToLower(strings.TrimSpace(result.Decision))
	result.Reason = strings.TrimSpace(result.Reason)
	result.ActionRequired = strings.TrimSpace(result.ActionRequired)
	result.Summary = strings.TrimSpace(result.Summary)
	switch result.Decision {
	case "pass", "rework", "fail", "human":
	default:
		return nil, fmt.Errorf("submit_gate_result decision %q is invalid", result.Decision)
	}
	if result.Reason == "" {
		return nil, fmt.Errorf("submit_gate_result reason is required")
	}
	if result.Decision == "human" && result.ActionRequired == "" {
		return nil, fmt.Errorf("submit_gate_result actionRequired is required for human decisions")
	}
	if len(result.Route) > 0 && result.Decision != "pass" && result.Decision != "human" {
		return nil, fmt.Errorf("submit_gate_result route is only valid with pass or human decisions")
	}
	if len(result.Reason) > 4000 || len(result.ActionRequired) > 4000 || len(result.Summary) > 4000 || len(result.Findings) > 50 {
		return nil, fmt.Errorf("submit_gate_result exceeds size limits")
	}
	for _, finding := range result.Findings {
		if strings.TrimSpace(finding.Title) == "" || len(finding.Title) > 500 || len(finding.Severity) > 64 || len(finding.Evidence) > 4000 {
			return nil, fmt.Errorf("submit_gate_result contains an invalid finding")
		}
	}
	return &result, nil
}

// applyGateResult maps an Agent terminal decision onto the engine's failure
// pipeline. rejectTarget is the node's configured RejectTo: a rework decision
// without a valid reject target cannot be routed upstream, so it degrades to a
// terminal fail instead of failing with a misleading "upstream rework" error.
func applyGateResult(result *domain.GateResult, rejectTarget string) (error, string, bool) {
	if result == nil {
		return nil, "", false
	}
	switch result.Decision {
	case "pass":
		return nil, "", false
	case "rework":
		if strings.TrimSpace(rejectTarget) == "" {
			return fmt.Errorf("agent requested rework but this node has no rework target (rejectTo); treated as fail: %s", result.Reason), "fail", false
		}
		return fmt.Errorf("agent requested upstream rework: %s", result.Reason), "reject", true
	case "fail":
		return fmt.Errorf("agent submitted terminal failure: %s", result.Reason), "fail", false
	case "human":
		return fmt.Errorf("agent requested human confirmation: %s", result.Reason), "human", false
	default:
		return fmt.Errorf("unsupported agent terminal decision %q", result.Decision), "fail", false
	}
}

func appendSubmitGateInstruction(prompt, rejectTarget string, retry bool) string {
	if retry {
		return "No valid node terminal state was received just now. Do not repeat the task and do not reply with text only; immediately call the submit_gate_result tool of the MCP server agentflow-gate (some CLIs prefix the server name, e.g. mcp__agentflow-gate__submit_gate_result or agentflow-gate_submit_gate_result) and submit one of pass, rework, fail or human, together with a concrete reason. With pass or human you may submit a routing label in route. With human you must also fill in actionRequired, stating exactly what needs human confirmation. The node is complete only when the tool call succeeds."
	}
	reworkInstruction := "- rework: there are issues that an upstream node should rework; the platform sends the work back automatically;"
	if strings.TrimSpace(rejectTarget) == "" {
		reworkInstruction = "- rework: this node has no rework target configured and cannot be chosen; to terminate directly, choose fail;"
	} else {
		reworkInstruction = fmt.Sprintf("- rework: there are issues that upstream node \"%s\" should rework; the platform sends the work back automatically;", rejectTarget)
	}
	return strings.TrimRight(prompt, "\n") + fmt.Sprintf(`

# You must submit a node terminal state

After completing the task you must call the submit_gate_result tool provided by the MCP server agentflow-gate (some CLIs prefix the server name, e.g. mcp__agentflow-gate__submit_gate_result or agentflow-gate_submit_gate_result; use the actual name in the current tool list) and submit exactly one terminal state:
- pass: the task completed normally; the platform routes to downstream nodes automatically by route (if any);
%s
- fail: this node cannot complete or hit an unrecoverable error; the platform marks it failed directly and does not send it back upstream;
- human: you cannot decide reliably on your own, or a person must decide; the platform pauses and waits for human confirmation, and actionRequired is then mandatory and must state clearly what the person needs to confirm or decide. You may submit route at the same time; it takes effect only after a human approves, and is discarded if the work is sent back upstream.

Choose according to what actually happened: do not treat fail as rework, and do not use human to hide a clear failure. reason must explain the facts behind the terminal state; for rework, use actionRequired to spell out the rework requirements; you may attach findings and evidence. Do not substitute report text or a final reply for the tool call. If the node has no custom deliverable file configured and the conclusion cites the knowledge base, output the complete conclusion containing [[knowledge:<id>]] markers as the final reply, and do not overwrite it with a short acknowledgement after submitting the terminal state. The node is complete only when this tool call succeeds.`, reworkInstruction)
}
