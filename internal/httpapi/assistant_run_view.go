package httpapi

import (
	"encoding/json"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"time"

	"agentflow/internal/domain"
)

// Raw Run payloads open with the frozen workflow snapshot (often 10k+ chars,
// and every list item repeats it), so the assistant's tool-result budget used
// to end before node states. The assistant then could not see which node
// failed, why, or what a human gate was waiting for. These views keep the
// diagnosis and drop what the UI already shows elsewhere.
const (
	assistantRunListLimit  = 30
	assistantRunErrorLimit = 1500
	assistantRunOutputTail = 1200
	assistantRunBriefTail  = 240
)

type assistantCredentialFix struct {
	Field    string   `json:"field"`
	Label    string   `json:"label"`
	Owner    string   `json:"owner,omitempty"`
	Settings string   `json:"settings"`
	HelpURL  string   `json:"helpUrl,omitempty"`
	Steps    []string `json:"steps"`
}

type assistantRunProblem struct {
	NodeID     string                  `json:"nodeId,omitempty"`
	NodeName   string                  `json:"nodeName,omitempty"`
	Kind       string                  `json:"kind"`
	Reason     string                  `json:"reason"`
	Credential *assistantCredentialFix `json:"credential,omitempty"`
}

type assistantRunNodeView struct {
	ID          string             `json:"id"`
	Name        string             `json:"name,omitempty"`
	Type        string             `json:"type,omitempty"`
	Status      string             `json:"status"`
	Attempt     int                `json:"attempt,omitempty"`
	ReworkCount int                `json:"reworkCount,omitempty"`
	Model       string             `json:"model,omitempty"`
	Error       string             `json:"error,omitempty"`
	Feedback    string             `json:"feedback,omitempty"`
	Gate        *domain.GateResult `json:"gateResult,omitempty"`
	OutputTail  string             `json:"outputTail,omitempty"`
	StartedAt   *time.Time         `json:"startedAt,omitempty"`
	FinishedAt  *time.Time         `json:"finishedAt,omitempty"`
}

type assistantRunRepository struct {
	Name       string `json:"name,omitempty"`
	CloneURL   string `json:"cloneUrl,omitempty"`
	BaseBranch string `json:"baseBranch,omitempty"`
	WorkBranch string `json:"workBranch,omitempty"`
}

type assistantRunView struct {
	ID               string                   `json:"id"`
	WorkflowID       string                   `json:"workflowId,omitempty"`
	WorkflowName     string                   `json:"workflowName,omitempty"`
	Status           string                   `json:"status"`
	AdmissionState   string                   `json:"admissionState,omitempty"`
	CancelRequested  bool                     `json:"cancelRequested,omitempty"`
	PauseRequested   bool                     `json:"pauseRequested,omitempty"`
	ResponsibleUser  string                   `json:"responsibleUser,omitempty"`
	ExecutionContext domain.TelemetryContext  `json:"executionContext"`
	Input            string                   `json:"input,omitempty"`
	Repositories     []assistantRunRepository `json:"repositories,omitempty"`
	Problems         []assistantRunProblem    `json:"problems"`
	Nodes            []assistantRunNodeView   `json:"nodes"`
	RecentEvents     []domain.RunEvent        `json:"recentEvents,omitempty"`
	Usage            domain.TokenUsage        `json:"usage"`
	ArtifactCount    int                      `json:"artifactCount,omitempty"`
	CreatedAt        time.Time                `json:"createdAt"`
	UpdatedAt        time.Time                `json:"updatedAt"`
	Note             string                   `json:"note"`
}

type assistantRunBrief struct {
	ID           string                `json:"id"`
	WorkflowName string                `json:"workflowName,omitempty"`
	Status       string                `json:"status"`
	IssueID      string                `json:"issueId,omitempty"`
	IssueNumber  int64                 `json:"issueNumber,omitempty"`
	Progress     string                `json:"progress"`
	Active       []string              `json:"activeNodes,omitempty"`
	Problems     []assistantRunProblem `json:"problems,omitempty"`
	CreatedAt    time.Time             `json:"createdAt"`
	UpdatedAt    time.Time             `json:"updatedAt"`
}

