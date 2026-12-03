package domain

import "testing"

func TestNotificationTemplateDefaults(t *testing.T) {
	cases := []struct {
		name       string
		binding    NotificationBinding
		sourceType string
		want       string
	}{
		{"custom template wins", NotificationBinding{ContentMode: "ai", Scope: "run", Template: "Custom {{status}}"}, "schedule_job", "Custom {{status}}"},
		{"blank template falls back", NotificationBinding{Template: "  \n"}, "", "### {{status}}\nProject: {{project}}\nLOOP: {{workflow}}\nStep: {{node}}\nView details: {{url}}"},
		{"ai mode beats run scope", NotificationBinding{ContentMode: "ai", Scope: "run"}, "schedule_job", "### {{ai.title}}\n\n{{ai.body}}\n\nStatus when triggered: {{status}}\n\n{{url}}"},
		{"run scope beats source type", NotificationBinding{Scope: "run"}, "assistant_task", "### LOOP completed for requirement \"{{issue.title}}\"\n\n{{result}}\n\n{{url}}"},
		{"schedule job", NotificationBinding{}, "schedule_job", "### {{task.name}} · {{status}}\n\n{{url}}"},
		{"assistant task", NotificationBinding{}, "assistant_task", "### {{task.name}} · {{status}}\n\n{{url}}"},
		{"node default", NotificationBinding{}, "run", "### {{status}}\nProject: {{project}}\nLOOP: {{workflow}}\nStep: {{node}}\nView details: {{url}}"},
	}
	for _, tc := range cases {
		if got := notificationTemplate(tc.binding, tc.sourceType); got != tc.want {
			t.Errorf("%s: got %q want %q", tc.name, got, tc.want)
		}
	}
}

func TestRenderNotificationUsesScheduleDefaultTemplate(t *testing.T) {
	binding := NotificationBinding{Events: []string{"succeeded"}}
	content, source, err := RenderNotification(binding, NotificationContext{SourceType: "schedule_job", Values: map[string]string{"task.name": "Daily report", "status": "Completed"}})
	if err != nil || source != "template" || content != "### Daily report · Completed\n\n"+NotificationURLMarker {
		t.Fatalf("%q %s %v", content, source, err)
	}
}
