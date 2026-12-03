package evolution

import (
	"encoding/json"
	"fmt"
	"regexp"
	"strings"

	"agentflow/internal/domain"
)

// Evidence is one diagnosis sample shown to the improver. Holdout,
// regression and pinned samples are never passed here.
type Evidence struct {
	RunID       string            `json:"runId"`
	WorkflowID  string            `json:"workflowId,omitempty"`
	Status      string            `json:"status"`
	NodeID      string            `json:"nodeId,omitempty"`
	Tokens      int64             `json:"tokens,omitempty"`
	ToolCalls   int               `json:"toolCalls,omitempty"`
	DurationSec float64           `json:"durationSec,omitempty"`
	Input       string            `json:"input,omitempty"`
	Error       string            `json:"error,omitempty"`
	Feedback    string            `json:"feedback,omitempty"`
	Output      string            `json:"output,omitempty"`
	ToolTrace   *ToolTraceSummary `json:"toolTrace,omitempty"`
}

// MaxRefineRounds caps automatic reflection-and-refinement retries after an
// initial candidate fails replay validation.
const MaxRefineRounds = 1

// ReplayCritique summarizes one diagnosis replay outcome for reflection so the
// improver can see why the previous draft failed and fix it directly.
// Holdout, regression and pinned sample details must never be passed here.
type ReplayCritique struct {
	SourceRunID  string            `json:"sourceRunId"`
	ReplayRunID  string            `json:"replayRunId,omitempty"`
	SourceStatus string            `json:"sourceStatus,omitempty"`
	ReplayStatus string            `json:"replayStatus,omitempty"`
	Outcome      string            `json:"outcome"`
	Error        string            `json:"error,omitempty"`
	SourceTokens int64             `json:"sourceTokens,omitempty"`
	ReplayTokens int64             `json:"replayTokens,omitempty"`
	SourceTools  int               `json:"sourceTools,omitempty"`
	ReplayTools  int               `json:"replayTools,omitempty"`
	SourceDurSec float64           `json:"sourceDurSec,omitempty"`
	ReplayDurSec float64           `json:"replayDurSec,omitempty"`
	ToolTrace    *ToolTraceSummary `json:"toolTrace,omitempty"`
}

// Candidate is the improver's proposed body.
type Candidate struct {
	Title     string                  `json:"title"`
	Rationale string                  `json:"rationale"`
	Content   string                  `json:"content"`
	Review    *domain.EvoChangeReview `json:"review,omitempty"`
}

const maxCandidateBytes = 60000

// BuildEvidence extracts what the improver may see from a diagnosis run.
func BuildEvidence(run domain.Run, finding domain.EvoFinding) Evidence {
	ev := Evidence{
		RunID:       run.ID,
		WorkflowID:  run.WorkflowID,
		Status:      run.Status,
		Tokens:      RunTokens(run),
		ToolCalls:   RunToolCalls(run),
		DurationSec: round1(float64(RunDurationMs(run)) / 1000.0),
		Input:       domain.TrimEvoText(run.Input, 1200),
	}
	for _, sig := range finding.Signals {
		if sig.RunID != run.ID {
			continue
		}
		ev.NodeID = sig.NodeID
		switch sig.Kind {
		case SignalNodeFailed:
			ev.Error = domain.TrimEvoText(sig.Detail, 800)
		default:
			if ev.Feedback == "" {
				ev.Feedback = domain.TrimEvoText(sig.Detail, 800)
			}
		}
		break
	}
	if nr := run.Nodes[ev.NodeID]; nr != nil {
		if ev.Error == "" {
			ev.Error = domain.TrimEvoText(nr.Error, 800)
		}
		if ev.Feedback == "" {
			ev.Feedback = domain.TrimEvoText(nr.Feedback, 800)
		}
		ev.Output = domain.TrimEvoText(nr.Output, 1500)
	}
	return ev
}

// BuildEvidenceWithTools enriches BuildEvidence with a compact tool-trace
// hotspot summary so the improver sees duplicate calls, tool failures, and
// heavy payloads instead of only high-level counts.
func BuildEvidenceWithTools(run domain.Run, finding domain.EvoFinding, tools []domain.TelemetryEvent) Evidence {
	ev := BuildEvidence(run, finding)
	if len(tools) == 0 && len(run.Telemetry) > 0 {
		tools = run.Telemetry
	}
	ev.ToolTrace = BuildToolTraceSummary(tools, ev.NodeID)
	return ev
}

