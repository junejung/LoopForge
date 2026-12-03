package httpapi

import (
	"context"
	"errors"
	"strings"
	"testing"
)

func TestNativePromptsAreToolFirst(t *testing.T) {
	prompts := []string{
		assistantSystemPromptText(),
		scheduledAssistantPrompt(assistantTask{Name: "n", Prompt: "p", ProjectID: "platform"}, assistantExecMode{AutoWrite: true}),
		clarifySystemPrompt("intro", "mcp-step", "focus"),
		clarifyNativeRetryPrompt(),
		assistantNativeRetryPrompt(),
		agentToolInstructions(AgentToolClarify),
		agentToolInstructions(AgentToolAssistant),
		agentToolInstructions(AgentToolScheduled),
		clarifyResumeTurnPrompt("Title", "hello", 4),
	}
	forbidden := []string{
		"do not print again",
		"do not output JSON",
		"mcpCalls",
		"return only JSON",
		"return only the protocol JSON",
		"do not use drafts",
		"do not use mcpCalls",
		"use mcpCalls",
		`{"message"`,
		`"drafts":`,
		"Dockerfile body",
		"arguments are:",
		"arguments: message",
		"arguments: summary",
		// Patch wording from earlier Chinese prompts must stay out too.
		"不要再打印",         // i18n:zh-compat
		"不要输出 JSON",     // i18n:zh-compat
		"只返回 JSON",      // i18n:zh-compat
		"只返回协议 JSON",    // i18n:zh-compat
		"不要使用 drafts",   // i18n:zh-compat
		"不要使用 mcpCalls", // i18n:zh-compat
		"走 mcpCalls",    // i18n:zh-compat
		"参数为：",          // i18n:zh-compat
		"参数：message",    // i18n:zh-compat
		"参数：summary",    // i18n:zh-compat
	}
	for i, prompt := range prompts {
		lower := strings.ToLower(prompt)
		for _, phrase := range forbidden {
			if strings.Contains(prompt, phrase) || strings.Contains(lower, strings.ToLower(phrase)) {
				t.Fatalf("native prompt %d contains patch language %q:\n%s", i, phrase, prompt)
			}
		}
	}
	if !strings.Contains(assistantSystemPromptText(), "submit_assistant_reply") {
		t.Fatal("native assistant prompt must require submit_assistant_reply")
	}
	if prompt := assistantSystemPromptText(); !strings.Contains(prompt, "automatically registers it on the requirement") || strings.Contains(prompt, "workbench_delivery_register") || !strings.Contains(prompt, "only when the user explicitly asks") || strings.Contains(prompt, "workbench_github_") || strings.Contains(prompt, "submit_mr") {
		t.Fatalf("native assistant prompt must teach own-git delivery with explicit consent for shared branches:\n%s", prompt)
	}
	if !strings.Contains(clarifySystemPrompt("i", "m", "f"), "submit_clarification") {
		t.Fatal("native clarify prompt must require submit_clarification")
	}
}

func TestClarifyPromptsAnchorScopeWithoutScoring(t *testing.T) {
	system := clarifySystemPrompt("i", "m", "f")
	for _, want := range []string{"Scope rules", "are the boundary of this scope", "Do not ask questions or offer options that widen the scope", "Out of scope", "set ready=true when no gap blocks starting work"} {
		if !strings.Contains(system, want) {
			t.Fatalf("system prompt missing %q:\n%s", want, system)
		}
	}
	// i18n:zh-compat: the Chinese tokens guard against earlier Chinese prompt wording
	for _, banned := range []string{"assessment", "scoring", "0-100", "which one to change mainly", "打分", "主要改哪个"} {
		if strings.Contains(system, banned) || strings.Contains(clarifyNativeRetryPrompt(), banned) {
			t.Fatalf("clarify prompts must not mention %q", banned)
		}
	}
	resume := clarifyResumeTurnPrompt("Align international site binding", "Also change the China site while you are at it", 1)
	if !strings.Contains(resume, `"Align international site binding"`) || !strings.Contains(resume, "Out of scope") || strings.Contains(resume, "rounds of clarification so far") {
		t.Fatalf("resume prompt must re-anchor on the title:\n%s", resume)
	}
	if late := clarifyResumeTurnPrompt("x", "y", 3); !strings.Contains(late, "3 rounds of clarification so far") || !strings.Contains(late, "ready=true") {
		t.Fatalf("resume prompt must push for a conclusion after several rounds:\n%s", late)
	}
}