type assistantCredentialRule struct {
	field, label string
	rule         *regexp.Regexp
	help         string
	steps        []string
}

var assistantCredentialRules = append([]assistantCredentialRule{
	{"executors", "Executors", regexp.MustCompile(`配置至少一个 CLI 的凭据|选择已配置个人凭据的执行器|(?i)choose an executor with personal credentials configured|credentials for at least one CLI`), "", []string{"Add the executor you want to use under Personal settings, then retry"}}, // i18n:zh-compat — also match Chinese error text
	{"codexApiKey", "Codex API Key", regexp.MustCompile(`(?i)Codex[^。\n]{0,16}API Key`), "", []string{
		"In LoopForge, open \"Personal settings → Codex API Key\", enter the key (and Base URL) and save, or switch the runner's authentication back to its local login",
		"Go back to the run and retry the failed step",
	}},
	{"claudeCodeApiKey", "Claude Code API Key", regexp.MustCompile(`(?i)Claude Code[^。\n]{0,16}API Key`), "", []string{
		"In LoopForge, open \"Personal settings → Claude Code API Key\", enter the key (and Base URL) and save, or switch the runner's authentication back to its local login",
		"Go back to the run and retry the failed step",
	}},
	{"codeBuddyApiKey", "CodeBuddy API Key", regexp.MustCompile(`(?i)CodeBuddy[^。\n]{0,20}(API Key|Key|凭据|credential)`), "https://www.codebuddy.ai/profile/keys", []string{ // i18n:zh-compat — also match Chinese error text
		"Confirm which site your CodeBuddy account belongs to and create an API Key there: international site https://www.codebuddy.ai/profile/keys, China site https://copilot.tencent.com/profile/, iOA https://tencent.sso.copilot.tencent.com/profile/keys",
		"In LoopForge, open \"Personal settings → CodeBuddy API Key\", choose the same network environment, paste the key and save; keys for third-party models such as DeepSeek or OpenAI cannot be used as a CodeBuddy key",
		"Go back to the run and retry the failed step",
	}},
	{"gitSshKey", "Git SSH key", regexp.MustCompile(`Git SSH (密钥|私钥|(?i:private key|key))`), "", []string{ // i18n:zh-compat — also match Chinese error text
		"Add the public key to your code hosting account and grant write access to the repository as needed",
		"In LoopForge, open \"Personal settings → Git SSH key\" and add a private key without a passphrase for this host; repositories on the same host share it automatically",
		"Ask an administrator to trust the repository's SSH host, then retry",
	}},
	{"gitToken", "GitHub Git Token", regexp.MustCompile(`(?i)Git Token|工蜂[^。\n]{0,12}令牌|Gongfeng[^.\n]{0,12}token|could not read Username|Authentication failed|HTTP Basic: Access denied|terminal prompts disabled|requested URL returned error: 40[13]`), "https://github.com/settings/tokens", []string{ // i18n:zh-compat — also match Chinese error text
		"Open GitHub \"Settings → Developer settings → Personal access tokens\" and create a token",
		"Grant read and write access to Contents and Pull requests on the target repository, and copy the token as soon as it is created",
		"In LoopForge, open \"Personal settings → GitHub Git Token\", paste it and click \"Validate\"; it is saved automatically once it passes",
		"Go back to the run and retry the failed step",
	}},
}, agentCLICredentialRules()...)

func agentCLICredentialRules() []assistantCredentialRule {
	var rules []assistantCredentialRule
	for _, kind := range domain.AgentCLIExecutorKinds {
		name := assistantEngineLabel(kind)
		label := name + " API Key"
		rules = append(rules, assistantCredentialRule{
			field: assistantEngineCredentialField(kind), label: label,
			rule:  regexp.MustCompile(`(?i)\b` + regexp.QuoteMeta(name) + `[^。\n]{0,20}API Key`),
			steps: []string{"Check the credentials under \"Personal settings → " + label + "\", save, then retry"},
		})
	}
	return rules
}

