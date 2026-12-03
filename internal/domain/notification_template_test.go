package domain

import (
	"strings"
	"testing"
	"unicode/utf8"
)

func TestFlexibleNotificationTemplates(t *testing.T) {
	binding := NotificationBinding{Events: []string{"succeeded"}, Template: "Requirement {{issue.title}} is done\n{{ai.summary}}\n{{url}}"}
	result := "Normal execution report\n\n```notification\n{\"title\":\"Optimization done\",\"summary\":\"Validation logic optimized; related tests pass.\",\"body\":\"A fuller body\"}\n```"
	content, source, err := RenderNotification(binding, NotificationContext{Values: map[string]string{"issue.title": "Login optimization", "status": "Flow completed"}, Result: result})
	if err != nil || source != "ai" || !strings.HasPrefix(content, "Requirement Login optimization is done") || !strings.Contains(content, "Validation logic optimized") {
		t.Fatalf("%s %s %v", content, source, err)
	}
	if strings.Contains(content, "Step completed") {
		t.Fatal("fixed title leaked")
	}
	binding.Template = "{{result}}"
	content, _, err = RenderNotification(binding, NotificationContext{Result: "literal {{status}}", Values: map[string]string{"status": "changed"}})
	if err != nil || content != "literal {{status}}" {
		t.Fatal("value recursively expanded")
	}
}
func TestNotificationAIWholeBodyAndFallback(t *testing.T) {
	binding := NotificationBinding{ContentMode: "ai", Events: []string{"succeeded"}}
	content, source, err := RenderNotification(binding, NotificationContext{Values: map[string]string{"status": "Completed"}, Result: "Execution result"})
	if err != nil || source != "result_fallback" || !strings.Contains(content, "Execution result") {
		t.Fatal(content, source, err)
	}
	content, source, err = RenderNotification(binding, NotificationContext{Values: map[string]string{"status": "Failed"}, Fallback: "The task did not run; check the platform"})
	if err != nil || source != "context_fallback" || !strings.Contains(content, "The task did not run") {
		t.Fatal(content, source, err)
	}
	content, source, err = RenderNotification(binding, NotificationContext{Result: "```notification\n{\"title\":\"Daily report\",\"summary\":\"Summary\",\"body\":\"Custom content\",\"simulated\":true}\n```"})
	if err != nil || source != "simulated_ai" || !strings.Contains(content, "Daily report") {
		t.Fatal(content, source, err)
	}
}
func TestNotificationValidationAndUTF8(t *testing.T) {
	for _, binding := range []NotificationBinding{{Events: []string{"succeeded"}, Template: "{{secret}}"}, {Events: []string{"succeeded"}, Template: "{{unfinished"}, {Events: []string{"waiting"}, Scope: "run"}, {Events: []string{"succeeded"}, ContentMode: "unsupported"}} {
		if ValidateNotificationBinding(binding) == nil {
			t.Fatal("invalid config accepted")
		}
	}
	text := NotificationText(strings.Repeat("汉", 100), 40) // i18n:zh-fixture multi-byte rune truncation must stay valid UTF-8
	if len(text) > 40 || !utf8.ValidString(text) {
		t.Fatal("invalid UTF8 truncation")
	}
	if NotificationUsesAI(NotificationBinding{Template: "https://ai.example/path"}) {
		t.Fatal("plain URL enabled AI")
	}
	if !NotificationUsesAI(NotificationBinding{Template: "{{ ai.summary }}"}) {
		t.Fatal("AI variable not detected")
	}
	if strings.Contains(NotificationText("token=private-token", 100), "private-token") {
		t.Fatal("credential shaped value leaked")
	}
}

func TestWaitingNotificationPolicyValidation(t *testing.T) {
	binding := NotificationBinding{Events: []string{"waiting"}, WaitingPolicy: "event", ContentMode: "ai"}
	if err := ValidateNotificationBinding(binding); err != nil {
		t.Fatal(err)
	}
	binding.WaitingPolicy = "invalid"
	if ValidateNotificationBinding(binding) == nil {
		t.Fatal("unknown waiting policy accepted")
	}
}
