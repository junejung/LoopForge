package httpapi

import (
	"encoding/json"
	"strings"
	"testing"
)

func TestExtractJSONObjectPrefersStreamResultOverToolDump(t *testing.T) {
	dump := `{"type":"conversation_record","id":"x","payload":{"comments":[{"body":"getDomainLastPackageInfo"}]}}`
	clarify := `{"summary":"A missing plan should not report invalid-parameter","questions":[{"id":"q1","question":"What should be returned when the plan is not found?","options":["Return empty data","Keep invalid-parameter"]}],"ready":false}`
	raw := "{\"type\":\"assistant\",\"message\":{\"content\":[{\"type\":\"text\",\"text\":" + jsonQuote(t, dump) + "}]}}\n" +
		"{\"type\":\"user\",\"message\":{\"content\":[{\"type\":\"tool_result\",\"content\":" + jsonQuote(t, dump) + "}]}}\n" +
		"{\"type\":\"result\",\"subtype\":\"success\",\"result\":" + jsonQuote(t, clarify) + ",\"is_error\":false}"

	parsed, _ := extractClarifyResultJSON(raw)
	m, ok := parsed.(map[string]any)
	if !ok {
		t.Fatalf("parsed type %T", parsed)
	}
	if m["summary"] != "A missing plan should not report invalid-parameter" {
		t.Fatalf("picked %#v", parsed)
	}
	questions, _ := m["questions"].([]any)
	if len(questions) != 1 {
		t.Fatalf("questions=%v", m["questions"])
	}
}

func TestExtractJSONObjectRejectsDumpResult(t *testing.T) {
	dump := "Reading TAPD comments\n" + `{"type":"conversation_record","id":"x","payload":{"comments":[{"body":"blob"}]}}`
	raw := "{\"type\":\"assistant\",\"message\":{\"content\":[{\"type\":\"text\",\"text\":" + jsonQuote(t, dump) + "}]}}\n" +
		"{\"type\":\"result\",\"subtype\":\"success\",\"result\":" + jsonQuote(t, dump) + ",\"is_error\":false}"
	parsed, src := extractClarifyResultJSON(raw)
	if parsed != nil || src != "" {
		t.Fatalf("dump should not persist as summary: parsed=%#v src=%q", parsed, src)
	}
}

func TestExtractJSONObjectUnwrapsBareResultEnvelope(t *testing.T) {
	raw := `{"type":"result","result":"{\"summary\":\"enough\",\"questions\":[],\"ready\":true}"}`
	parsed, _ := extractClarifyResultJSON(raw)
	m, _ := parsed.(map[string]any)
	if m["summary"] != "enough" {
		t.Fatalf("parsed=%#v", parsed)
	}
}

func TestExtractClarifyResultJSONFromAssistantWhenResultIsChat(t *testing.T) {
	clarify := `{"summary":"Advanced-routing CLB needs extra support","questions":[{"id":"q1","question":"Which access path should change first?","options":["Deploy","Hosted"]}],"ready":false}`
	raw := "{\"type\":\"assistant\",\"message\":{\"content\":[{\"type\":\"text\",\"text\":" + jsonQuote(t, "Okay, I will keep confirming the scope.\n"+clarify) + "}]}}\n" +
		"{\"type\":\"result\",\"subtype\":\"success\",\"result\":\"Okay, I will keep confirming the scope.\",\"is_error\":false}"
	parsed, _ := extractClarifyResultJSON(raw)
	m, ok := parsed.(map[string]any)
	if !ok {
		t.Fatalf("parsed type %T", parsed)
	}
	if m["summary"] != "Advanced-routing CLB needs extra support" {
		t.Fatalf("picked %#v", parsed)
	}
}

func TestExtractClarifyResultJSONPrefersProtocolOverDumpResult(t *testing.T) {
	dump := `{"type":"conversation_record","id":"x","payload":{"comments":[{"body":"blob"}]}}`
	clarify := `{"summary":"Align international-site retrieval with the China site","questions":[{"id":"q1","question":"What happens when the transfer fails?","options":["Block","Alert"]}],"ready":false}`
	raw := "{\"type\":\"assistant\",\"message\":{\"content\":[{\"type\":\"text\",\"text\":" + jsonQuote(t, clarify) + "}]}}\n" +
		"{\"type\":\"result\",\"subtype\":\"success\",\"result\":" + jsonQuote(t, dump) + ",\"is_error\":false}"
	parsed, _ := extractClarifyResultJSON(raw)
	m, ok := parsed.(map[string]any)
	if !ok || m["summary"] != "Align international-site retrieval with the China site" {
		t.Fatalf("picked %#v", parsed)
	}
}

func TestClarifyModelUserFacingOK(t *testing.T) {
	if err := parseClarifyModel(nil, "").userFacingOK(); err == nil {
		t.Fatal("empty payload should fail")
	}
	got := parseClarifyModel(map[string]any{
		"summary":   "Acceptance is still missing",
		"questions": []any{map[string]any{"question": "How will this be accepted?", "options": []any{"API regression", "Manual acceptance"}}},
		"ready":     false,
	}, "")
	if err := got.userFacingOK(); err != nil {
		t.Fatal(err)
	}
	mcp := parseClarifyModel(map[string]any{
		"summary":  "Read the source ticket first",
		"mcpCalls": []any{map[string]any{"tool": "stories_get"}},
		"ready":    false,
	}, "")
	if err := mcp.userFacingOK(); err == nil {
		t.Fatal("mcp-only payload is not a user-facing clarification")
	}
}