// assistantCredentialProblem mirrors credentialHint in chatbot/src/credentials.js.
func assistantCredentialProblem(text, owner string) *assistantCredentialFix {
	if strings.TrimSpace(text) == "" {
		return nil
	}
	for _, item := range assistantCredentialRules {
		if item.rule.MatchString(text) {
			return &assistantCredentialFix{Field: item.field, Label: item.label, Owner: owner, Settings: "Personal settings → " + item.label, HelpURL: item.help, Steps: item.steps}
		}
	}
	return nil
}

func (h *assistantHandlers) assistantRunOwner(run domain.Run) string {
	if h == nil || h.deps == nil || h.repo == nil || run.ExecutionContext.ResponsibleUserID <= 0 {
		return ""
	}
	if user, ok := h.repo.User(run.ExecutionContext.ResponsibleUserID); ok {
		return strings.TrimSpace(user.LoginName)
	}
	return ""
}

// assistantRunResult reshapes Run payloads returned to the assistant. Other
// operations and unparsable bodies pass through unchanged.
func (h *assistantHandlers) assistantRunResult(op string, body []byte) []byte {
	switch op {
	case "runs_get":
		var run domain.Run
		if json.Unmarshal(body, &run) != nil || run.ID == "" {
			return body
		}
		if out, err := json.Marshal(h.assistantRunDetail(run)); err == nil {
			return out
		}
	case "runs_list", "issues_runs_list":
		var runs []domain.Run
		if json.Unmarshal(body, &runs) != nil {
			return body
		}
		sort.SliceStable(runs, func(i, j int) bool { return runs[i].UpdatedAt.After(runs[j].UpdatedAt) })
		shown := runs
		if len(shown) > assistantRunListLimit {
			shown = shown[:assistantRunListLimit]
		}
		items := make([]assistantRunBrief, 0, len(shown))
		for _, run := range shown {
			items = append(items, h.assistantRunBrief(run))
		}
		out, err := json.Marshal(map[string]any{
			"total": len(runs),
			"shown": len(items),
			"runs":  items,
			"note":  "Summaries sorted by update time, newest first; problems lists the failed nodes and the nodes waiting for confirmation, with reasons. For the full diagnosis of one run (node errors, gate reasons, credential fix steps) call runs_get.",
		})
		if err == nil {
			return out
		}
	}
	return body
}

func (h *assistantHandlers) assistantRunDetail(run domain.Run) assistantRunView {
	owner := h.assistantRunOwner(run)
	view := assistantRunView{
		ID:               run.ID,
		WorkflowID:       run.WorkflowID,
		WorkflowName:     run.WorkflowSnapshot.Name,
		Status:           run.Status,
		AdmissionState:   run.AdmissionState,
		CancelRequested:  run.CancelRequested,
		PauseRequested:   run.PauseRequested,
		ResponsibleUser:  owner,
		ExecutionContext: run.ExecutionContext,
		Input:            truncateRunes(run.Input, 800),
		Usage:            run.Usage,
		ArtifactCount:    run.ArtifactCount,
		CreatedAt:        run.CreatedAt,
		UpdatedAt:        run.UpdatedAt,
		Note:             "Large fields such as workflowSnapshot are omitted. problems lists the failed nodes and the nodes waiting for human confirmation, with reasons; credential names the personal credential the run's responsible user must configure, with the steps. Use runs_logs_list for node execution logs and runs_telemetry_list for telemetry.",
	}
	for _, rc := range run.RepositoryContexts() {
		view.Repositories = append(view.Repositories, assistantRunRepository{Name: rc.Name, CloneURL: rc.CloneURL, BaseBranch: repositoryBaseBranchName(rc), WorkBranch: rc.WorkBranch})
	}
	problems := map[string]bool{}
	for _, item := range assistantRunProblems(run, owner, assistantRunErrorLimit) {
		problems[item.NodeID] = true
		view.Problems = append(view.Problems, item)
	}
	for _, id := range assistantRunNodeOrder(run) {
		node := run.Nodes[id]
		def := assistantRunNodeDefinition(run, id)
		item := assistantRunNodeView{ID: id, Name: def.Name, Type: def.Type, Status: "pending"}
		if node != nil {
			item.Status = node.Status
			item.Attempt = node.Attempt
			item.ReworkCount = node.ReworkCount
			item.Model = node.Model
			item.Error = truncateRunes(node.Error, assistantRunErrorLimit)
			item.Feedback = truncateRunes(node.Feedback, 600)
			item.Gate = assistantGateView(node.GateResult)
			tail := assistantRunBriefTail
			if problems[id] {
				tail = assistantRunOutputTail
			}
			item.OutputTail = tailRunes(node.Output, tail)
			if !node.StartedAt.IsZero() {
				started := node.StartedAt
				item.StartedAt = &started
			}
			if !node.FinishedAt.IsZero() {
				finished := node.FinishedAt
				item.FinishedAt = &finished
			}
		}
		view.Nodes = append(view.Nodes, item)
	}
	if n := len(run.Events); n > 0 {
		view.RecentEvents = append([]domain.RunEvent(nil), run.Events[max(0, n-8):]...)
	}
	if view.Problems == nil {
		view.Problems = []assistantRunProblem{}
	}
	return view
}

