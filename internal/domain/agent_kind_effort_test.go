package domain

import "testing"

func TestIsAgentCLIKindMatchesCaseInsensitivelyAfterTrim(t *testing.T) {
	cases := map[string]bool{
		"opencode":    true,
		"  Cursor  ":  true,
		"ZCODE":       true,
		"pi":          true,
		"codex":       false,
		"claude-code": false,
		"codebuddy":   false,
		"":            false,
		"open code":   false,
	}
	for kind, want := range cases {
		if got := IsAgentCLIKind(kind); got != want {
			t.Errorf("IsAgentCLIKind(%q) = %v, want %v", kind, got, want)
		}
	}
}

func TestValidateAgentEffortChecksPublishedLevels(t *testing.T) {
	cases := []struct {
		effort, kind, wantErr string
	}{
		{effort: "", kind: "unknown"},
		{effort: "   ", kind: "codex"},
		{effort: "ultra", kind: "codex"},
		{effort: " max ", kind: "claude-code"},
		{effort: "minimal", kind: " pi "},
		{effort: "high", kind: "kimi"},
		{effort: "thinking", kind: "kimi"},
		{effort: "none", kind: "kimi"},
		{effort: "none", kind: "dsh"},
		{effort: "max", kind: "zcode"},
		{effort: "medium", kind: "kimi", wantErr: "this CLI does not support that reasoning-effort value"},
		{effort: "medium", kind: "dsh", wantErr: "this CLI does not support that reasoning-effort value"},
		{effort: "none", kind: "zcode", wantErr: "this CLI does not support that reasoning-effort value"},
		{effort: "high", kind: "unknown", wantErr: "this CLI does not support a reasoning-effort setting"},
		{effort: "ultracode", kind: "codex", wantErr: "this CLI does not support that reasoning-effort value"},
		{effort: "HIGH", kind: "codex", wantErr: "this CLI does not support that reasoning-effort value"},
		{effort: "xhigh", kind: "opencode", wantErr: "this CLI does not support that reasoning-effort value"},
	}
	for _, tc := range cases {
		err := ValidateAgentEffort(tc.effort, tc.kind)
		if tc.wantErr == "" {
			if err != nil {
				t.Errorf("ValidateAgentEffort(%q, %q) = %v, want nil", tc.effort, tc.kind, err)
			}
			continue
		}
		if err == nil || err.Error() != tc.wantErr {
			t.Errorf("ValidateAgentEffort(%q, %q) = %v, want %q", tc.effort, tc.kind, err, tc.wantErr)
		}
	}
}