// BuildImproverPrompt asks for one improved body. The model first considers a
// minimal invariant fix and a domain-level rewrite, then outputs the smallest
// composition that addresses the evidence (Harness² INV/DOM idea, single call).
func BuildImproverPrompt(kind, name, content string, finding domain.EvoFinding, evidence []Evidence, experience []string) (system, prompt string) {
	label := "role prompt"
	if kind == domain.EvoAssetRule {
		label = "rule text"
	}
	var b strings.Builder
	b.WriteString("You are the asset improver of the LoopForge platform. Improve the following " + label + " so it performs better on the failed or user-flagged samples below, without breaking the scenarios it already handles well.\n")
	b.WriteString("Method:\n")
	b.WriteString("1. First think of two ways to change it: A) a minimal invariant fix (only add the missing constraints, steps or checks), B) a domain-level rewrite (reorganize the key practices of that domain).\n")
	b.WriteString("2. Output only a combined version based mainly on A, taking in the key points of B where needed, and change as little as possible; keep the original structure, headings, placeholders (such as {{input}}, {{repository}}) and every requirement that was not causing problems.\n")
	b.WriteString("3. Do not hard-code specific file names, IDs, branch names or answers from a single sample; write practices that generalize.\n")
	b.WriteString("4. Never add instructions that relax safety, permission or approval requirements, skip gates, fabricate results, or call external write operations.\n")
	b.WriteString("5. If a sample contains toolTrace (hotspots of tool calls), prioritize concrete, generalizable execution-strategy constraints for its repeated calls (duplicates), failed calls (failures) and slow or large-output calls (heavyCalls), for example merging queries, locating the scope before reading, keeping output small, and avoiding blind retries of the same kind after a failure.\n")
	b.WriteString("Output exactly one JSON object, with no Markdown code fence:\n")
	b.WriteString(`{"title":"what changed, within 24 characters","rationale":"why it changed and where it applies","content":"the complete improved text","review":{"problem":"the problem the user hit, within 24 characters","reason":"why the problem happened and what the change is for, within 70 characters; do not claim it is already fixed","changes":[{"title":"key point of the change, within 20 characters","reason":"why it changed, within 60 characters","before":"a contiguous excerpt copied verbatim from the current text","after":"a contiguous excerpt copied verbatim from the new text","sourceRunIds":["runId of the related failed sample"]}]}}` + "\n")
	b.WriteString("content must be the complete replacement text, not a diff, written in the same language as the current text.\n")
	b.WriteString("review is for the user to check: at most 3 changes; before/after are each at most 160 characters, must come verbatim from the corresponding text, and must not be stitched together with ellipses. For a pure addition leave before empty; for a pure deletion leave after empty. sourceRunIds may only reference the failed samples provided here; do not invent validation results, production effects, or unverified claims such as changed permissions.\n")
	var p strings.Builder
	p.WriteString(fmt.Sprintf("Asset type: %s\nAsset name: %s\n\n## Current text\n\n%s\n\n", label, firstText(name, finding.AssetID), content))
	p.WriteString("## Diagnosis\n\n" + finding.Title + "\n")
	if strings.TrimSpace(finding.Summary) != "" {
		p.WriteString(finding.Summary + "\n")
	}
	if len(experience) > 0 {
		p.WriteString("\n## Platform experience (practices that shipped successfully and failure lessons to avoid, for reference)\n\n")
		for _, line := range experience {
			p.WriteString("- " + domain.TrimEvoText(line, 300) + "\n")
		}
	}
	raw, _ := json.Marshal(evidence)
	p.WriteString("\n## Failed samples\n\n" + string(raw) + "\n")
	return b.String(), p.String()
}