func (h *assistantHandlers) assistantRunBrief(run domain.Run) assistantRunBrief {
	brief := assistantRunBrief{
		ID:           run.ID,
		WorkflowName: run.WorkflowSnapshot.Name,
		Status:       run.Status,
		IssueID:      run.ExecutionContext.IssueID,
		IssueNumber:  int64(run.ExecutionContext.IssueNumber),
		CreatedAt:    run.CreatedAt,
		UpdatedAt:    run.UpdatedAt,
	}
	order := assistantRunNodeOrder(run)
	done := 0
	for _, id := range order {
		node := run.Nodes[id]
		if node == nil {
			continue
		}
		switch node.Status {
		case "succeeded", "skipped":
			done++
		case "running", "waiting_approval":
			name := assistantRunNodeDefinition(run, id).Name
			if name == "" {
				name = id
			}
			brief.Active = append(brief.Active, name+" ("+node.Status+")")
		}
	}
	brief.Progress = strconv.Itoa(done) + "/" + strconv.Itoa(len(order))
	if run.Status != "succeeded" && run.Status != "canceled" && run.Status != "cancelled" {
		brief.Problems = assistantRunProblems(run, h.assistantRunOwner(run), 300)
	}
	return brief
}

// assistantRunProblems lists the nodes a human has to look at: failures with
// their error and human gates with what they are waiting for.
func assistantRunProblems(run domain.Run, owner string, limit int) []assistantRunProblem {
	var out []assistantRunProblem
	for _, id := range assistantRunNodeOrder(run) {
		node := run.Nodes[id]
		if node == nil {
			continue
		}
		def := assistantRunNodeDefinition(run, id)
		name := def.Name
		if name == "" {
			name = id
		}
		if reason, next := node.RecoverySummary(); reason != "" && !run.PauseRequested {
			out = append(out, assistantRunProblem{NodeID: id, NodeName: name, Kind: "failed", Reason: truncateRunes(reason+next, limit)})
			continue
		}
		switch node.Status {
		case "failed":
			reason := strings.TrimSpace(node.Error)
			if reason == "" && node.GateResult != nil {
				reason = strings.TrimSpace(node.GateResult.Reason)
			}
			if reason == "" {
				reason = "the node failed but no error was recorded; use runs_logs_list to see the execution log"
			}
			out = append(out, assistantRunProblem{NodeID: id, NodeName: name, Kind: "failed", Reason: truncateRunes(reason, limit), Credential: assistantCredentialProblem(reason, owner)})
		case "waiting_approval":
			reason := ""
			if gate := node.GateResult; gate != nil {
				reason = strings.TrimSpace(strings.Join(nonEmpty(gate.Reason, gate.ActionRequired), "; action required: "))
			}
			if reason == "" {
				reason = strings.TrimSpace(strings.TrimPrefix(strings.TrimSpace(node.Error), "agent requested human confirmation:"))
			}
			if reason == "" && def.Type == "approval" {
				reason = domain.ApprovalWaitReason(run, id)
			}
			if reason == "" {
				reason = "waiting for human confirmation"
			}
			out = append(out, assistantRunProblem{NodeID: id, NodeName: name, Kind: "waiting_approval", Reason: truncateRunes(reason, limit), Credential: assistantCredentialProblem(reason, owner)})
		}
	}
	if run.IsWorkspace() {
		out = append(out, workspacePreparationProblems(run, owner, limit)...)
	}
	if len(out) == 0 && run.Status == "failed" {
		reason := "the run failed but no node recorded an error"
		for i := len(run.Events) - 1; i >= 0; i-- {
			if msg := strings.TrimSpace(run.Events[i].Message); msg != "" {
				reason = msg
				break
			}
		}
		out = append(out, assistantRunProblem{Kind: "failed", Reason: truncateRunes(reason, limit), Credential: assistantCredentialProblem(reason, owner)})
	}
	return out
}

