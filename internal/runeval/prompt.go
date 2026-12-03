package runeval

import (
	"encoding/json"
	"fmt"
	"strings"

	"agentflow/internal/domain"
)

func BuildPrompt(policy domain.RunEvalPolicy, facts domain.RunEvalFacts) (system, user string) {
	policy = domain.EffectiveRunEvalPolicy(policy)
	var b strings.Builder
	b.WriteString("You are the LOOP run evaluator for AgentFlow. Using the structured facts and the compressed trace digest provided, score this run according to the platform rules and give concrete, actionable improvement recommendations.\n")
	b.WriteString("Output a single JSON object and no Markdown. Fields:\n")
	b.WriteString(`{"dimensions":{`)
	for i, dim := range policy.Dimensions {
		if i > 0 {
			b.WriteString(",")
		}
		b.WriteString(`"` + dim.ID + `":0`)
	}
	b.WriteString(`},"findings":[{"severity":"warn","dimension":"control","nodeId":"","ruleId":"","message":"","evidence":""}],"summary":"","recommendations":[]}` + "\n")
	b.WriteString("Rules:\n")
	b.WriteString(fmt.Sprintf("- The pass threshold is %d points. Fill in each dimension as an integer from 0 to 100 and cover every dimension. The server computes the total score from the weights.\n", policy.Threshold))
	b.WriteString("- Write findings in English and point to a specific nodeId and digest seq / event. severity must be one of info/warn/error.\n")
	b.WriteString("- Write summary concisely in English: state the quality conclusion for this run first, then the issue that most affected the result or the follow-up action. Do not list every score again.\n")
	b.WriteString("- recommendations may be empty. Each entry has a title in English (say what to change in one sentence) and a rationale (the evidence and the reason). Do not use action codes in the title.\n")
	b.WriteString("- A recommendation that can be written back must give a real targetId and the complete change. Take targetId and nodeId from the facts. When there is no actionable change, give only title, rationale and the relevant nodeId.\n")
	b.WriteString("- To adjust node policy: target=workflow, action=update_node, nodeId, set. Put only the maxAttempts/maxReworks/onFailure/retryStrategy values to update in set.\n")
	b.WriteString("- To append role task instructions: target=agent, action=append_task_prompt, text. text holds the full text to append.\n")
	b.WriteString("- To change a role gate: target=agent, action=upsert_gate, gate. gate contains id/name/mode/required and, where applicable, stage/commands/executionScope/onFailure. To remove a gate use action=remove_gate and give gate.id.\n")
	b.WriteString("- Do not rewrite a whole LOOP or role, and do not change edges or delete nodes.\n")
	b.WriteString("Scoring dimensions:\n")
	for _, dim := range policy.Dimensions {
		b.WriteString(fmt.Sprintf("- %s (%s, weight %d): %s\n", dim.ID, dim.Name, dim.Weight, dim.Question))
	}
	raw, _ := json.Marshal(facts)
	return b.String(), "Evaluate this LOOP run. facts=" + string(raw)
}

func ParseModelResult(raw string, policy domain.RunEvalPolicy) (domain.RunEvalResult, error) {
	policy = domain.EffectiveRunEvalPolicy(policy)
	body := extractJSONObject(raw)
	if body == "" {
		return domain.RunEvalResult{}, fmt.Errorf("model did not return JSON")
	}
	var parsed struct {
		Summary         string                         `json:"summary"`
		Dimensions      map[string]int                 `json:"dimensions"`
		Findings        []domain.RunEvalFinding        `json:"findings"`
		Recommendations []domain.RunEvalRecommendation `json:"recommendations"`
	}
	if err := json.Unmarshal([]byte(body), &parsed); err != nil {
		return domain.RunEvalResult{}, fmt.Errorf("invalid eval JSON: %w", err)
	}
	if strings.TrimSpace(parsed.Summary) == "" {
		return domain.RunEvalResult{}, fmt.Errorf("eval summary is required")
	}
	score, dims, err := domain.ScoreRunEvalDimensions(policy, parsed.Dimensions)
	if err != nil {
		return domain.RunEvalResult{}, err
	}
	recs := make([]domain.RunEvalRecommendation, 0, len(parsed.Recommendations))
	for i, rec := range parsed.Recommendations {
		rec = normalizeRecommendation(rec, i)
		recs = append(recs, rec)
	}
	return domain.RunEvalResult{
		Score:           score,
		Passed:          score >= policy.Threshold,
		Dimensions:      dims,
		Findings:        parsed.Findings,
		Summary:         strings.TrimSpace(parsed.Summary),
		Recommendations: recs,
	}, nil
}

func normalizeRecommendation(rec domain.RunEvalRecommendation, index int) domain.RunEvalRecommendation {
	if strings.TrimSpace(rec.ID) == "" {
		rec.ID = fmt.Sprintf("rec-%d", index+1)
	}
	rec.Target = strings.ToLower(strings.TrimSpace(rec.Target))
	rec.Action = strings.TrimSpace(rec.Action)
	if rec.Status == "" {
		rec.Status = domain.RunEvalRecPending
	}
	if rec.Target == "" {
		switch {
		case strings.HasPrefix(domain.NormalizeRunEvalAction("", rec.Action), "agent."):
			rec.Target = "agent"
		case rec.NodeID != "" || rec.Gate != nil:
			rec.Target = "workflow"
		}
	}
	return rec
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
