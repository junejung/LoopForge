package httpapi

import "testing"

func TestHasSOPPreferenceNoteAcceptsBothWordings(t *testing.T) {
	// Pre-rename (SOP) and legacy Chinese summaries that hasSOPPreferenceNote must keep recognising.
	for _, summary := range []string{
		"【LOOP 优化优先级：Token】近 3 次运行", // i18n:zh-fixture
		"【SOP 优化优先级：Token】近 3 次运行",  // i18n:zh-fixture
		"LOOP 优化偏好已更新",              // i18n:zh-fixture
		"SOP 优化偏好已更新",               // i18n:zh-fixture
	} {
		if !hasSOPPreferenceNote(summary) {
			t.Errorf("hasSOPPreferenceNote(%q) = false, want true", summary)
		}
	}
	for _, summary := range []string{"", "2 node failures"} {
		if hasSOPPreferenceNote(summary) {
			t.Errorf("hasSOPPreferenceNote(%q) = true, want false", summary)
		}
	}
}