// workspacePreparationStages are the steps the engine records on a run as
// workspace.<stage>.<started|progress|completed|failed> events, in the order
// they run.
var workspacePreparationStages = []struct{ key, name string }{
	{"clone", "Clone repository"},
	{"image", "Build sandbox image"},
	{"preparation", "Workspace preparation script"},
}

// workspacePreparationProblems reports each preparation stage whose latest
// attempt failed. A conversation workspace has no nodes, so without this a
// failed clone or image build left problems empty. A later start or success
// of the same stage clears the failure.
func workspacePreparationProblems(run domain.Run, owner string, limit int) []assistantRunProblem {
	failed := map[string]string{}
	for _, event := range run.Events {
		rest, ok := strings.CutPrefix(event.Type, "workspace.")
		if !ok {
			continue
		}
		stage, kind, ok := strings.Cut(rest, ".")
		if !ok {
			continue
		}
		switch kind {
		case "failed":
			failed[stage] = strings.TrimSpace(event.Message)
		case "started", "completed":
			delete(failed, stage)
		}
	}
	var out []assistantRunProblem
	for _, stage := range workspacePreparationStages {
		reason, ok := failed[stage.key]
		if !ok {
			continue
		}
		if reason == "" {
			reason = stage.name + " failed"
		}
		out = append(out, assistantRunProblem{NodeName: stage.name, Kind: "failed", Reason: truncateRunes(reason, limit), Credential: assistantCredentialProblem(reason, owner)})
	}
	return out
}

func assistantRunNodeOrder(run domain.Run) []string {
	seen := map[string]bool{}
	var order []string
	for _, node := range run.WorkflowSnapshot.Nodes {
		if node.ID != "" && !seen[node.ID] {
			seen[node.ID] = true
			order = append(order, node.ID)
		}
	}
	var extra []string
	for id := range run.Nodes {
		if !seen[id] {
			extra = append(extra, id)
		}
	}
	sort.Strings(extra)
	return append(order, extra...)
}

func assistantRunNodeDefinition(run domain.Run, id string) domain.WorkflowNode {
	for _, node := range run.WorkflowSnapshot.Nodes {
		if node.ID == id {
			return node
		}
	}
	return domain.WorkflowNode{ID: id}
}

func assistantGateView(gate *domain.GateResult) *domain.GateResult {
	if gate == nil {
		return nil
	}
	out := *gate
	out.Reason = truncateRunes(gate.Reason, 800)
	out.ActionRequired = truncateRunes(gate.ActionRequired, 600)
	out.Summary = truncateRunes(gate.Summary, 600)
	if len(out.Findings) > 6 {
		out.Findings = out.Findings[:6]
	}
	findings := make([]domain.GateFinding, 0, len(out.Findings))
	for _, finding := range out.Findings {
		finding.Evidence = truncateRunes(finding.Evidence, 200)
		findings = append(findings, finding)
	}
	out.Findings = findings
	return &out
}

func repositoryBaseBranchName(rc domain.RepositoryContext) string {
	if branch := strings.TrimSpace(rc.BaseBranch); branch != "" {
		return branch
	}
	return strings.TrimSpace(rc.DefaultBranch)
}

func tailRunes(text string, max int) string {
	runes := []rune(strings.TrimSpace(text))
	if len(runes) <= max {
		return string(runes)
	}
	return "…" + string(runes[len(runes)-max:])
}

func nonEmpty(values ...string) []string {
	out := make([]string, 0, len(values))
	for _, value := range values {
		if value = strings.TrimSpace(value); value != "" {
			out = append(out, value)
		}
	}
	return out
}
