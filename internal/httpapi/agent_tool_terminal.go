package httpapi

import (
	"bytes"
	"encoding/json"
	"fmt"
	"io"
	"strings"
	"unicode/utf8"

	"agentflow/internal/domain"
)

const (
	agentToolMaxQuestions   = 12
	agentToolMaxOptions     = 10
	agentToolMaxQuestionLen = 500
	agentToolMaxOptionLen   = 200
	agentToolMaxSummaryLen  = 4000
	agentToolMaxMessageLen  = 20000
	agentToolMaxPayload     = 256 << 10
	agentToolMaxDrafts      = assistantMaxBatch
)

const (
	submitClarificationTool      = "submit_clarification"
	submitAssistantReplyTool     = "submit_assistant_reply"
	submitNotificationReportTool = "submit_notification_report"
)

func terminalToolDescriptors(mode AgentToolMode, exec assistantExecMode) []agentToolDescriptor {
	switch mode {
	case AgentToolReport:
		schema, _ := json.Marshal(map[string]any{"type": "object", "additionalProperties": false, "required": []string{"body"}, "properties": map[string]any{
			"title": map[string]any{"type": "string", "maxLength": 200}, "summary": map[string]any{"type": "string", "maxLength": 4000}, "body": map[string]any{"type": "string", "minLength": 1, "maxLength": 20000},
		}})
		return []agentToolDescriptor{{Name: submitNotificationReportTool, Description: "Submit the overall result report for this LOOP. body is required and may use Markdown; summarize only the material provided. If validation fails, fix the arguments and resubmit; a successful submission ends this turn.", InputSchema: schema, Kind: "terminal", Terminal: true, UpstreamName: submitNotificationReportTool}}
	case AgentToolClarify:
		schema, _ := json.Marshal(submitClarificationSchema())
		return []agentToolDescriptor{{
			Name:         submitClarificationTool,
			Description:  "Call this tool to submit the clarification result for this turn. With ready=true, provide summary; otherwise provide specific questions, because gaps cannot be described in summary alone. For multiple-choice questions, provide at least two distinct options; when the user must type something such as a path or a count, set freeText=true and options=[]. If validation fails, fix the arguments and call again; the turn ends only after a successful submission.",
			InputSchema:  schema,
			Kind:         "terminal",
			Terminal:     true,
			UpstreamName: submitClarificationTool,
		}}
	case AgentToolAssistant:
		schema, _ := json.Marshal(submitAssistantReplySchema(exec))
		return []agentToolDescriptor{{
			Name:         submitAssistantReplyTool,
			Description:  submitAssistantReplyDescription(exec),
			InputSchema:  schema,
			Kind:         "terminal",
			Terminal:     true,
			UpstreamName: submitAssistantReplyTool,
		}}
	default:
		return nil
	}
}

// submitAssistantReplyDescription describes what drafts are for in each session execution mode:
// confirm routes every write through drafts; assisted lets an AI reviewer decide without drafts; auto does not use drafts at all.
// The tool description is the key signal for whether the model writes directly or submits a draft, so it must match the gateway's
// write interception policy.
func submitAssistantReplyDescription(exec assistantExecMode) string {
	switch {
	case exec.ReviewWrites:
		return "This tool is only for submitting write drafts that await confirmation, and a successful call ends the turn immediately. The current mode is Approve for me: call platform write tools directly, and an independent AI reviewer decides whether to allow or deny each one, with no manual approval. Do not call this tool; after finishing the operation or receiving a denial, summarize the result or explain the reason to the user in natural language."
	case exec.AutoWrite && !exec.ConfirmDangerous:
		return "This tool is only for submitting write drafts that await confirmation, and a successful call ends the turn immediately. The current mode is Full access: platform write tools are authorized to run directly. After completing all operations, summarize the actual results in natural language. Do not call this tool; empty drafts and progress placeholder replies are not accepted."
	case exec.AutoWrite && exec.ConfirmDangerous:
		return "Use this tool only to submit write drafts that await confirmation; a successful call ends the turn immediately. Save-type platform write tools take effect when called directly; only dangerous writes the platform blocks (delete, publish, dispatch, start) go into drafts (at most 1 per turn, with full parameters; for deletions, check references first and include the target id) for the user to confirm. message summarizes the actual results and the operation awaiting confirmation. Empty drafts and progress placeholder replies are not accepted; in every other case, reply in natural language and keep working on the user's request."
	default:
		return "Use this tool only to submit write drafts that await confirmation; a successful call ends the turn immediately. To write to the platform, put the operation in drafts (at most 1 draft per turn; before submitting a deletion, check reference dependencies with a read-only tool); it runs only after the user confirms. message describes the actual query results and the operation awaiting confirmation. Empty drafts and progress placeholder replies are not accepted; answer plain questions and read-only queries in natural language. Before submitting a draft, look up the operation's exact parameters with workbench_tool_schema and provide the body/path/query wrappers."
	}
}