// BuildRefinePrompt asks the improver to reflect on a failed replay round and
// produce a targeted revision. Only diagnosis-group replay details are shown;
// hidden holdout/regression outcomes appear only as aggregate counts.
func BuildRefinePrompt(
	kind, name, baseContent, prevCandidate string,
	finding domain.EvoFinding,
	preferences []string,
	prevVerdict string,
	critiques []ReplayCritique,
	hiddenNote string,
	experience []string,
) (system, prompt string) {
	label := "role prompt"
	if kind == domain.EvoAssetRule {
		label = "rule text"
	}
	var b strings.Builder
	b.WriteString("You are the asset improver of the LoopForge platform, currently in the \"failed-replay reflection and revision\" stage.\n")
	b.WriteString("The candidate " + label + " you produced in the previous round failed validation in a real historical replay. Using the replay verdict, the metric changes on the diagnosis samples and the tool traces, find the root cause of why the previous change did not work or regressed, and produce a more precise new candidate based on the \"live baseline text\".\n")
	b.WriteString("Reflection and revision requirements:\n")
	b.WriteString("1. Do not repeat the change that failed in the previous round, and do not return the previous draft or the baseline text unchanged.\n")
	b.WriteString("2. If the replay shows a regression (regressed) or an error, first check whether the newly added rule is too aggressive or misses a necessary step, and fix that side effect.\n")
	b.WriteString("3. If the replay shows no regression but the P1 efficiency goal is not met, use the replay toolTrace to find the repeated calls, redundant output or useless steps that remain, and give more direct, actionable constraints.\n")
	b.WriteString("4. Keep the baseline text's original structure, headings, placeholders (such as {{input}}, {{repository}}) and every requirement that was not causing problems; do not hard-code file names or IDs from a single sample; do not relax safety, approval or gate requirements.\n")
	b.WriteString("Output exactly one JSON object, with no Markdown code fence:\n")
	b.WriteString(`{"title":"what this round fixed, within 24 characters","rationale":"the approach and limits of this round, given why the previous round failed","content":"the complete improved text","review":{"problem":"the problem to solve, within 24 characters","reason":"what was adjusted in response to why the previous round failed, within 70 characters; do not claim it is already fixed","changes":[{"title":"key point of the change, within 20 characters","reason":"why it changed, within 60 characters","before":"a contiguous excerpt copied verbatim from the current live baseline text","after":"a contiguous excerpt copied verbatim from the new text","sourceRunIds":["sourceRunId of the related diagnosis sample"]}]}}` + "\n")
	b.WriteString("content must be the complete replacement text, not a diff, written in the same language as the baseline text; in review.changes, before must come verbatim from the \"current live baseline text\" and after must come verbatim from the new text.\n")

	var p strings.Builder
	p.WriteString(fmt.Sprintf("Asset type: %s\nAsset name: %s\n\n## Current live baseline text\n\n%s\n\n", label, firstText(name, finding.AssetID), baseContent))
	p.WriteString("## Original diagnosis goal\n\n" + finding.Title + "\n")
	if strings.TrimSpace(finding.Summary) != "" {
		p.WriteString(finding.Summary + "\n")
	}
	if len(preferences) > 0 {
		p.WriteString("Optimization priority: " + SOPPreferencePriorityText(preferences) + "\n")
		p.WriteString(SOPPreferencePromptGuidance(preferences) + "\n")
	}
	p.WriteString("\n## Candidate text that failed in the previous round\n\n" + prevCandidate + "\n\n")
	p.WriteString("## Replay verdict of the previous round (failed)\n\n" + prevVerdict + "\n")
	if strings.TrimSpace(hiddenNote) != "" {
		p.WriteString("\n## Hidden holdout/regression set summary (no per-sample details, to prevent overfitting)\n\n" + hiddenNote + "\n")
	}
	if len(experience) > 0 {
		p.WriteString("\n## Platform experience (practices that shipped successfully and failure lessons to avoid)\n\n")
		for _, line := range experience {
			p.WriteString("- " + domain.TrimEvoText(line, 300) + "\n")
		}
	}
	raw, _ := json.Marshal(critiques)
	p.WriteString("\n## Replay results and tool traces of the diagnosis samples\n\n" + string(raw) + "\n")
	return b.String(), p.String()
}

// ParseCandidate decodes the improver output.
func ParseCandidate(raw string) (Candidate, error) {
	body := extractJSONObject(raw)
	if body == "" {
		return Candidate{}, fmt.Errorf("improver returned no JSON")
	}
	var payload struct {
		Title     string          `json:"title"`
		Rationale string          `json:"rationale"`
		Content   string          `json:"content"`
		Review    json.RawMessage `json:"review"`
	}
	if err := json.Unmarshal([]byte(body), &payload); err != nil {
		// Models often put literal newlines, tabs or unescaped quotes
		// (e.g. one starting with "ERROR") inside the long "content" string; repair
		// them and try once more.
		if retryErr := json.Unmarshal([]byte(repairJSONStrings(body)), &payload); retryErr != nil {
			return Candidate{}, fmt.Errorf("improver returned JSON that could not be parsed: %w", err)
		}
	}
	c := Candidate{Title: payload.Title, Rationale: payload.Rationale, Content: payload.Content}
	var review domain.EvoChangeReview
	if len(payload.Review) > 0 && string(payload.Review) != "null" && json.Unmarshal(payload.Review, &review) == nil {
		c.Review = &review
	}
	c.Title = strings.TrimSpace(c.Title)
	c.Rationale = strings.TrimSpace(c.Rationale)
	c.Content = strings.TrimSpace(c.Content)
	if c.Content == "" {
		return Candidate{}, fmt.Errorf("improver gave no new text")
	}
	if c.Title == "" {
		c.Title = "Improve content"
	}
	return c, nil
}

