package httpapi

import (
	"encoding/json"
	"strings"
	"testing"
)

func TestSubmitClarificationQuestionTypes(t *testing.T) {
	for _, tc := range []struct {
		name, question, wantError string
	}{
		{"choice", `{"id":"q1","question":"How should the ID be entered?","options":["Command line","File"]}`, ""},
		{"multi choice", `{"id":"q1","question":"Which fields should be updated?","options":["push_time","retry"],"multiSelect":true}`, ""},
		{"missing options", `{"id":"q1","question":"How should the ID be entered?"}`, "at least two distinct options"},
		{"empty options", `{"id":"q1","question":"How should the ID be entered?","options":[]}`, "at least two distinct options"},
		{"blank options", `{"id":"q1","question":"How should the ID be entered?","options":[" ",""]}`, "at least two distinct options"},
		{"duplicate options", `{"id":"q1","question":"How should the ID be entered?","options":["File"," File "]}`, "at least two distinct options"},
		{"free text", `{"id":"q1","question":"What is the file path?","options":[],"freeText":true}`, ""},
		{"free text with choices", `{"id":"q1","question":"What is the file path?","options":["A","B"],"freeText":true}`, "options=[]"},
		{"free text multi", `{"id":"q1","question":"What is the file path?","options":[],"freeText":true,"multiSelect":true}`, "multiSelect=false"},
		{"missing question text", `{"id":"q1","question":"","options":["A","B"]}`, "question text is empty"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			raw := json.RawMessage(`{"summary":"The user needs to confirm","ready":false,"questions":[` + tc.question + `]}`)
			_, err := parseSubmitClarificationArgs(raw)
			if tc.wantError == "" {
				if err != nil {
					t.Fatal(err)
				}
			} else if err == nil || !strings.Contains(err.Error(), tc.wantError) {
				t.Fatalf("want error containing %q, got %v", tc.wantError, err)
			}
		})
	}
	if _, err := parseSubmitClarificationArgs(json.RawMessage(`{"summary":"Information is complete; ready to start","ready":true,"questions":[]}`)); err != nil {
		t.Fatalf("ready result does not need questions: %v", err)
	}
}

func TestInvalidClarificationCanBeCorrectedInSameSession(t *testing.T) {
	session := &AgentToolSession{Mode: AgentToolClarify, Final: make(chan AgentTerminalResult, 1)}
	gateway := &agentToolGateway{}
	invalid := json.RawMessage(`{"summary":"Business reason not stated","ready":false,"questions":[],"assessment":{"missing":["Business reason not stated"]}}`)
	result, err := gateway.callTerminal(session, submitClarificationTool, invalid)
	if err != nil || result["isError"] != true {
		t.Fatalf("validation must be a recoverable tool error: %v %v", result, err)
	}
	if session.finished() {
		t.Fatal("invalid submission must not finish the session")
	}
	if _, ok := session.takeFinal(); ok {
		t.Fatal("invalid submission must not produce a UI result")
	}
	corrected := json.RawMessage(`{"summary":"The purpose of the fix needs confirming","ready":false,"questions":[{"id":"q1","question":"What is the purpose of the fix?","options":["Only fix the local state","Resend the bill"],"multiSelect":false}]}`)
	result, err = gateway.callTerminal(session, submitClarificationTool, corrected)
	if err != nil || result["isError"] == true {
		t.Fatalf("corrected submission failed: %v %v", result, err)
	}
	final, ok := session.takeFinal()
	if !ok || final.Clarification == nil || len(final.Clarification.Questions) != 1 || len(final.Clarification.Questions[0].Options) != 2 {
		t.Fatalf("corrected questions must reach the UI: %+v", final)
	}
}
