package domain

import (
	"fmt"
	"strings"
)

// StripPreviewBuild removes the synthetic preview node so the LOOP
// catalog never persists an engine-injected step.
func StripPreviewBuild(wf WorkflowDefinition) WorkflowDefinition {
	nodes := make([]WorkflowNode, 0, len(wf.Nodes))
	for _, node := range wf.Nodes {
		if IsPreviewBuildNode(node.ID) {
			continue
		}
		nodes = append(nodes, node)
	}
	edges := make([]WorkflowEdge, 0, len(wf.Edges))
	for _, edge := range wf.Edges {
		if IsPreviewBuildNode(edge.Source) || IsPreviewBuildNode(edge.Target) {
			continue
		}
		edges = append(edges, edge)
	}
	wf.Nodes = nodes
	wf.Edges = edges
	return wf
}

// AttachPreviewBuild guarantees the preview build node exists when the
// contract is enabled. A user-placed node keeps its own position and edges
// (the canvas allows inserting the build anywhere in the flow); only when the
// node is missing is it appended after every current success sink.
func AttachPreviewBuild(wf WorkflowDefinition) (WorkflowDefinition, error) {
	if wf.Preview != nil {
		preview := *wf.Preview
		wf.Preview = &preview
	}
	if err := wf.Preview.Validate(); err != nil {
		return wf, err
	}
	if !wf.Preview.Static() {
		return StripPreviewBuild(wf), nil
	}
	for i, node := range wf.Nodes {
		if IsPreviewBuildNode(node.ID) {
			// Older catalog definitions may already contain the preview node.
			// Preserve branch-aware joins and refresh the executor owned by the preview contract.
			wf.Nodes = append([]WorkflowNode(nil), wf.Nodes...)
			if wf.Nodes[i].JoinRule == "" {
				wf.Nodes[i].JoinRule = "none_failed_min_one_success"
			}
			if wf.Nodes[i].ExecutorID != wf.Preview.SelectedExecutorID() {
				wf.Nodes[i].ExecutorID = wf.Preview.SelectedExecutorID()
			}

			return wf, nil
		}
	}
	node := PreviewBuildNode(wf)
	sinks := previewSuccessSinks(wf)
	wf.Nodes = append(wf.Nodes, node)
	for i, source := range sinks {
		wf.Edges = append(wf.Edges, WorkflowEdge{
			ID:     fmt.Sprintf("%s-%d", PreviewBuildEdgeID, i+1),
			Source: source,
			Target: node.ID,
			When:   "success",
		})
	}
	return wf, nil
}

func PreviewBuildNode(wf WorkflowDefinition) WorkflowNode {
	contract := wf.Preview
	x, y := previewBuildPosition(wf.Nodes)
	return WorkflowNode{
		ID:              PreviewBuildNodeID,
		Name:            "Build static site",
		Type:            "agent",
		AgentID:         PreviewBuildAgentID,
		ExecutorID:      contract.SelectedExecutorID(),
		ExecutionScope:  ExecutionScopeRun,
		JoinRule:        "none_failed_min_one_success",
		ArtifactOutputs: []ArtifactContract{PreviewBuildArtifact(contract)},
		OnFailure:       "fail",
		RetryStrategy:   "targeted_fix",
		CarryOver:       []string{"last_error"},
		MaxAttempts:     2,
		MaxReworks:      1,
		Position:        Position{X: x, Y: y},
	}
}

func PreviewBuildAgent(contract *PreviewContract) AgentDefinition {
	executorID := contract.SelectedExecutorID()
	model := ""
	if executorID != "" {
		model = contract.ModelOrDefault()
	}
	return AgentDefinition{
		ID:              PreviewBuildAgentID,
		Name:            "Build static site",
		Description:     "System step: builds a hostable static site and archives it as the preview.",
		ExecutorID:      executorID,
		Model:           model,
		Prompt:          PreviewBuildPrompt(contract),
		ArtifactOutputs: []ArtifactContract{PreviewBuildArtifact(contract)},
		Loop: AgentLoopPolicy{
			Enabled:       true,
			MaxIterations: 2,
			ExitCondition: "all_gates_pass",
			OnExhausted:   "fail",
		},
	}
}

