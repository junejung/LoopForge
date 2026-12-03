package domain

import (
	"strings"
	"testing"
)

func TestValidateNotificationTemplate(t *testing.T) {
	for _, tc := range []struct {
		name, template, want string
	}{
		{"empty", "", ""},
		{"plain text", "The flow has ended", ""},
		{"all supported variables", "{{project}} {{ workflow }} {{node}} {{status}} {{url}} {{issue.title}} {{issue.id}} {{input}} {{result}} {{error}} {{task.name}} {{ai.summary}} {{ai.title}} {{ai.body}}", ""},
		{"unknown variable", "{{status}} {{secret}}", "notification template contains an unsupported variable: secret"},
		{"unfinished placeholder", "{{unfinished", "invalid variable format in the notification template"},
		{"stray closing braces", "done }}", "invalid variable format in the notification template"},
		{"invalid variable name", "{{ 1abc }}", "invalid variable format in the notification template"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			assertNotificationError(t, validateNotificationTemplate(tc.template), tc.want)
		})
	}
}

func TestValidateNotificationEvents(t *testing.T) {
	for _, tc := range []struct {
		name   string
		events []string
		scope  string
		want   string
	}{
		{"single node event", []string{"succeeded"}, "", ""},
		{"all node events", []string{"succeeded", "failed", "waiting"}, "node", ""},
		{"run without waiting", []string{"succeeded", "failed"}, "run", ""},
		{"empty", nil, "", "select one to three notification triggers"},
		{"more than three", []string{"succeeded", "failed", "waiting", "succeeded"}, "", "select one to three notification triggers"},
		{"duplicate", []string{"failed", "failed"}, "", "unsupported notification trigger"},
		{"unknown", []string{"started"}, "", "unsupported notification trigger"},
		{"run waiting", []string{"succeeded", "waiting"}, "run", "unsupported notification trigger"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			assertNotificationError(t, validateNotificationEvents(tc.events, tc.scope), tc.want)
		})
	}
}

func TestValidateNotificationBindingCheckOrder(t *testing.T) {
	for _, tc := range []struct {
		name    string
		binding NotificationBinding
		want    string
	}{
		{"valid", NotificationBinding{Events: []string{"succeeded"}, Template: "{{status}}"}, ""},
		{"scope before template", NotificationBinding{Scope: "bad", Template: "{{secret}}"}, "invalid notification trigger scope"},
		{"template length before variables", NotificationBinding{Template: strings.Repeat("{{secret}}", 1201)}, "notification template must not exceed 12000 bytes"},
		{"instruction length before variables", NotificationBinding{AIInstruction: strings.Repeat("x", 4001), Template: "{{secret}}"}, "AI notification instructions must not exceed 4000 bytes"},
		{"template before events", NotificationBinding{Template: "{{secret}}"}, "notification template contains an unsupported variable: secret"},
		{"events last", NotificationBinding{Template: "{{status}}", Scope: "run", Events: []string{"waiting"}}, "unsupported notification trigger"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			assertNotificationError(t, ValidateNotificationBinding(tc.binding), tc.want)
		})
	}
}

func assertNotificationError(t *testing.T, err error, want string) {
	t.Helper()
	if want == "" {
		if err != nil {
			t.Fatalf("unexpected error: %v", err)
		}
		return
	}
	if err == nil || err.Error() != want {
		t.Fatalf("error = %v, want %q", err, want)
	}
}