func TestNativeShouldRetryTerminal(t *testing.T) {
	if !nativeShouldRetryTerminal(context.Background(), nil) {
		t.Fatal("missing tool should retry")
	}
	if !nativeShouldRetryTerminal(context.Background(), errors.New("max turns reached")) {
		t.Fatal("max-turns without submit should retry")
	}
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	if nativeShouldRetryTerminal(ctx, errors.New("canceled")) {
		t.Fatal("canceled context must not retry")
	}
	if nativeShouldRetryTerminal(context.Background(), errors.New("configure the CodeBuddy API Key first")) {
		t.Fatal("credential errors must not retry")
	}
}

func TestRecoverNativeAssistantReply(t *testing.T) {
	if reply, ok := recoverNativeAssistantReply("submit_assistant_reply submits drafts that are waiting for confirmation.", ""); !ok || reply.Message == "" {
		t.Fatal("tool explanations are ordinary answers")
	}
	reply, ok := recoverNativeAssistantReply("A role is an executor and a LOOP is an execution playbook.", "")
	if !ok || !strings.Contains(reply.Message, "LOOP") {
		t.Fatalf("recover text: %+v %v", reply, ok)
	}
	if _, ok := recoverNativeAssistantReply("submit_assistant_reply was called, the arguments are as follows:", ""); ok {
		t.Fatal("tool-call dump must not be recovered as the user answer")
	}
	reply, ok = recoverNativeAssistantReply(`{"message":"Found the to-do items","drafts":[]}`, "")
	if !ok || reply.Message != "Found the to-do items" || strings.Contains(reply.Message, `"drafts"`) {
		t.Fatalf("recover structured: %+v %v", reply, ok)
	}
	raw := "Read-only tools are unavailable this round\n```json\n{\"message\":\"Role draft generated\",\"drafts\":[{\"tool\":\"agents_save\",\"body\":{\"id\":\"p-role\",\"name\":\"Review\",\"projectId\":\"p\"}}]}\n```"
	reply, ok = recoverNativeAssistantReply(raw, "p")
	if !ok || reply.Message != "Role draft generated" || len(reply.Drafts) != 1 || reply.Drafts[0].Tool != "agents_save" {
		t.Fatalf("recover drafts from fence: %+v %v", reply, ok)
	}
	if strings.Contains(reply.Message, "```") || strings.Contains(reply.Message, `"drafts"`) {
		t.Fatalf("must not show protocol JSON: %+v", reply)
	}
}

func TestRecoverNativeClarification(t *testing.T) {
	raw := `{"summary":"Acceptance criteria are needed","questions":[{"id":"q1","question":"How should it be accepted?","options":["API regression","Manual acceptance"],"multiSelect":false}],"ready":false}`
	parsed, _, ok := recoverNativeClarification(raw)
	if !ok {
		t.Fatal("expected recovered clarification")
	}
	m, _ := parsed.(map[string]any)
	if m["summary"] != "Acceptance criteria are needed" {
		t.Fatalf("parsed=%v", parsed)
	}
}

func TestTakeNativeClarification(t *testing.T) {
	raw, got, ok := takeNativeClarification(nil, "x")
	if ok || raw != nil || got != "x" {
		t.Fatalf("nil session: %v %v %v", raw, got, ok)
	}
	session := &AgentToolSession{Final: make(chan AgentTerminalResult, 1)}
	if _, _, ok := takeNativeClarification(session, "x"); ok {
		t.Fatal("empty channel should miss")
	}
	session.Final <- AgentTerminalResult{Clarification: &clarifyModelResult{raw: map[string]any{"summary": "s", "ready": true}}}
	parsed, _, ok := takeNativeClarification(session, "raw")
	if !ok {
		t.Fatal("expected captured clarification")
	}
	m, _ := parsed.(map[string]any)
	if m["summary"] != "s" {
		t.Fatalf("parsed=%v", parsed)
	}
}