func submitClarificationSchema() map[string]any {
	return map[string]any{
		"type":                 "object",
		"additionalProperties": false,
		"required":             []string{"summary", "questions", "ready"},
		"properties": map[string]any{
			"summary": map[string]any{"type": "string", "description": "short analysis conclusion for the user"},
			"questions": map[string]any{
				"type":     "array",
				"maxItems": agentToolMaxQuestions,
				"items": map[string]any{
					"type":                 "object",
					"additionalProperties": false,
					"required":             []string{"id", "question", "options", "multiSelect"},
					"properties": map[string]any{
						"id":          map[string]any{"type": "string", "minLength": 1},
						"question":    map[string]any{"type": "string", "minLength": 1},
						"options":     map[string]any{"type": "array", "items": map[string]any{"type": "string", "minLength": 1}, "maxItems": agentToolMaxOptions},
						"multiSelect": map[string]any{"type": "boolean"},
						"freeText":    map[string]any{"type": "boolean", "description": "set to true for an open free-text question, with options=[]; questions are multiple choice by default, and options must provide at least two distinct, actionable choices"},
					},
				},
			},
			"ready": map[string]any{"type": "boolean", "description": "true when the scope of this requirement itself is clear enough to start work; give the clarification conclusion in summary"},
		},
	}
}

// submitAssistantReplySchema offers LOOP proposals only where the user
// answers them: full access starts a LOOP without asking.
func submitAssistantReplySchema(exec assistantExecMode) map[string]any {
	names := assistantWriteToolNameList()
	toolSchema := map[string]any{"type": "string", "description": "required: name of the write tool this draft runs, such as issues_save or issues_dispatch; do not omit it, and do not add the mcp__ prefix"}
	if len(names) > 0 {
		enum := make([]any, 0, len(names)+1)
		for _, name := range names {
			enum = append(enum, name)
		}
		enum = append(enum, "assistant_tasks_save")
		toolSchema["enum"] = enum
	}
	draft := map[string]any{
		"tool":  toolSchema,
		"path":  map[string]any{"type": "object"},
		"query": map[string]any{"type": "object"},
		"body":  map[string]any{},
	}
	if !exec.AutoWrite {
		draft["proposal"] = assistantProposalSchema()
	}
	return map[string]any{
		"type":                 "object",
		"additionalProperties": false,
		"required":             []string{"message", "drafts"},
		"properties": map[string]any{
			"message": map[string]any{"type": "string", "description": "Markdown text shown to the user"},
			"drafts": map[string]any{
				"type":     "array",
				"minItems": 1,
				"maxItems": agentToolMaxDrafts,
				"items": map[string]any{
					"type":                 "object",
					"additionalProperties": false,
					"required":             []string{"tool"},
					"properties":           draft,
				},
			},
		},
	}
}

func assistantWriteToolNameList() []string {
	names := make([]string, 0, len(assistantWriteOperations))
	for name := range assistantWriteOperations {
		names = append(names, name)
	}
	return names
}

func parseSubmitClarificationArgs(raw json.RawMessage) (clarifyModelResult, error) {
	if err := rejectOversizedAgentToolPayload(raw); err != nil {
		return clarifyModelResult{}, err
	}
	if jsonHasKey(raw, "mcpCalls") {
		return clarifyModelResult{}, fmt.Errorf("submit_clarification does not accept mcpCalls")
	}
	var payload struct {
		Summary   string                         `json:"summary"`
		Questions []domain.ClarificationQuestion `json:"questions"`
		Ready     bool                           `json:"ready"`
	}
	if err := json.Unmarshal(raw, &payload); err != nil {
		return clarifyModelResult{}, fmt.Errorf("invalid submit_clarification arguments: %w", err)
	}
	result := clarifyModelResult{
		Summary:   strings.TrimSpace(payload.Summary),
		Questions: sanitizeClarificationQuestions(payload.Questions),
		Ready:     payload.Ready,
	}
	if utf8.RuneCountInString(result.Summary) > agentToolMaxSummaryLen {
		result.Summary = string([]rune(result.Summary)[:agentToolMaxSummaryLen])
	}
	if err := validateSubmitClarification(result); err != nil {
		return clarifyModelResult{}, err
	}
	rawMap := map[string]any{
		"summary":   result.Summary,
		"questions": result.Questions,
		"ready":     result.Ready,
	}
	result.raw = rawMap
	return result, nil
}