func TestParseClarifyModelDropsJSONDumpOptions(t *testing.T) {
	dump := `{"type":"conversation_record","id":"tapd-chat","payload":{"comments":[{"body":"DescribeDomainLastPackageInfo"}]}}`
	parsed := map[string]any{
		"summary": "The API returns invalid-parameter when the plan is not found",
		"questions": []any{
			map[string]any{
				"id":       "q1",
				"question": "What should be returned when the plan is not found?",
				"options": []any{
					"Return empty data",
					map[string]any{"id": "keep", "label": "Keep the invalid-parameter error"},
					dump,
					map[string]any{"type": "conversation_record", "id": "blob", "payload": dump},
				},
			},
		},
		"ready": false,
	}
	got := parseClarifyModel(parsed, "")
	if len(got.Questions) != 1 {
		t.Fatalf("questions=%+v", got.Questions)
	}
	opts := got.Questions[0].Options
	if len(opts) != 2 || opts[0] != "Return empty data" || opts[1] != "Keep the invalid-parameter error" {
		t.Fatalf("options=%v", opts)
	}
	for _, opt := range opts {
		if strings.Contains(opt, "conversation_record") || strings.Contains(opt, "{") {
			t.Fatalf("json dump leaked into option %q", opt)
		}
	}
}

func TestParseClarifyModelParsesStringifiedOptionArray(t *testing.T) {
	parsed := map[string]any{
		"summary": "Acceptance is still missing",
		"questions": []any{
			map[string]any{
				"question": "How will this be accepted?",
				"options":  `["API regression","Manual acceptance"]`,
			},
		},
	}
	got := parseClarifyModel(parsed, "")
	if len(got.Questions) != 1 {
		t.Fatalf("questions=%+v", got.Questions)
	}
	opts := got.Questions[0].Options
	if len(opts) != 2 || opts[0] != "API regression" || opts[1] != "Manual acceptance" {
		t.Fatalf("options=%v", opts)
	}
}

func TestParseClarifyModelExtractsQuestionsFromMixedDump(t *testing.T) {
	mixed := "Code verified: 4 retrieval interception points\n" + `{"summary":"Align international-site retrieval with the China site","questions":[{"id":"q4","question":"What happens when the transfer fails?","options":["Block the transfer","Record an alert"]}],"ready":false,"mcpCalls":[]}`
	got := parseClarifyModel(map[string]any{"summary": mixed, "questions": []any{}, "ready": false}, mixed)
	if got.Summary != "Align international-site retrieval with the China site" {
		t.Fatalf("summary=%q", got.Summary)
	}
	if len(got.Questions) != 1 || got.Questions[0].Question != "What happens when the transfer fails?" {
		t.Fatalf("questions=%+v", got.Questions)
	}
	if len(got.Questions[0].Options) != 2 {
		t.Fatalf("options=%v", got.Questions[0].Options)
	}
}

func jsonQuote(t *testing.T, s string) string {
	t.Helper()
	b, err := json.Marshal(s)
	if err != nil {
		t.Fatal(err)
	}
	return string(b)
}

func TestRecoverNativeClarificationRequiresAnswerableQuestions(t *testing.T) {
	for _, raw := range []string{
		`{"summary":"The business reason still needs confirmation","questions":[],"ready":false,"assessment":{"missing":["Business reason not stated"]}}`,
		`{"summary":"How the ID is entered still needs confirmation","questions":[{"id":"q1","question":"How should the ID be entered?","options":[]}],"ready":false}`,
		`{"summary":"How the ID is entered still needs confirmation","questions":[{"id":"q1","question":"How should the ID be entered?","options":["File"]}],"ready":false}`,
		`{"type":"assistant","message":{"content":[{"type":"text","text":"I have read the code; I need to confirm the business purpose and the input method before continuing."}]}}`,
	} {
		if _, _, ok := recoverNativeClarification(raw); ok {
			t.Fatalf("unanswerable output must not bypass terminal validation: %s", raw)
		}
	}
	raw := `{"summary":"File path needed","questions":[{"id":"q1","question":"Where is the ID file?","options":[],"freeText":true}],"ready":false}`
	parsed, _, ok := recoverNativeClarification(raw)
	if !ok {
		t.Fatal("explicit free-text questions must recover")
	}
	got := parseClarifyModel(parsed, "")
	if len(got.Questions) != 1 || !got.Questions[0].FreeText {
		t.Fatalf("freeText lost during normalization: %+v", got.Questions)
	}
}

func TestClarifyOptionLabelKeepsFullText(t *testing.T) {
	long := strings.Repeat("国际站校验与限额", 30) // i18n:zh-fixture multi-byte option label
	got := clarifyOptionLabel(long)
	if got != long || strings.Contains(got, "…") {
		t.Fatalf("option truncated to %d runes: %q", len([]rune(got)), got)
	}
}

func TestStripGitCLINoise(t *testing.T) {
	raw := "clone clarify workspace: exit status 128: \x1b[31mAuthentication failed\x1b[0m for 'https://git.example.com/a/b.git'"
	got := stripGitCLINoise(raw)
	if strings.Contains(got, "[31m") || strings.Contains(got, "\x1b") {
		t.Fatalf("ansi left in %q", got)
	}
	if !strings.Contains(got, "Authentication failed") {
		t.Fatalf("reason lost: %q", got)
	}
}