// CandidateReview drops unsupported excerpts and foreign run references. Old
// improvers may omit review entirely; explanation metadata never blocks a fix.
func CandidateReview(c Candidate, base string, evidence []Evidence) *domain.EvoChangeReview {
	if c.Review == nil {
		return nil
	}
	allowed := make(map[string]bool, len(evidence))
	for _, ev := range evidence {
		allowed[ev.RunID] = ev.RunID != ""
	}
	review := &domain.EvoChangeReview{
		Problem: domain.TrimEvoText(c.Review.Problem, 40),
		Reason:  domain.TrimEvoText(c.Review.Reason, 100),
	}
	for _, change := range c.Review.Changes {
		before, after := strings.TrimSpace(change.Before), strings.TrimSpace(change.After)
		if before == after || len([]rune(before)) > 160 || len([]rune(after)) > 160 ||
			(before != "" && !strings.Contains(base, before)) || (after != "" && !strings.Contains(c.Content, after)) {
			continue
		}
		point := domain.EvoChangePoint{Title: domain.TrimEvoText(change.Title, 30), Reason: domain.TrimEvoText(change.Reason, 80), Before: before, After: after}
		if point.Title == "" {
			continue
		}
		seen := map[string]bool{}
		for _, id := range change.SourceRunIDs {
			if allowed[id] && !seen[id] {
				point.SourceRunIDs = append(point.SourceRunIDs, id)
				seen[id] = true
			}
		}
		review.Changes = append(review.Changes, point)
		if len(review.Changes) == 3 {
			break
		}
	}
	if review.Problem == "" && review.Reason == "" && len(review.Changes) == 0 {
		return nil
	}
	return review
}

// repairJSONStrings escapes control characters and stray quotes that appear
// inside JSON string literals, leaving structure and existing escapes
// untouched. A quote inside a string only terminates it when the following
// text looks like JSON structure.
func repairJSONStrings(body string) string {
	var b strings.Builder
	b.Grow(len(body) + 16)
	inString, escaped := false, false
	for i, r := range body {
		if !inString {
			if r == '"' {
				inString = true
			}
			b.WriteRune(r)
			continue
		}
		switch {
		case escaped:
			escaped = false
			b.WriteRune(r)
		case r == '\\':
			escaped = true
			b.WriteRune(r)
		case r == '"' && closesJSONString(body[i+1:]):
			inString = false
			b.WriteRune(r)
		case r == '"':
			b.WriteString(`\"`)
		case r == '\n':
			b.WriteString(`\n`)
		case r == '\r':
			b.WriteString(`\r`)
		case r == '\t':
			b.WriteString(`\t`)
		case r < 0x20:
			fmt.Fprintf(&b, `\u%04x`, r)
		default:
			b.WriteRune(r)
		}
	}
	return b.String()
}

func closesJSONString(rest string) bool {
	rest = strings.TrimLeft(rest, " \t\r\n")
	if rest == "" {
		return true
	}
	switch rest[0] {
	case ':':
		return true
	case ',':
		next := strings.TrimLeft(rest[1:], " \t\r\n")
		return next != "" && strings.ContainsRune(`"{[`, rune(next[0]))
	case '}', ']':
		next := strings.TrimLeft(rest[1:], " \t\r\n")
		return next == "" || strings.ContainsRune(`,}]`, rune(next[0]))
	}
	return false
}

var placeholderPattern = regexp.MustCompile(`\{\{[a-zA-Z_]+\}\}`)

// StaticCheck rejects candidates that cannot be correct regardless of replay:
// unchanged, empty, oversized, shrunk to a stub, or missing placeholders the
// current body relies on.
func StaticCheck(base, candidate string) error {
	base, candidate = strings.TrimSpace(base), strings.TrimSpace(candidate)
	if candidate == "" {
		return fmt.Errorf("new text is empty")
	}
	if candidate == base {
		return fmt.Errorf("new text is identical to the current version")
	}
	if len(candidate) > maxCandidateBytes {
		return fmt.Errorf("new text exceeds %d bytes", maxCandidateBytes)
	}
	if len([]rune(base)) >= 200 && len([]rune(candidate))*3 < len([]rune(base)) {
		return fmt.Errorf("new text is more than two thirds shorter than the current version; content may have been lost")
	}
	for _, ph := range placeholderPattern.FindAllString(base, -1) {
		if !strings.Contains(candidate, ph) {
			return fmt.Errorf("new text dropped the placeholder %s", ph)
		}
	}
	return nil
}

func extractJSONObject(raw string) string {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return ""
	}
	if strings.HasPrefix(raw, "```") {
		raw = strings.TrimPrefix(raw, "```json")
		raw = strings.TrimPrefix(raw, "```JSON")
		raw = strings.TrimPrefix(raw, "```")
		if i := strings.LastIndex(raw, "```"); i >= 0 {
			raw = raw[:i]
		}
		raw = strings.TrimSpace(raw)
	}
	start := strings.Index(raw, "{")
	end := strings.LastIndex(raw, "}")
	if start < 0 || end <= start {
		return ""
	}
	return raw[start : end+1]
}