func validateSubmitClarification(result clarifyModelResult) error {
	if strings.TrimSpace(result.Summary) != "" {
		if result.Ready {
			return nil
		}
	} else if result.Ready {
		return fmt.Errorf("ready result is missing summary")
	}
	if len(result.Questions) == 0 {
		return fmt.Errorf("questions needs at least one specific question when ready=false; summary alone is not enough. Add the questions and options and call submit_clarification again; for open free-text questions use freeText=true and options=[]")
	}
	seen := map[string]bool{}
	for _, q := range result.Questions {
		id := strings.TrimSpace(q.ID)
		if id == "" {
			return fmt.Errorf("question is missing id")
		}
		if seen[id] {
			return fmt.Errorf("duplicate question id: %s", id)
		}
		seen[id] = true
		if strings.TrimSpace(q.Question) == "" {
			return fmt.Errorf("question text is empty")
		}
		if utf8.RuneCountInString(q.Question) > agentToolMaxQuestionLen {
			return fmt.Errorf("question is too long")
		}
		if len(q.Options) > agentToolMaxOptions {
			return fmt.Errorf("a question has too many options")
		}
		if q.FreeText {
			if len(q.Options) != 0 || q.MultiSelect {
				return fmt.Errorf("question %s: a freeText=true question must use options=[] and multiSelect=false", id)
			}
		} else {
			options := map[string]bool{}
			for _, option := range q.Options {
				if option = strings.TrimSpace(option); option != "" {
					options[option] = true
				}
			}
			if len(options) < 2 {
				return fmt.Errorf("question %s: a multiple-choice question needs at least two distinct options; add them and call submit_clarification again, or use freeText=true and options=[] for an open free-text question", id)
			}
		}
	}
	if len(result.Questions) > agentToolMaxQuestions {
		return fmt.Errorf("too many questions (more than %d)", agentToolMaxQuestions)
	}
	return nil
}

func sanitizeClarificationQuestions(in []domain.ClarificationQuestion) []domain.ClarificationQuestion {
	out := make([]domain.ClarificationQuestion, 0, len(in))
	for _, q := range in {
		q.ID = strings.TrimSpace(q.ID)
		q.Question = strings.TrimSpace(q.Question)
		opts := make([]string, 0, len(q.Options))
		for _, opt := range q.Options {
			opt = strings.TrimSpace(opt)
			if opt == "" {
				continue
			}
			if utf8.RuneCountInString(opt) > agentToolMaxOptionLen {
				opt = string([]rune(opt)[:agentToolMaxOptionLen])
			}
			opts = append(opts, opt)
		}
		q.Options = opts
		if q.ID == "" && q.Question == "" && len(q.Options) == 0 {
			continue
		}
		out = append(out, q)
	}
	return out
}

func parseSubmitAssistantReplyArgs(raw json.RawMessage, projectID string) (assistantReply, error) {
	if err := rejectOversizedAgentToolPayload(raw); err != nil {
		return assistantReply{}, err
	}
	var payload assistantReply
	if err := json.Unmarshal(raw, &payload); err != nil {
		return assistantReply{}, fmt.Errorf("invalid submit_assistant_reply arguments: %w", err)
	}
	if jsonHasKey(raw, "lookups") || jsonHasKey(raw, "mcpCalls") {
		return assistantReply{}, fmt.Errorf("submit_assistant_reply does not accept lookups or mcpCalls")
	}
	payload.Message = strings.TrimSpace(payload.Message)
	if payload.Message == "" {
		return assistantReply{}, fmt.Errorf("message must not be empty")
	}
	if utf8.RuneCountInString(payload.Message) > agentToolMaxMessageLen {
		payload.Message = string([]rune(payload.Message)[:agentToolMaxMessageLen])
	}
	if payload.Drafts == nil {
		payload.Drafts = []assistantDraft{}
	}
	if err := validateAssistantBatch(payload); err != nil {
		return assistantReply{}, err
	}
	for i := range payload.Drafts {
		if err := validateAssistantDraft(&payload.Drafts[i], projectID); err != nil {
			return assistantReply{}, err
		}
	}
	return payload, nil
}

func jsonHasKey(raw json.RawMessage, key string) bool {
	var obj map[string]json.RawMessage
	if json.Unmarshal(raw, &obj) != nil {
		return false
	}
	_, ok := obj[key]
	return ok
}

func rejectOversizedAgentToolPayload(raw json.RawMessage) error {
	if len(raw) > agentToolMaxPayload {
		return fmt.Errorf("tool arguments are too large")
	}
	return nil
}

func parseSubmitNotificationReportArgs(raw json.RawMessage) (domain.AINotificationContent, error) {
	var report domain.AINotificationContent
	if err := rejectOversizedAgentToolPayload(raw); err != nil {
		return report, err
	}
	decoder := json.NewDecoder(bytes.NewReader(raw))
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(&report); err != nil {
		return report, fmt.Errorf("invalid report arguments")
	}
	if err := decoder.Decode(new(any)); err != io.EOF {
		return report, fmt.Errorf("report arguments must be a single JSON object")
	}
	report.Title = strings.TrimSpace(report.Title)
	report.Summary = strings.TrimSpace(report.Summary)
	report.Body = strings.TrimSpace(report.Body)
	if report.Body == "" {
		return report, fmt.Errorf("body must not be empty; write the full report and resubmit")
	}
	if utf8.RuneCountInString(report.Title) > 200 || utf8.RuneCountInString(report.Summary) > 4000 || utf8.RuneCountInString(report.Body) > 20000 {
		return report, fmt.Errorf("report exceeds the length limit: title 200, summary 4000, body 20000 characters")
	}
	return report, nil
}