func PreviewBuildArtifact(contract *PreviewContract) ArtifactContract {
	return ArtifactContract{
		Name:     "frontend-preview",
		Path:     contract.EntryRel(),
		Required: true,
	}
}

func PreviewBuildPrompt(contract *PreviewContract) string {
	source := contract.SourceOrDist()
	index := contract.Index()
	entry := contract.EntryRel()
	return "Package the frontend application in the current workspace into a static site that can be hosted on its own, so the user never has to hand-write a build script.\n\n" +
		"This is the build step AgentFlow appends automatically when a LOOP has \"Frontend preview\" enabled. The workspace may contain one or more repository subdirectories, and the upstream nodes have already finished implementation and testing. After the build, the platform packages the static directory and deletes the workspace.\n\n" +
		"### Steps\n\n" +
		"1. Identify the frontend project (package.json, vite, webpack, rspack, next static export, and so on).\n" +
		"2. If the workspace has no frontend project (no Vite/webpack/Next config, no package.json with frontend dependencies, no index.html), do not start a new project or hand-write a preview page, do not create `" + source + "/" + index + "`, just explain why and finish.\n" +
		"3. Install dependencies and run the production build; do not start a development server.\n" +
		"4. The production build must use a relative asset root: set `base: './'` for Vite and `publicPath: 'auto'` or `'./'` for webpack/rspack; never use `base: '/'` or hard-code assets to the site root.\n" +
		"5. Do not depend on a development server; when the preview opens, the user can configure a backend address and the gateway intercepts fetch/XHR and forwards it to that address, so do not write a separate set of absolute API calls just for the preview.\n" +
		"6. Put the final browsable static files in the workspace root directory `" + source + "/`, with `" + index + "` as the entry file; if the output lands inside a repository subdirectory, copy or sync it to `" + source + "/` in the workspace root.\n" +
		"7. Do not change the git remote and do not commit unrelated files; if the build fails, fix only the failing items based on the log and retry.\n\n" +
		"### Done criteria\n\n" +
		"- The static site entry `" + entry + "` must exist and open directly, and the same directory must contain the JS/CSS/assets the page references.\n" +
		"- Asset URLs in the entry and chunks must be relative paths (`./assets/...`) and must not depend on the site-root `/assets/`.\n" +
		"- Do not leave behind a development server that needs `npm run dev` to be reachable.\n\n" +
		"### Do not\n\n" +
		"- Use only the existing repositories; do not start unrelated projects.\n" +
		"- Never fabricate a static site in a non-frontend repository to satisfy the artifact contract.\n" +
		"- Do not copy source code, node_modules or .git into " + source + ".\n"
}

func previewSuccessSinks(wf WorkflowDefinition) []string {
	outgoing := map[string]bool{}
	for _, edge := range wf.Edges {
		if strings.TrimSpace(edge.When) != "" && !strings.EqualFold(edge.When, "success") {
			continue
		}
		outgoing[edge.Source] = true
	}
	sinks := make([]string, 0, len(wf.Nodes))
	for _, node := range wf.Nodes {
		if outgoing[node.ID] {
			continue
		}
		sinks = append(sinks, node.ID)
	}
	return sinks
}

func previewBuildPosition(nodes []WorkflowNode) (float64, float64) {
	if len(nodes) == 0 {
		return 110, 120
	}
	maxX, maxY := nodes[0].Position.X, nodes[0].Position.Y
	for _, node := range nodes[1:] {
		if node.Position.X > maxX {
			maxX = node.Position.X
		}
		if node.Position.Y > maxY {
			maxY = node.Position.Y
		}
	}
	return maxX + 280, maxY
}
